use std::env;
use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::PathBuf;
use std::time::{Duration, Instant, SystemTime};

use chrono::{DateTime, Utc};
use reqwest::blocking::{Body, Client, RequestBuilder, Response};
use reqwest::{Method, Url};
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use uuid::Uuid;

use crate::{
    auth::{self, canonical_email},
    error::Failure,
};

pub(crate) const DEFAULT_LOCAL_ORIGIN: &str = "http://127.0.0.1:4173";
pub(crate) const TEST_WORKSPACE_HOST: &str = "tormie-test.localhost";

pub(crate) struct Api {
    client: Client,
    origin: Url,
    token: String,
    account: Option<Uuid>,
    scopes: Option<Vec<String>>,
    saved_profile: bool,
    notice: Option<Value>,
    session: Value,
}

#[derive(Deserialize)]
struct Account {
    id: Uuid,
    #[serde(default)]
    email: String,
}

#[derive(Deserialize)]
struct Grant {
    kind: String,
    scopes: Vec<String>,
}

#[derive(Deserialize)]
struct Session {
    user: Option<Account>,
    token: Option<Grant>,
}

pub(crate) struct Connection {
    pub origin: Option<String>,
    pub expected_user: Option<String>,
    pub expected_email: Option<String>,
    pub token_stdin: bool,
}

#[derive(Clone, Copy)]
enum CredentialPolicy {
    Read,
    Scoped,
    Write,
    Chat,
}

impl Connection {
    pub fn connect(self, require_scoped_token: bool) -> Result<Api, Failure> {
        self.connect_with_policy(if require_scoped_token {
            CredentialPolicy::Scoped
        } else {
            CredentialPolicy::Read
        })
    }

    pub fn connect_for_write(self) -> Result<Api, Failure> {
        self.connect_with_policy(CredentialPolicy::Write)
    }

    pub fn connect_for_chat(self) -> Result<Api, Failure> {
        self.connect_with_policy(CredentialPolicy::Chat)
    }

    fn connect_with_policy(self, policy: CredentialPolicy) -> Result<Api, Failure> {
        let explicit_token = if self.token_stdin {
            let mut value = String::new();
            std::io::stdin()
                .take(1025)
                .read_to_string(&mut value)
                .map_err(|_| Failure::input("Could not read a UTF-8 token from stdin."))?;
            Some(value.trim().to_owned())
        } else {
            match env::var("TORMIE_TOKEN") {
                Ok(token) => Some(token),
                Err(env::VarError::NotPresent) => None,
                Err(env::VarError::NotUnicode(_)) => {
                    return Err(Failure::input(
                        "TORMIE_TOKEN must be a valid UTF-8 credential.",
                    ));
                }
            }
        };
        self.connect_using(policy, explicit_token)
    }

    pub fn connect_token(
        self,
        require_scoped_token: bool,
        explicit_token: Option<String>,
    ) -> Result<Api, Failure> {
        self.connect_using(
            if require_scoped_token {
                CredentialPolicy::Scoped
            } else {
                CredentialPolicy::Read
            },
            explicit_token,
        )
    }

    fn connect_using(
        self,
        policy: CredentialPolicy,
        explicit_token: Option<String>,
    ) -> Result<Api, Failure> {
        let require_scoped_token = matches!(policy, CredentialPolicy::Scoped);
        let write = matches!(policy, CredentialPolicy::Write);
        let login_hint = if matches!(policy, CredentialPolicy::Chat) && cfg!(target_os = "macos") {
            "Run tormie auth connect --access chat with the same signed-in Mac app account, or supply an approved chat token."
        } else {
            login_action(write)
        };
        let saved = if explicit_token.is_none() {
            let general = match auth::saved_credentials()? {
                Some(credential) => Some(credential),
                None => crate::mac_account::credentials()?,
            };
            if matches!(policy, CredentialPolicy::Chat)
                && !general.as_ref().is_some_and(has_chat_scopes)
            {
                crate::mac_account::chat_credentials()?
                    .filter(|chat| same_credential_workspace(general.as_ref(), chat))
                    .or(general)
            } else {
                general
            }
        } else {
            None
        };
        let token = explicit_token
            .or_else(|| saved.as_ref().map(|profile| profile.token.clone()))
            .ok_or_else(|| Failure::operational("login_required", 401, login_hint))?;
        let origin = explicit_setting(self.origin, "TORMIE_API_URL")?
            .or_else(|| saved.as_ref().map(|profile| profile.origin.clone()))
            .ok_or_else(|| Failure::input(
                "Set TORMIE_API_URL or --base-url to the intended service before supplying an explicit token.",
            ))?;
        let origin = api_origin(&origin)?;
        let account = explicit_setting(self.expected_user, "TORMIE_EXPECTED_USER_ID")?
            .or_else(|| saved.as_ref().map(|profile| profile.user_id.to_string()))
            .map(|expected| {
                Uuid::parse_str(&expected)
                    .map_err(|_| Failure::input("The expected workspace must be a UUID."))
            })
            .transpose()?;
        let email = explicit_setting(self.expected_email, "TORMIE_EXPECTED_EMAIL")?
            .map(|email| canonical_email(&email));
        if account.is_none()
            && (!matches!(policy, CredentialPolicy::Read | CredentialPolicy::Chat)
                || email.as_deref().is_none_or(str::is_empty))
        {
            return Err(Failure::input(
                "Set TORMIE_EXPECTED_USER_ID to the approved workspace UUID.",
            ));
        }
        let expiry = if let Some(profile) = &saved {
            if api_origin(&profile.origin)? != origin
                || Some(profile.user_id) != account
                || email
                    .as_ref()
                    .is_some_and(|expected| canonical_email(&profile.email) != *expected)
            {
                return Err(Failure::operational(
                    "profile_context_mismatch",
                    409,
                    "Run tormie auth status and use the saved origin and workspace, or supply an explicit scoped credential.",
                ));
            }
            let expiry = DateTime::parse_from_rfc3339(&profile.expires_at).map_err(|_| {
                Failure::operational(
                    "profile_invalid",
                    409,
                    "Run tormie auth logout, then sign in again.",
                )
            })?;
            if expiry <= DateTime::<Utc>::from(SystemTime::now()) {
                return Err(Failure::operational("credential_expired", 401, login_hint));
            }
            Some(expiry)
        } else {
            None
        };
        let scoped = valid_token(&token, "tmk_");
        if !scoped && (require_scoped_token || !valid_token(&token, "tms_")) {
            return Err(Failure::operational(
                "scoped_token_required",
                401,
                "Supply a scoped API token through protected TORMIE_TOKEN or --token-stdin.",
            ));
        }
        let client = transport()?;
        let mut api = Api {
            client,
            origin,
            token,
            account,
            scopes: None,
            saved_profile: saved.is_some(),
            notice: None,
            session: Value::Null,
        };
        let started = Instant::now();
        let response = api.get("/auth/session", &[]);
        timing("auth_session", started, response.is_ok());
        let response = response.map_err(|error| {
            if api.saved_profile && error.http_status == 401 {
                Failure::operational("credential_revoked", 401, login_hint)
            } else {
                error
            }
        })?;
        let session = Session::deserialize(&response).map_err(|_| invalid_response())?;
        api.session = response;
        let user = session.user.ok_or_else(|| {
            if api.saved_profile {
                Failure::operational("credential_revoked", 401, login_hint)
            } else {
                Failure::operational(
                    "unauthenticated",
                    401,
                    "Check the scoped token, expiry, and service.",
                )
            }
        })?;
        if user.email.is_empty()
            && !session.token.as_ref().is_some_and(|grant| {
                grant.kind == "api" && grant.scopes == ["profile:read"] && account.is_some()
            })
        {
            return Err(invalid_response());
        }
        if account.is_some_and(|account| user.id != account)
            || email.is_some_and(|expected| canonical_email(&user.email) != expected)
            || saved.as_ref().is_some_and(|profile| {
                canonical_email(&profile.email) != canonical_email(&user.email)
            })
        {
            return Err(Failure::operational(
                "workspace_mismatch",
                409,
                "Verify the intended workspace and credentials.",
            ));
        }
        if scoped {
            let grant = session
                .token
                .filter(|grant| grant.kind == "api")
                .ok_or_else(|| {
                    Failure::operational(
                        "scoped_token_required",
                        401,
                        "Supply an authorized scoped API token.",
                    )
                })?;
            if saved.as_ref().is_some_and(|profile| {
                profile.scopes.len() != grant.scopes.len()
                    || profile
                        .scopes
                        .iter()
                        .any(|scope| !grant.scopes.contains(scope))
            }) {
                return Err(Failure::operational(
                    "profile_scopes_changed",
                    403,
                    "Run tormie auth status and review the terminal grant.",
                ));
            }
            if account.is_none() && grant.scopes.iter().any(|scope| scope == "knowledge:read") {
                return Err(Failure::input(
                    "Set TORMIE_EXPECTED_USER_ID for a public knowledge grant.",
                ));
            }
            api.scopes = Some(grant.scopes);
        } else if session.token.is_some() {
            return Err(Failure::operational(
                "invalid_session",
                401,
                "Verify the configured session token.",
            ));
        }
        api.account = Some(user.id);
        if let Some(expiry) = expiry {
            let remaining = expiry.signed_duration_since(DateTime::<Utc>::from(SystemTime::now()));
            if remaining <= chrono::TimeDelta::days(auth::WARN_EXPIRY_DAYS) {
                let write = api
                    .scopes
                    .as_ref()
                    .is_some_and(|scopes| scopes.iter().any(|scope| scope == "records:write"));
                api.notice = Some(json!({"notice": {
                    "code": "credential_expiring",
                    "expires_at": expiry.to_rfc3339(),
                    "next_action": if write {
                        "Renew by running tormie auth logout, then tormie auth login --access write."
                    } else {
                        "Renew by running tormie auth logout, then tormie auth login."
                    }
                }}));
            }
        }
        Ok(api)
    }
}

fn has_chat_scopes(profile: &auth::SavedCredentials) -> bool {
    crate::mac_account::CHAT_SCOPES
        .iter()
        .all(|scope| profile.scopes.iter().any(|granted| granted == scope))
}

fn same_credential_workspace(
    selected: Option<&auth::SavedCredentials>,
    chat: &auth::SavedCredentials,
) -> bool {
    selected.is_none_or(|selected| {
        selected.origin == chat.origin
            && selected.user_id == chat.user_id
            && canonical_email(&selected.email) == canonical_email(&chat.email)
    })
}

pub(crate) fn explicit_setting(
    value: Option<String>,
    name: &str,
) -> Result<Option<String>, Failure> {
    if value.is_some() {
        return Ok(value);
    }
    match env::var(name) {
        Ok(value) => Ok(Some(value)),
        Err(env::VarError::NotPresent) => Ok(None),
        Err(env::VarError::NotUnicode(_)) => {
            Err(Failure::input(format!("{name} must be valid UTF-8.")))
        }
    }
}

fn login_action(write: bool) -> &'static str {
    if write {
        "Run tormie auth login --access write. Automated hosts can supply a scoped credential."
    } else {
        "Run tormie auth login. Automated hosts can supply a scoped credential."
    }
}

pub(crate) fn valid_token(token: &str, prefix: &str) -> bool {
    token.strip_prefix(prefix).is_some_and(|body| {
        body.len() == 43
            && body
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'-')
    })
}

pub(crate) fn api_origin(input: &str) -> Result<Url, Failure> {
    let invalid = || {
        Failure::input(
            "Use an HTTPS service origin, or HTTP on loopback. An optional /api/v1 suffix is accepted.",
        )
    };
    let mut url = Url::parse(input).map_err(|_| invalid())?;
    if url.host().is_none()
        || !(url.scheme() == "https"
            || url.scheme() == "http"
                && matches!(
                    url.host_str(),
                    Some("localhost" | "127.0.0.1" | "[::1]" | TEST_WORKSPACE_HOST)
                ))
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
        || !matches!(url.path(), "/" | "/api/v1" | "/api/v1/")
    {
        return Err(invalid());
    }
    url.set_path("/");
    Ok(url)
}

fn invalid_response() -> Failure {
    Failure::operational(
        "invalid_response",
        0,
        "Check service compatibility. For an unconfirmed write, retry with the same input and idempotency key.",
    )
}

impl Api {
    pub fn session(&self) -> &Value {
        &self.session
    }

    pub fn origin(&self) -> &str {
        self.origin.as_str().trim_end_matches('/')
    }

    pub fn has_scope(&self, scope: &str) -> bool {
        self.scopes
            .as_ref()
            .is_some_and(|granted| granted.iter().any(|value| value == scope))
    }

    pub fn uses_interactive_session(&self) -> bool {
        self.scopes.is_none()
    }

    pub fn emit_notice(&self) {
        if let Some(notice) = &self.notice {
            let _ = writeln!(std::io::stderr().lock(), "{notice}");
        }
    }

    pub fn check_scope(&self, scope: &str) -> Result<(), Failure> {
        self.check_scopes(&[scope])
    }

    pub fn check_scopes(&self, scopes: &[&str]) -> Result<(), Failure> {
        if self.scopes.is_none() {
            return Ok(());
        }
        let missing: Vec<String> = scopes
            .iter()
            .filter(|scope| !self.has_scope(scope))
            .map(|scope| (*scope).to_owned())
            .collect();
        if missing.is_empty() {
            return Ok(());
        }
        let next_action = if self.saved_profile
            && missing.iter().any(|scope| scope == "records:write")
        {
            "The saved profile is read-only. Run tormie auth logout, then tormie auth login --access write to review and approve a write grant.".to_owned()
        } else {
            "Use an explicitly authorized token or grant with the required scope.".to_owned()
        };
        let message = if let [scope] = missing.as_slice() {
            format!("The current grant is missing the required scope `{scope}`.")
        } else {
            format!(
                "The current grant is missing required scopes: {}.",
                missing
                    .iter()
                    .map(|scope| format!("`{scope}`"))
                    .collect::<Vec<_>>()
                    .join(", ")
            )
        };
        let mut failure =
            Failure::operational("scope_denied", 403, &next_action).scopes(missing, self.scopes.clone());
        failure.message = message;
        Err(failure)
    }

    pub fn granted_scopes(&self) -> Option<Vec<String>> {
        self.scopes.clone()
    }

    pub fn capabilities(&self) -> Result<Value, Failure> {
        let started = Instant::now();
        if let Some(capabilities) = read_capability_cache(self.origin(), self.account) {
            timing("capabilities_cache_hit", started, true);
            return Ok(capabilities);
        }
        let response = self.get("/config", &[]);
        timing("capabilities_fetch", started, response.is_ok());
        let config = response?;
        let capabilities = config
            .get("capabilities")
            .cloned()
            .unwrap_or(Value::Null);
        write_capability_cache(self.origin(), self.account, &capabilities);
        Ok(capabilities)
    }

    pub fn get(&self, path: &str, query: &[(&str, &str)]) -> Result<Value, Failure> {
        self.get_with_timeout(path, query, None)
    }

    pub fn get_with_timeout(
        &self,
        path: &str,
        query: &[(&str, &str)],
        timeout: Option<Duration>,
    ) -> Result<Value, Failure> {
        let mut request = self.request(Method::GET, path)?.query(query);
        if let Some(timeout) = timeout {
            request = request.timeout(timeout);
        }
        decode(send(request)?)
    }

    pub fn create(&self, note: &Value, key: &str) -> Result<Value, Failure> {
        self.post("/records", note, Some(key))
    }

    pub fn post(&self, path: &str, body: &Value, key: Option<&str>) -> Result<Value, Failure> {
        self.write(Method::POST, path, Some(body), key, None)
    }

    pub fn post_agent_message(
        &self,
        body: &Value,
        key: &str,
        tools: Option<&str>,
    ) -> Result<Value, Failure> {
        self.write(Method::POST, "/agent/run", Some(body), Some(key), tools)
    }

    pub fn patch(&self, path: &str, body: &Value, key: &str) -> Result<Value, Failure> {
        self.write(Method::PATCH, path, Some(body), Some(key), None)
    }

    pub fn delete(
        &self,
        path: &str,
        body: Option<&Value>,
        key: Option<&str>,
    ) -> Result<Value, Failure> {
        self.write(Method::DELETE, path, body, key, None)
    }

    pub fn download(&self, path: &str) -> Result<Response, Failure> {
        successful(send(self.request(Method::GET, path)?)?)
    }

    pub fn head(&self, path: &str) -> Result<Response, Failure> {
        successful(send(self.request(Method::HEAD, path)?)?)
    }

    #[allow(clippy::too_many_arguments)]
    pub fn upload(
        &self,
        path: &str,
        file: File,
        size: u64,
        mime: &str,
        encoded_filename: &str,
        sha256: &str,
        key: &str,
    ) -> Result<Value, Failure> {
        crate::batch::key(key)?;
        decode(send(
            self.request(Method::POST, path)?
                .header("Content-Type", mime)
                .header("X-Filename", encoded_filename)
                .header("X-Content-SHA256", sha256)
                .header("Idempotency-Key", key)
                .body(Body::sized(file, size)),
        )?)
    }

    fn write(
        &self,
        method: Method,
        path: &str,
        body: Option<&Value>,
        key: Option<&str>,
        chat_tools: Option<&str>,
    ) -> Result<Value, Failure> {
        let key = key
            .map(str::to_owned)
            .unwrap_or_else(|| Uuid::new_v4().to_string());
        crate::batch::key(&key)?;
        let save_only = method == Method::POST && path == "/records";
        let mut request = self.request(method, path)?.header("Idempotency-Key", key);
        if save_only {
            request = request.header("X-Tormie-Save-Only", "1");
        }
        if let Some(mode) = chat_tools {
            request = request.header("X-Tormie-Chat-Tools", mode);
        }
        if let Some(body) = body {
            request = request.json(body);
        }
        decode(send(request)?)
    }

    fn request(&self, method: Method, path: &str) -> Result<RequestBuilder, Failure> {
        let mut request = self
            .client
            .request(method, endpoint(&self.origin, path)?)
            .bearer_auth(&self.token)
            .header("Accept", "application/json");
        if let Some(account) = self.account {
            request = request.header("X-Tormie-User-ID", account.to_string());
        } else if path != "/auth/session" {
            return Err(Failure::input(
                "Verify the expected workspace before sending data requests.",
            ));
        }
        Ok(request)
    }
}

pub(crate) fn transport() -> Result<Client, Failure> {
    Client::builder()
        .no_proxy()
        .resolve(
            TEST_WORKSPACE_HOST,
            std::net::SocketAddr::from(([127, 0, 0, 1], 0)),
        )
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(60))
        .build()
        .map_err(|_| Failure::operational("transport_unavailable", 0, "Retry the command."))
}

fn endpoint(origin: &Url, path: &str) -> Result<Url, Failure> {
    if !path.starts_with('/')
        || path.starts_with("//")
        || path.contains(['?', '#', '\\', '\0'])
        || path.split('/').any(|part| {
            let decoded = percent_encoding::percent_decode_str(part).decode_utf8();
            decoded.is_err() || decoded.is_ok_and(|part| matches!(part.as_ref(), "." | ".."))
        })
    {
        return Err(Failure::input("The service path is invalid."));
    }
    let mut url = origin.clone();
    url.set_path(&format!("/api/v1{path}"));
    Ok(url)
}

const CAPABILITY_CACHE_SCHEMA: u64 = 1;
const CAPABILITY_CACHE_TTL_SECONDS: u64 = 300;

fn capability_cache_dir() -> Option<PathBuf> {
    if let Some(value) = env::var_os("TORMIE_CAPABILITY_CACHE") {
        let text = value.to_string_lossy();
        if text == "off" || text == "0" {
            return None;
        }
        if !text.is_empty() {
            return Some(PathBuf::from(value).join("capabilities"));
        }
    }
    if let Some(directory) = env::var_os("XDG_CACHE_HOME").filter(|value| !value.is_empty()) {
        return Some(PathBuf::from(directory).join("tormie").join("capabilities"));
    }
    let home = env::var_os("HOME")
        .filter(|value| !value.is_empty())
        .or_else(|| env::var_os("USERPROFILE").filter(|value| !value.is_empty()))?;
    let home = PathBuf::from(home);
    if cfg!(target_os = "macos") {
        Some(home.join("Library/Caches/tormie/capabilities"))
    } else if cfg!(windows) {
        let base = env::var_os("LOCALAPPDATA")
            .filter(|value| !value.is_empty())
            .map(PathBuf::from)
            .unwrap_or_else(|| home.join("AppData").join("Local"));
        Some(base.join("tormie").join("capabilities"))
    } else {
        Some(home.join(".cache").join("tormie").join("capabilities"))
    }
}

fn capability_cache_file(origin: &str, account: Option<Uuid>) -> Option<PathBuf> {
    let directory = capability_cache_dir()?;
    let account = account.map(|id| id.to_string()).unwrap_or_default();
    let key = format!(
        "v{CAPABILITY_CACHE_SCHEMA}|{origin}|{account}|{}",
        env!("CARGO_PKG_VERSION")
    );
    let digest = Sha256::digest(key.as_bytes());
    let name: String = digest
        .iter()
        .take(16)
        .map(|byte| format!("{byte:02x}"))
        .collect();
    Some(directory.join(format!("{name}.json")))
}

fn private_cache_directory(metadata: &fs::Metadata) -> bool {
    if !metadata.file_type().is_dir() {
        return false;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::{MetadataExt, PermissionsExt};
        metadata.uid() == unsafe { libc::geteuid() }
            && metadata.permissions().mode() & 0o077 == 0
    }
    #[cfg(not(unix))]
    {
        true
    }
}

#[cfg(unix)]
fn open_private_cache_directory(directory: &std::path::Path) -> Option<File> {
    use std::ffi::CString;
    use std::os::unix::ffi::OsStrExt;
    use std::os::unix::io::FromRawFd;
    let path = CString::new(directory.as_os_str().as_bytes()).ok()?;
    let fd = unsafe {
        libc::open(
            path.as_ptr(),
            libc::O_RDONLY | libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC,
        )
    };
    if fd < 0 {
        return None;
    }
    let directory = unsafe { File::from_raw_fd(fd) };
    private_cache_directory(&directory.metadata().ok()?).then_some(directory)
}

#[cfg(unix)]
fn open_cache_file_at(directory: &std::path::Path, name: &str) -> Option<File> {
    use std::ffi::CString;
    use std::os::unix::io::{AsRawFd, FromRawFd};
    let directory = open_private_cache_directory(directory)?;
    let name = CString::new(name).ok()?;
    let fd = unsafe {
        libc::openat(
            directory.as_raw_fd(),
            name.as_ptr(),
            libc::O_RDONLY | libc::O_NOFOLLOW | libc::O_CLOEXEC | libc::O_NONBLOCK,
        )
    };
    if fd < 0 {
        return None;
    }
    Some(unsafe { File::from_raw_fd(fd) })
}

#[cfg(unix)]
fn write_cache_file_at(directory: &std::path::Path, name: &str, serialized: &[u8]) -> Option<()> {
    use std::ffi::CString;
    use std::os::unix::io::{AsRawFd, FromRawFd};
    let directory = open_private_cache_directory(directory)?;
    let stem = name.strip_suffix(".json").unwrap_or(name);
    let temp_name = format!(".{stem}.{}.tmp", std::process::id());
    let temp = CString::new(temp_name.as_str()).ok()?;
    let fd = unsafe {
        libc::openat(
            directory.as_raw_fd(),
            temp.as_ptr(),
            libc::O_WRONLY | libc::O_CREAT | libc::O_EXCL | libc::O_NOFOLLOW | libc::O_CLOEXEC,
            0o600,
        )
    };
    if fd < 0 {
        return None;
    }
    let mut file = unsafe { File::from_raw_fd(fd) };
    let written = file.write_all(serialized).is_ok() && file.flush().is_ok();
    drop(file);
    if !written {
        unsafe {
            libc::unlinkat(directory.as_raw_fd(), temp.as_ptr(), 0);
        }
        return None;
    }
    let target = CString::new(name).ok()?;
    let renamed = unsafe {
        libc::renameat(
            directory.as_raw_fd(),
            temp.as_ptr(),
            directory.as_raw_fd(),
            target.as_ptr(),
        )
    };
    if renamed != 0 {
        unsafe {
            libc::unlinkat(directory.as_raw_fd(), temp.as_ptr(), 0);
        }
        return None;
    }
    Some(())
}

fn read_capability_cache(origin: &str, account: Option<Uuid>) -> Option<Value> {
    let path = capability_cache_file(origin, account)?;
    let directory = path.parent()?;
    let file_name = path.file_name()?.to_str()?;
    #[cfg(unix)]
    let file = open_cache_file_at(directory, file_name)?;
    #[cfg(not(unix))]
    let file = {
        use std::fs::OpenOptions;
        let directory_metadata = fs::symlink_metadata(directory).ok()?;
        if !private_cache_directory(&directory_metadata) {
            return None;
        }
        let path_metadata = fs::symlink_metadata(&path).ok()?;
        if !path_metadata.file_type().is_file() || path_metadata.len() > 256 * 1024 {
            return None;
        }
        OpenOptions::new().read(true).open(&path).ok()?
    };
    let metadata = file.metadata().ok()?;
    if !metadata.file_type().is_file() || metadata.len() > 256 * 1024 {
        return None;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::{MetadataExt, PermissionsExt};
        if metadata.uid() != unsafe { libc::geteuid() }
            || metadata.permissions().mode() & 0o077 != 0
        {
            return None;
        }
    }
    let mut bytes = Vec::new();
    let mut limited = file.take(256 * 1024 + 1);
    limited.read_to_end(&mut bytes).ok()?;
    if bytes.len() > 256 * 1024 {
        return None;
    }
    let record: Value = serde_json::from_slice(&bytes).ok()?;
    let fetched = record["fetched_at"].as_u64()?;
    let now = SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .ok()?
        .as_secs();
    let expected_account = account.map(|id| id.to_string()).unwrap_or_default();
    if record["schema_version"].as_u64()? != CAPABILITY_CACHE_SCHEMA
        || record["origin"].as_str()? != origin
        || record["account"].as_str().unwrap_or_default() != expected_account
        || now < fetched
        || now - fetched > CAPABILITY_CACHE_TTL_SECONDS
        || !record["capabilities"].is_object()
    {
        return None;
    }
    Some(record["capabilities"].clone())
}

fn write_capability_cache(origin: &str, account: Option<Uuid>, capabilities: &Value) {
    if !capabilities.is_object() {
        return;
    }
    let Some(path) = capability_cache_file(origin, account) else {
        return;
    };
    let Some(directory) = path.parent() else {
        return;
    };
    if let Some(parent) = directory.parent()
        && !parent.exists()
        && fs::create_dir_all(parent).is_err()
    {
        return;
    }
    let created = match fs::create_dir(directory) {
        Ok(()) => true,
        Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => false,
        Err(_) => return,
    };
    if created {
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            // Change permissions only on the directory this call created.
            let _ = fs::set_permissions(directory, fs::Permissions::from_mode(0o700));
        }
    }
    let Ok(metadata) = fs::symlink_metadata(directory) else {
        return;
    };
    if !private_cache_directory(&metadata) {
        return;
    }
    let now = SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_secs())
        .unwrap_or(0);
    let record = json!({
        "schema_version": CAPABILITY_CACHE_SCHEMA,
        "origin": origin,
        "account": account.map(|id| id.to_string()).unwrap_or_default(),
        "fetched_at": now,
        "capabilities": capabilities,
    });
    let Ok(serialized) = serde_json::to_vec(&record) else {
        return;
    };
    let Some(file_name) = path.file_name().and_then(|value| value.to_str()) else {
        return;
    };
    #[cfg(unix)]
    {
        let _ = write_cache_file_at(directory, file_name, &serialized);
    }
    #[cfg(not(unix))]
    {
        use std::fs::OpenOptions;
        let stem = file_name.strip_suffix(".json").unwrap_or(file_name);
        let temp = directory.join(format!(".{stem}.{}.tmp", std::process::id()));
        let mut options = OpenOptions::new();
        options.write(true).create_new(true);
        if let Ok(mut file) = options.open(&temp) {
            if file.write_all(&serialized).is_ok() && file.flush().is_ok() {
                if fs::rename(&temp, &path).is_err() {
                    let _ = fs::remove_file(&path);
                    let _ = fs::rename(&temp, &path);
                }
            }
        }
        let _ = fs::remove_file(&temp);
    }
}

pub(crate) fn timing(phase: &str, started: Instant, ok: bool) {
    if env::var_os("TORMIE_TIMING").is_some_and(|value| value == "1") {
        let _ = writeln!(
            std::io::stderr().lock(),
            "{}",
            json!({"timing": {
                "phase": phase,
                "ms": started.elapsed().as_millis() as u64,
                "ok": ok
            }})
        );
    }
}

fn send(request: RequestBuilder) -> Result<Response, Failure> {
    request.send().map_err(|_| {
        Failure::operational(
            "connection_failed",
            0,
            "Check connectivity. For an unconfirmed write, retry with the same input and idempotency key.",
        )
    })
}

pub(crate) fn public_get(origin: &str, path: &str) -> Result<Value, Failure> {
    decode(send(
        transport()?.get(endpoint(&api_origin(origin)?, path)?),
    )?)
}

pub(crate) fn public_post(origin: &str, path: &str, body: &Value) -> Result<Value, Failure> {
    decode(send(
        transport()?
            .post(endpoint(&api_origin(origin)?, path)?)
            .json(body),
    )?)
}

pub(crate) fn revoke_session(origin: &str, account: Uuid, token: &str) -> Result<Value, Failure> {
    let url = endpoint(&api_origin(origin)?, "/auth/logout")?;
    decode(send(
        transport()?
            .post(url)
            .bearer_auth(token)
            .header("X-Tormie-User-ID", account.to_string())
            .json(&json!({})),
    )?)
}

fn decode(response: Response) -> Result<Value, Failure> {
    successful(response)?.json().map_err(|_| invalid_response())
}

fn successful(response: Response) -> Result<Response, Failure> {
    let status = response.status();
    if status.is_redirection() {
        return Err(Failure::operational(
            "redirect_rejected",
            status.as_u16(),
            "Check the configured service origin before retrying.",
        ));
    }
    if !status.is_success() {
        let limited = response.take(64 * 1024);
        let body = serde_json::from_reader::<_, Value>(limited).ok();
        let code = body
            .as_ref()
            .and_then(|body| body["error"]["code"].as_str())
            .filter(|code| {
                !code.is_empty()
                    && code.len() <= 80
                    && code
                        .bytes()
                        .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_')
            })
            .unwrap_or("request_failed");
        let action = match status.as_u16() {
            401 | 403 => "Check the token, expiry, and required scope.",
            409 => "Check the expected workspace and whether the idempotency key was already used.",
            408 | 429 | 500..=599 => {
                "Retry the request. For an unconfirmed write, reuse the same input and idempotency key."
            }
            _ => "Check the command schema and service requirements before retrying.",
        };
        return Err(Failure::operational(code, status.as_u16(), action));
    }
    Ok(response)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn chat_grant_cannot_change_the_selected_account_or_service() {
        let user_id = Uuid::new_v4();
        let profile =
            |origin: &str, user_id, email: &str, scopes: &[&str]| auth::SavedCredentials {
                origin: origin.into(),
                user_id,
                email: email.into(),
                token: String::new(),
                expires_at: String::new(),
                scopes: scopes.iter().map(|scope| (*scope).into()).collect(),
            };
        let read = profile(
            "https://api.tormie.com",
            user_id,
            "user@example.invalid",
            &["messages:read"],
        );
        let chat = profile(
            "https://api.tormie.com",
            user_id,
            "USER@example.invalid",
            crate::mac_account::CHAT_SCOPES,
        );
        assert!(!has_chat_scopes(&read));
        assert!(has_chat_scopes(&chat));
        assert!(same_credential_workspace(Some(&read), &chat));
        let wrong_account = profile(
            "https://api.tormie.com",
            Uuid::new_v4(),
            &chat.email,
            crate::mac_account::CHAT_SCOPES,
        );
        let wrong_service = profile(
            "https://example.invalid",
            user_id,
            &chat.email,
            crate::mac_account::CHAT_SCOPES,
        );
        assert!(!same_credential_workspace(Some(&read), &wrong_account));
        assert!(!same_credential_workspace(Some(&read), &wrong_service));
    }

    #[test]
    fn approved_email_matches_server_unicode_canonicalization() {
        assert_eq!(
            canonical_email("  MÜLLER@Example.Invalid\u{feff} "),
            "müller@example.invalid"
        );
    }

    #[test]
    fn origin_accepts_https_or_loopback_and_excludes_userinfo_and_paths() {
        assert_eq!(
            api_origin("https://api.tormie.com/api/v1")
                .unwrap()
                .as_str(),
            "https://api.tormie.com/"
        );
        for candidate in [
            "http://127.0.0.1:4173",
            "http://[::1]:4173",
            "http://localhost",
        ] {
            assert!(api_origin(candidate).is_ok());
        }
        for candidate in [
            "http://api.tormie.com",
            "https://name:secret@api.tormie.com",
            "https://api.tormie.com/path",
            "https://api.tormie.com?debug=1",
        ] {
            assert!(api_origin(candidate).is_err());
        }
    }
}
