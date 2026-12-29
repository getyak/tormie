use std::io::{self, IsTerminal, Write};
use std::time::{Duration, SystemTime};

use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use chrono::{DateTime, Utc};
use reqwest::blocking::{Client, RequestBuilder};
use reqwest::{Method, Url};
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use uuid::Uuid;

use crate::error::Failure;

pub(crate) const DEFAULT_ORIGIN: &str = "https://api.tormie.com";
const OFFICIAL_SETTINGS: &str = "https://app.tormie.com/?settings=developer";
pub(crate) const WARN_EXPIRY_DAYS: i64 = 7;

#[derive(Clone, Deserialize, Serialize)]
pub(crate) struct SavedCredentials {
    pub origin: String,
    pub user_id: Uuid,
    pub email: String,
    pub token: String,
    pub expires_at: String,
    pub scopes: Vec<String>,
}

#[derive(Clone, Copy, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
enum Access {
    Read,
    Write,
}

impl Access {
    fn parse(access: &str) -> Result<Self, Failure> {
        match access {
            "read" => Ok(Self::Read),
            "write" => Ok(Self::Write),
            _ => Err(Failure::input("Choose read or write access.")),
        }
    }

    fn scopes(self) -> &'static [&'static str] {
        match self {
            Self::Read => &["records:read"],
            Self::Write => &["records:read", "records:write"],
        }
    }

    fn matches(self, scopes: &[String]) -> bool {
        scopes.len() == self.scopes().len()
            && self
                .scopes()
                .iter()
                .all(|scope| scopes.iter().any(|actual| actual.as_str() == *scope))
    }
}

struct LoginTarget {
    origin: Url,
    expected_email: Option<String>,
    expected_user: Option<Uuid>,
    access: Access,
    web_url: Url,
}

impl LoginTarget {
    fn new(
        origin: &str,
        expected_email: Option<&str>,
        access: Access,
        web_url: Option<&str>,
    ) -> Result<Self, Failure> {
        let origin = parse_origin(origin)?;
        let expected_email = expected_email.map(canonical_email);
        if expected_email
            .as_deref()
            .is_some_and(|email| !valid_email(email))
        {
            return Err(Failure::input("Provide a valid expected account email."));
        }
        let official = origin.origin().ascii_serialization() == DEFAULT_ORIGIN;
        let web_url = settings_url(&origin, web_url, official)?;
        Ok(Self {
            origin,
            expected_email,
            expected_user: None,
            access,
            web_url,
        })
    }
}

pub(crate) fn canonical_email(email: &str) -> String {
    // Match the server's ECMAScript trim and Unicode lowercase operations.
    email
        .trim_matches(|ch| {
            matches!(ch,
            '\u{0009}'..='\u{000d}' | ' ' | '\u{00a0}' | '\u{1680}'
            | '\u{2000}'..='\u{200a}' | '\u{2028}' | '\u{2029}' | '\u{202f}'
            | '\u{205f}' | '\u{3000}' | '\u{feff}')
        })
        .to_lowercase()
}

fn same_email(left: &str, right: &str) -> bool {
    canonical_email(left) == canonical_email(right)
}

fn valid_email(email: &str) -> bool {
    email.encode_utf16().count() <= 254
        && email.split_once('@').is_some_and(|(left, right)| {
            !left.is_empty() && !right.is_empty() && !right.contains('@')
        })
        && !email
            .chars()
            .any(|ch| ch.is_control() || ch.is_whitespace())
}

fn secure_origin(url: &Url) -> bool {
    let loopback = matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"));
    url.host().is_some()
        && (url.scheme() == "https" || url.scheme() == "http" && loopback)
        && url.username().is_empty()
        && url.password().is_none()
        && url.fragment().is_none()
}

fn parse_origin(input: &str) -> Result<Url, Failure> {
    let invalid = || Failure::input("Use an HTTPS service origin or HTTP on loopback.");
    let mut url = Url::parse(input).map_err(|_| invalid())?;
    if !secure_origin(&url)
        || url.query().is_some()
        || !matches!(url.path(), "/" | "/api/v1" | "/api/v1/")
    {
        return Err(invalid());
    }
    url.set_path("/");
    Ok(url)
}

fn settings_url(origin: &Url, explicit: Option<&str>, official: bool) -> Result<Url, Failure> {
    let invalid = || {
        Failure::input(
            "Use an HTTPS Web settings URL or an HTTP loopback URL. Production uses app.tormie.com.",
        )
    };
    let mut url = match explicit {
        Some(url) => Url::parse(url).map_err(|_| invalid())?,
        None if official => Url::parse(OFFICIAL_SETTINGS).map_err(|_| invalid())?,
        None => origin.clone(),
    };
    if !secure_origin(&url)
        || url
            .query()
            .is_some_and(|query| query != "settings=developer")
        || (official
            && url.as_str() != OFFICIAL_SETTINGS
            && (url.origin().ascii_serialization() != "https://app.tormie.com"
                || url.path() != "/"))
    {
        return Err(invalid());
    }
    url.set_query(Some("settings=developer"));
    Ok(url)
}

#[derive(Clone, Deserialize, Serialize)]
struct Device {
    device_code: String,
    user_code: String,
    expires_at: String,
    interval_seconds: u64,
}

impl Device {
    fn validate(&self) -> Result<(), Failure> {
        let safe_code = |code: &str, max: usize| {
            !code.is_empty()
                && code.len() <= max
                && code
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
        };
        if !safe_code(&self.device_code, 256)
            || !safe_code(&self.user_code, 32)
            || !(1..=30).contains(&self.interval_seconds)
            || expiry(&self.expires_at).is_none()
        {
            return Err(invalid_response());
        }
        Ok(())
    }
}

#[derive(Clone, Deserialize, Serialize)]
struct Pending {
    origin: String,
    web_url: String,
    expected_email: Option<String>,
    expected_user: Option<Uuid>,
    access: Access,
    token: String,
    device: Device,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(tag = "state", content = "profile", rename_all = "snake_case")]
enum Stored {
    Pending(Pending),
    Connected(SavedCredentials),
}

trait Vault {
    fn load(&self) -> Result<Option<Stored>, Failure>;
    fn save(&self, state: &Stored) -> Result<(), Failure>;
    fn clear(&self) -> Result<(), Failure>;
}

#[derive(Clone, Deserialize)]
struct Account {
    id: Uuid,
    email: String,
}

#[derive(Clone, Deserialize)]
struct Approval {
    user: Account,
    scopes: Vec<String>,
    expires_at: String,
}

#[derive(Deserialize)]
#[serde(tag = "status", rename_all = "snake_case")]
enum Poll {
    Pending,
    Approved {
        #[serde(flatten)]
        grant: Approval,
    },
}

trait DeviceApi {
    fn start(&self, access: Access, hash: &str, email: Option<&str>) -> Result<Device, Failure>;
    fn poll(&self, pending: &Pending) -> Result<Poll, Failure>;
    fn cancel(&self, pending: &Pending) -> Result<(), Failure>;
    fn session(&self, token: &str, account: Option<Uuid>) -> Result<Option<Approval>, Failure>;
    fn revoke(&self, saved: &SavedCredentials) -> Result<(), Failure>;
}

struct Service {
    origin: Url,
    client: Client,
}

impl Service {
    fn new(origin: Url) -> Result<Self, Failure> {
        let client = Client::builder()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_secs(15))
            .build()
            .map_err(|_| Failure::operational("transport_unavailable", 0, "Retry the command."))?;
        Ok(Self { client, origin })
    }

    fn request(&self, method: Method, path: &str) -> RequestBuilder {
        let mut url = self.origin.clone();
        url.set_path(path);
        self.client.request(method, url)
    }
}

fn send(request: RequestBuilder) -> Result<reqwest::blocking::Response, Failure> {
    request.send().map_err(|_| {
        Failure::operational(
            "connection_failed",
            0,
            "Check connectivity. Run the same auth command to reconcile the saved state.",
        )
    })
}

fn response<T: DeserializeOwned>(result: reqwest::blocking::Response) -> Result<T, Failure> {
    use std::io::Read;
    let status = result.status();
    if status.is_redirection() {
        return Err(Failure::operational(
            "redirect_rejected",
            status.as_u16(),
            "Check the configured service origin.",
        ));
    }
    let bounded = result.take(64 * 1024);
    if !status.is_success() {
        let body: Value = serde_json::from_reader(bounded).unwrap_or(Value::Null);
        let code = match body["error"]["code"].as_str() {
            Some("cli_device_unavailable") => "cli_device_unavailable",
            Some("cli_device_already_issued") => "cli_device_already_issued",
            Some("device_expired" | "device_code_expired" | "cli_device_expired") => {
                "device_expired"
            }
            Some("device_denied" | "authorization_declined" | "cli_device_denied") => {
                "device_denied"
            }
            Some("user_context_mismatch") => "workspace_mismatch",
            _ => "auth_request_failed",
        };
        let action = match code {
            "cli_device_unavailable" => {
                "The authorization expired or is unavailable. Run auth login again."
            }
            "workspace_mismatch" => "Verify the intended workspace and credentials.",
            "device_expired" => "Run auth login again to start a fresh authorization.",
            "device_denied" => "Run auth login again if you want to authorize this CLI.",
            _ => "Check the service and run the same auth command again.",
        };
        return Err(Failure::operational(code, status.as_u16(), action));
    }
    serde_json::from_reader(bounded).map_err(|_| invalid_response())
}

impl DeviceApi for Service {
    fn start(&self, access: Access, hash: &str, email: Option<&str>) -> Result<Device, Failure> {
        let mut body = json!({ "access": access, "token_hash": hash });
        if let Some(email) = email {
            body["expected_email"] = json!(email);
        }
        response(send(
            self.request(Method::POST, "/api/v1/auth/cli/device/start")
                .json(&body),
        )?)
        .map_err(|mut error| {
            if error.http_status == 404 {
                error.code = "cli_device_unavailable".into();
                error.next_action = "Use a service that supports CLI device authorization.".into();
            }
            error
        })
    }

    fn poll(&self, pending: &Pending) -> Result<Poll, Failure> {
        response(send(
            self.request(Method::POST, "/api/v1/auth/cli/device/poll")
                .json(&json!({
                    "device_code": pending.device.device_code,
                    "token": pending.token,
                })),
        )?)
    }

    fn cancel(&self, pending: &Pending) -> Result<(), Failure> {
        let result: Value = response(send(
            self.request(Method::POST, "/api/v1/auth/cli/device/cancel")
                .json(&json!({
                    "device_code": pending.device.device_code,
                    "token": pending.token,
                })),
        )?)?;
        if result["cancelled"] == true {
            Ok(())
        } else {
            Err(invalid_response())
        }
    }

    fn session(&self, token: &str, account: Option<Uuid>) -> Result<Option<Approval>, Failure> {
        #[derive(Deserialize)]
        struct Session {
            user: Option<Account>,
            token: Option<Grant>,
        }
        #[derive(Deserialize)]
        struct Grant {
            kind: String,
            scopes: Vec<String>,
            expires_at: String,
        }
        let mut request = self
            .request(Method::GET, "/api/v1/auth/session")
            .bearer_auth(token);
        if let Some(account) = account {
            request = request.header("X-Tormie-User-ID", account.to_string());
        }
        let session: Session = response(send(request)?)?;
        let Some(user) = session.user else {
            if session.token.is_some() {
                return Err(invalid_response());
            }
            return Ok(None);
        };
        let grant = session
            .token
            .filter(|grant| grant.kind == "api")
            .ok_or_else(invalid_response)?;
        Ok(Some(Approval {
            user,
            scopes: grant.scopes,
            expires_at: grant.expires_at,
        }))
    }

    fn revoke(&self, saved: &SavedCredentials) -> Result<(), Failure> {
        let result: Value = response(send(
            self.request(Method::POST, "/api/v1/auth/logout")
                .bearer_auth(&saved.token)
                .header("X-Tormie-User-ID", saved.user_id.to_string())
                .json(&json!({})),
        )?)?;
        if result["ok"] == true {
            Ok(())
        } else {
            Err(invalid_response())
        }
    }
}

fn invalid_response() -> Failure {
    Failure::operational(
        "invalid_auth_response",
        0,
        "Check service compatibility. Run the same auth command again.",
    )
}

fn now() -> DateTime<Utc> {
    SystemTime::now().into()
}

fn expiry(value: &str) -> Option<DateTime<Utc>> {
    DateTime::parse_from_rfc3339(value)
        .ok()
        .map(|date| date.with_timezone(&Utc))
}

fn identity_error() -> Failure {
    Failure::operational(
        "workspace_mismatch",
        409,
        "Use the saved service and account, or run auth logout before switching.",
    )
}

fn grant_error() -> Failure {
    Failure::operational(
        "grant_mismatch",
        409,
        "Confirm the requested access. Use auth logout to revoke an unexpected grant.",
    )
}

fn check_identity(saved: &SavedCredentials, approval: &Approval) -> Result<(), Failure> {
    if saved.user_id != approval.user.id || !same_email(&saved.email, &approval.user.email) {
        return Err(identity_error());
    }
    Ok(())
}

fn check_grant(saved: &SavedCredentials, approval: &Approval) -> Result<(), Failure> {
    check_identity(saved, approval)?;
    let same_scopes = saved.scopes.len() == approval.scopes.len()
        && saved
            .scopes
            .iter()
            .all(|scope| approval.scopes.contains(scope));
    if !same_scopes || expiry(&saved.expires_at) != expiry(&approval.expires_at) {
        return Err(grant_error());
    }
    Ok(())
}

fn pending_credentials(pending: &Pending, approval: Approval) -> Result<SavedCredentials, Failure> {
    if approval.user.id.is_nil()
        || !valid_email(&approval.user.email)
        || expiry(&approval.expires_at).is_none()
    {
        return Err(invalid_response());
    }
    if pending
        .expected_user
        .is_some_and(|id| id != approval.user.id)
        || pending
            .expected_email
            .as_ref()
            .is_some_and(|email| !same_email(email, &approval.user.email))
    {
        return Err(identity_error());
    }
    Ok(SavedCredentials {
        origin: pending.origin.clone(),
        user_id: approval.user.id,
        email: approval.user.email,
        token: pending.token.clone(),
        expires_at: approval.expires_at,
        scopes: approval.scopes,
    })
}

enum Login {
    Pending(Pending),
    Connected(SavedCredentials),
}

fn begin_login(
    vault: &impl Vault,
    api: &impl DeviceApi,
    mut target: LoginTarget,
) -> Result<Login, Failure> {
    let origin = target.origin.origin().ascii_serialization();
    let mut expected_user = target.expected_user;
    match vault.load()? {
        Some(Stored::Connected(saved)) => {
            if saved.origin != origin
                || expected_user.is_some_and(|id| id != saved.user_id)
                || target
                    .expected_email
                    .as_ref()
                    .is_some_and(|email| !same_email(email, &saved.email))
            {
                return Err(identity_error());
            }
            if !target.access.matches(&saved.scopes) {
                return Err(Failure::operational(
                    "access_conflict",
                    409,
                    "Run auth logout before requesting a different access level.",
                ));
            }
            if let Some(approval) = api.session(&saved.token, Some(saved.user_id))? {
                check_grant(&saved, &approval)?;
                return Ok(Login::Connected(saved));
            }
            target.expected_email = Some(canonical_email(&saved.email));
            expected_user = Some(saved.user_id);
        }
        Some(Stored::Pending(pending)) => {
            if pending.origin != origin
                || expected_user.is_some_and(|id| Some(id) != pending.expected_user)
                || target.expected_email.as_ref().is_some_and(|email| {
                    pending
                        .expected_email
                        .as_ref()
                        .is_none_or(|prior| !same_email(email, prior))
                })
                || pending.access != target.access
                || pending.web_url != target.web_url.as_str()
            {
                return Err(Failure::operational(
                    "pending_authorization_conflict",
                    409,
                    "Resume auth login with the original settings, or use auth logout to reconcile the pending authorization.",
                ));
            }
            pending.device.validate()?;
            if expiry(&pending.device.expires_at).is_some_and(|expires_at| expires_at > now()) {
                return Ok(Login::Pending(pending));
            }
            if let Some(approval) = cancel_or_verify(api, &pending)? {
                return finish_login(vault, api, pending, approval).map(Login::Connected);
            }
            target.expected_email = pending.expected_email.as_deref().map(canonical_email);
            expected_user = pending.expected_user;
        }
        None => {}
    }
    let mut random = [0; 32];
    getrandom::fill(&mut random).map_err(|_| {
        Failure::operational(
            "secure_random_unavailable",
            0,
            "Retry on a system with a working secure random source.",
        )
    })?;
    let token = format!("tmk_{}", URL_SAFE_NO_PAD.encode(random));
    let digest = format!("{:x}", Sha256::digest(token.as_bytes()));
    let device = api.start(target.access, &digest, target.expected_email.as_deref())?;
    device.validate()?;
    if expiry(&device.expires_at).is_none_or(|until| until <= now()) {
        return Err(invalid_response());
    }
    let pending = Pending {
        origin,
        web_url: target.web_url.to_string(),
        expected_email: target.expected_email,
        expected_user,
        access: target.access,
        token,
        device,
    };
    vault.save(&Stored::Pending(pending.clone()))?;
    Ok(Login::Pending(pending))
}

fn finish_login(
    vault: &impl Vault,
    api: &impl DeviceApi,
    pending: Pending,
    approval: Approval,
) -> Result<SavedCredentials, Failure> {
    if pending
        .expected_user
        .is_some_and(|id| id != approval.user.id)
        || pending
            .expected_email
            .as_ref()
            .is_some_and(|email| !same_email(email, &approval.user.email))
    {
        let actual = api
            .session(&pending.token, None)?
            .ok_or_else(invalid_response)?;
        if actual.user.id != approval.user.id {
            return Err(invalid_response());
        }
        let mut issued = pending.clone();
        issued.expected_user = None;
        issued.expected_email = None;
        let saved = pending_credentials(&issued, actual)?;
        revoke_and_clear(vault, api, &saved)?;
        return Err(identity_error());
    }
    let saved = pending_credentials(&pending, approval)?;
    if !pending.access.matches(&saved.scopes)
        || expiry(&saved.expires_at).is_none_or(|until| until <= now())
    {
        return Err(grant_error());
    }
    let session = api
        .session(&saved.token, Some(saved.user_id))?
        .ok_or_else(invalid_response)?;
    check_grant(&saved, &session)?;
    vault.save(&Stored::Connected(saved.clone()))?;
    Ok(saved)
}

fn saved_status(saved: &SavedCredentials, connected: bool) -> Value {
    let days_left = expiry(&saved.expires_at).map_or(0, |until| {
        let seconds = (until - now()).num_seconds().max(0);
        (seconds + 86_399) / 86_400
    });
    let access = if Access::Write.matches(&saved.scopes) {
        "write"
    } else {
        "read"
    };
    let next_action = if !connected {
        Some(format!(
            "Run auth login --access {access} for the same account."
        ))
    } else if days_left <= WARN_EXPIRY_DAYS {
        Some(format!(
            "Run auth logout, then auth login --access {access} for the same account."
        ))
    } else {
        None
    };
    let mut result = json!({
        "status": if connected { "connected" } else if days_left == 0 { "expired" } else { "revoked" },
        "connected": connected,
        "origin": saved.origin,
        "account": { "id": saved.user_id, "email": saved.email },
        "access": access,
        "expires_at": saved.expires_at,
        "expires_in_days": days_left,
        "expires_soon": connected && days_left <= WARN_EXPIRY_DAYS,
        "scopes": saved.scopes,
    });
    if let Some(action) = next_action {
        result["next_action"] = json!(action);
    }
    result
}

fn revoke_and_clear(
    vault: &impl Vault,
    api: &impl DeviceApi,
    saved: &SavedCredentials,
) -> Result<Value, Failure> {
    if let Some(current) = api.session(&saved.token, Some(saved.user_id))? {
        check_identity(saved, &current)?;
        let attempted = api.revoke(saved);
        if api.session(&saved.token, Some(saved.user_id))?.is_some() {
            return Err(attempted.err().unwrap_or_else(|| {
                Failure::operational(
                    "revocation_unconfirmed",
                    503,
                    "Run auth logout again to verify revocation.",
                )
            }));
        }
    }
    vault.clear()?;
    Ok(json!({ "status": "signed_out", "revoked": true }))
}

fn cancel_or_verify(api: &impl DeviceApi, pending: &Pending) -> Result<Option<Approval>, Failure> {
    match api.cancel(pending) {
        Ok(()) => Ok(None),
        Err(error)
            if matches!(
                error.code.as_str(),
                "cli_device_already_issued" | "cli_device_unavailable" | "device_expired"
            ) =>
        {
            api.session(&pending.token, pending.expected_user)
        }
        Err(error) => Err(error),
    }
}

fn cancel_pending(
    vault: &impl Vault,
    api: &impl DeviceApi,
    pending: &Pending,
) -> Result<Value, Failure> {
    if let Some(approval) = cancel_or_verify(api, pending)? {
        let saved = pending_credentials(pending, approval)?;
        return revoke_and_clear(vault, api, &saved);
    }
    vault.clear()?;
    Ok(json!({ "status": "signed_out", "revoked": true }))
}

fn show_approval(pending: &Pending, no_open: bool) -> Result<(), Failure> {
    let stderr = io::stderr();
    if !no_open && stderr.is_terminal() {
        let _ = open_browser(&pending.web_url);
    }
    writeln!(
        stderr.lock(),
        "Open {} and enter code {}.",
        pending.web_url,
        pending.device.user_code
    )
    .map_err(|_| {
        Failure::operational(
            "output_unavailable",
            0,
            "Run auth login again with a working stderr stream.",
        )
    })
}

pub(crate) fn open_browser(url: &str) -> Result<(), Failure> {
    #[cfg(target_os = "macos")]
    let opener = "/usr/bin/open";
    #[cfg(not(target_os = "macos"))]
    let opener = "xdg-open";
    let status = std::process::Command::new(opener)
        .arg(url)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status();
    if status.is_ok_and(|status| status.success()) {
        Ok(())
    } else {
        Err(Failure::operational(
            "browser_unavailable",
            0,
            "Open the settings URL in a browser.",
        ))
    }
}

pub(crate) fn login(
    origin: &str,
    expected_email: Option<&str>,
    expected_user: Option<&str>,
    access: &str,
    web_url: Option<&str>,
    no_open: bool,
) -> Result<Value, Failure> {
    let mut target = LoginTarget::new(origin, expected_email, Access::parse(access)?, web_url)?;
    target.expected_user = expected_user
        .map(|id| {
            Uuid::parse_str(id)
                .map_err(|_| Failure::input("The expected workspace must be a UUID."))
        })
        .transpose()?;
    let _guard = system::guard()?;
    let api = Service::new(target.origin.clone())?;
    let pending = match begin_login(&system::Keychain, &api, target)? {
        Login::Pending(pending) => pending,
        Login::Connected(saved) => return Ok(saved_status(&saved, true)),
    };
    show_approval(&pending, no_open)?;
    let deadline = expiry(&pending.device.expires_at).ok_or_else(invalid_response)?;
    let interval = Duration::from_secs(pending.device.interval_seconds);
    while now() < deadline {
        let remaining = (deadline - now()).to_std().unwrap_or_default();
        std::thread::sleep(interval.min(remaining));
        if now() >= deadline {
            break;
        }
        match api.poll(&pending) {
            Ok(Poll::Pending) => {}
            Ok(Poll::Approved { grant }) => {
                let saved = finish_login(&system::Keychain, &api, pending, grant)?;
                return Ok(saved_status(&saved, true));
            }
            Err(error)
                if matches!(
                    error.code.as_str(),
                    "cli_device_unavailable" | "device_expired"
                ) =>
            {
                if let Some(grant) = api.session(&pending.token, pending.expected_user)? {
                    let saved = finish_login(&system::Keychain, &api, pending, grant)?;
                    return Ok(saved_status(&saved, true));
                }
                let mut pending = pending;
                pending.device.expires_at = now().to_rfc3339();
                system::Keychain.save(&Stored::Pending(pending))?;
                return Err(error);
            }
            Err(error) => return Err(error),
        }
    }
    Err(Failure::operational(
        "device_expired",
        410,
        "Run auth login again to reconcile the expired approval.",
    ))
}

fn check_selection(
    state: Option<&Stored>,
    selection: crate::api::Connection,
) -> Result<(), Failure> {
    use crate::api::explicit_setting;
    let origin = explicit_setting(selection.origin, "TORMIE_API_URL")?;
    let user = explicit_setting(selection.expected_user, "TORMIE_EXPECTED_USER_ID")?
        .map(|value| {
            Uuid::parse_str(&value)
                .map_err(|_| Failure::input("The expected workspace must be a UUID."))
        })
        .transpose()?;
    let email = explicit_setting(selection.expected_email, "TORMIE_EXPECTED_EMAIL")?;
    let Some(state) = state else {
        return Ok(());
    };
    let (saved_origin, saved_user, saved_email) = match state {
        Stored::Pending(pending) => (
            pending.origin.as_str(),
            pending.expected_user,
            pending.expected_email.as_deref(),
        ),
        Stored::Connected(saved) => (
            saved.origin.as_str(),
            Some(saved.user_id),
            Some(saved.email.as_str()),
        ),
    };
    if origin
        .as_deref()
        .map(parse_origin)
        .transpose()?
        .is_some_and(|value| value.origin().ascii_serialization() != saved_origin)
        || user.is_some_and(|expected| Some(expected) != saved_user)
        || email
            .as_deref()
            .is_some_and(|expected| saved_email.is_none_or(|value| !same_email(expected, value)))
    {
        return Err(identity_error());
    }
    Ok(())
}

pub(crate) fn status(selection: crate::api::Connection) -> Result<Value, Failure> {
    system::require_keychain()?;
    let state = system::Keychain.load()?;
    check_selection(state.as_ref(), selection)?;
    match state {
        None => Ok(json!({ "status": "signed_out", "connected": false })),
        Some(Stored::Pending(pending)) => {
            let api = Service::new(parse_origin(&pending.origin)?)?;
            let active = api.session(&pending.token, pending.expected_user)?;
            if let Some(approval) = active {
                let saved = pending_credentials(&pending, approval)?;
                if !pending.access.matches(&saved.scopes) {
                    return Err(grant_error());
                }
                let mut result = saved_status(&saved, false);
                result["status"] = json!("approval_received");
                result["next_action"] =
                    json!("Run auth login again to finish saving the verified credential.");
                return Ok(result);
            }
            Ok(json!({
                "status": if expiry(&pending.device.expires_at).is_some_and(|until| until > now()) { "pending" } else { "pending_expired" },
                "connected": false,
                "origin": pending.origin,
                "expires_at": pending.device.expires_at,
                "access": pending.access,
            }))
        }
        Some(Stored::Connected(mut saved)) => {
            refresh_grant(&mut saved);
            if expiry(&saved.expires_at).is_none_or(|until| until <= now()) {
                return Ok(saved_status(&saved, false));
            }
            let api = Service::new(parse_origin(&saved.origin)?)?;
            let session = api.session(&saved.token, Some(saved.user_id))?;
            if let Some(approval) = &session {
                check_grant(&saved, approval)?;
            }
            Ok(saved_status(&saved, session.is_some()))
        }
    }
}

pub(crate) fn logout(selection: crate::api::Connection) -> Result<Value, Failure> {
    let _guard = system::guard()?;
    let state = system::Keychain.load()?;
    check_selection(state.as_ref(), selection)?;
    match state {
        None => Ok(json!({ "status": "signed_out", "revoked": true })),
        Some(Stored::Connected(saved)) => {
            let api = Service::new(parse_origin(&saved.origin)?)?;
            revoke_and_clear(&system::Keychain, &api, &saved)
        }
        Some(Stored::Pending(pending)) => {
            let api = Service::new(parse_origin(&pending.origin)?)?;
            cancel_pending(&system::Keychain, &api, &pending)
        }
    }
}

pub(crate) fn saved_credentials() -> Result<Option<SavedCredentials>, Failure> {
    let mut saved = load_credentials(&system::Keychain)?;
    if let Some(ref mut grant) = saved { refresh_grant(grant); }
    Ok(saved)
}

fn refresh_grant(saved: &mut SavedCredentials) {
    if expiry(&saved.expires_at).is_none_or(|until| until > now() + chrono::Duration::days(WARN_EXPIRY_DAYS)) { return; }
    let result = (|| -> Result<String, Failure> {
        let service = Service::new(parse_origin(&saved.origin)?)?;
        let result: Value = response(send(service.request(Method::POST, "/auth/cli/device/refresh").bearer_auth(&saved.token))?)?;
        let value = result["expires_at"].as_str().ok_or_else(invalid_response)?;
        if expiry(value).is_none_or(|until| until <= now()) { return Err(invalid_response()); }
        Ok(value.to_string())
    })();
    if let Ok(value) = result {
        let mut updated = saved.clone();
        updated.expires_at = value;
        if system::Keychain.save(&Stored::Connected(updated.clone())).is_ok() { *saved = updated; }
    }
}

fn load_credentials(vault: &impl Vault) -> Result<Option<SavedCredentials>, Failure> {
    match vault.load()? {
        Some(Stored::Connected(saved))
            if expiry(&saved.expires_at).is_some_and(|until| until > now()) =>
        {
            Ok(Some(saved))
        }
        Some(Stored::Connected(_)) => Err(Failure::operational(
            "credential_expired",
            401,
            "Run auth login with the same account and access to renew the CLI credential.",
        )),
        Some(Stored::Pending(_)) => Err(Failure::operational(
            "authorization_pending",
            401,
            "Run auth login with the original settings to finish the pending approval.",
        )),
        None => Ok(None),
    }
}

pub(crate) fn has_saved_credentials() -> Result<bool, Failure> {
    Ok(system::Keychain.load()?.is_some())
}

#[cfg(unix)]
fn lock_file(file: &std::fs::File) -> io::Result<()> {
    use std::os::fd::AsRawFd;
    // The open file owns the advisory lock until the guard is dropped.
    if unsafe { libc::flock(file.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) } == 0 {
        Ok(())
    } else {
        Err(io::Error::last_os_error())
    }
}

#[cfg(target_os = "macos")]
mod system {
    use super::*;
    use std::fs::{self, File, OpenOptions};
    use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt};

    const KEYCHAIN_SERVICE: &str = "com.tormie.native-cli.device";
    const ITEM_NOT_FOUND: i32 = -25300;

    pub(super) struct Keychain;
    pub(super) struct Guard {
        _file: File,
    }

    fn keychain_account() -> Result<String, Failure> {
        const VARIABLE: &str = "TORMIE_NATIVE_PROFILE";
        let Some(label) = std::env::var_os(VARIABLE) else {
            return Ok("current".into());
        };
        let label = label.into_string().map_err(|_| bad_profile())?;
        if !(1..=32).contains(&label.len())
            || !label
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
        {
            return Err(bad_profile());
        }
        Ok(label)
    }

    fn bad_profile() -> Failure {
        Failure::input("TORMIE_NATIVE_PROFILE must contain 1–32 ASCII letters, digits or hyphens.")
    }

    fn vault_error() -> Failure {
        Failure::operational(
            "keychain_unavailable",
            503,
            "Unlock the login Keychain and retry the same auth command.",
        )
    }

    impl Vault for Keychain {
        fn load(&self) -> Result<Option<Stored>, Failure> {
            use security_framework::passwords::get_generic_password;
            match get_generic_password(KEYCHAIN_SERVICE, &keychain_account()?) {
                Ok(bytes) => serde_json::from_slice(&bytes)
                    .map(Some)
                    .map_err(|_| vault_error()),
                Err(error) if error.code() == ITEM_NOT_FOUND => Ok(None),
                Err(_) => Err(vault_error()),
            }
        }

        fn save(&self, state: &Stored) -> Result<(), Failure> {
            use security_framework::passwords::set_generic_password;
            let bytes = serde_json::to_vec(state).map_err(|_| vault_error())?;
            set_generic_password(KEYCHAIN_SERVICE, &keychain_account()?, &bytes)
                .map_err(|_| vault_error())
        }

        fn clear(&self) -> Result<(), Failure> {
            use security_framework::passwords::delete_generic_password;
            match delete_generic_password(KEYCHAIN_SERVICE, &keychain_account()?) {
                Ok(()) => Ok(()),
                Err(error) if error.code() == ITEM_NOT_FOUND => Ok(()),
                Err(_) => Err(vault_error()),
            }
        }
    }

    pub(super) fn require_keychain() -> Result<(), Failure> {
        Ok(())
    }

    pub(super) fn guard() -> Result<Guard, Failure> {
        let account = keychain_account()?;
        let home = std::env::var_os("HOME").filter(|value| !value.is_empty()).map(std::path::PathBuf::from).ok_or_else(vault_error)?;
        let directory = home.join("Library/Application Support/Tormie Native CLI");
        fs::DirBuilder::new()
            .mode(0o700)
            .recursive(true)
            .create(&directory)
            .map_err(|_| vault_error())?;
        let file = OpenOptions::new()
            .read(true)
            .write(true)
            .create(true)
            .truncate(false)
            .mode(0o600)
            .open(directory.join(format!("authorization-{account}.lock")))
            .map_err(|_| vault_error())?;
        lock_file(&file).map_err(|_| {
            Failure::operational(
                "authorization_busy",
                409,
                "Wait for the current auth command, or interrupt it before retrying.",
            )
        })?;
        Ok(Guard { _file: file })
    }
}

#[cfg(all(unix, not(target_os = "macos")))]
mod system {
    use super::*;
    use std::fs::{self, OpenOptions};
    use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt, PermissionsExt};
    use std::path::PathBuf;

    pub(super) struct Keychain;
    pub(super) struct Guard { _file: std::fs::File }
    fn error() -> Failure { Failure::operational("vault_unavailable", 503, "Could not access the local credential vault.") }
    fn directory() -> Result<PathBuf, Failure> {
        let base = std::env::var_os("XDG_CONFIG_HOME").filter(|v| !v.is_empty()).map(PathBuf::from)
            .filter(|v| v.is_absolute()).or_else(|| std::env::var_os("HOME").filter(|v| !v.is_empty()).map(|p| PathBuf::from(p).join(".config"))).ok_or_else(error)?;
        let dir = base.join("tormie");
        fs::DirBuilder::new().recursive(true).mode(0o700).create(&dir).map_err(|_| error())?;
        fs::set_permissions(&dir, fs::Permissions::from_mode(0o700)).map_err(|_| error())?;
        Ok(dir)
    }
    impl Vault for Keychain {
        fn load(&self) -> Result<Option<Stored>, Failure> {
            match fs::read(directory()?.join("credentials.json")) {
                Ok(bytes) => serde_json::from_slice(&bytes).map(Some).map_err(|_| error()),
                Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
                Err(_) => Err(error()),
            }
        }
        fn save(&self, state: &Stored) -> Result<(), Failure> {
            let dir = directory()?;
            let tmp = dir.join(format!(".credentials-{}.tmp", Uuid::new_v4()));
            let result = (|| {
                let mut file = OpenOptions::new().write(true).create_new(true).mode(0o600).open(&tmp).map_err(|_| error())?;
                serde_json::to_writer(&mut file, state).map_err(|_| error())?;
                file.sync_all().map_err(|_| error())?;
                fs::rename(&tmp, dir.join("credentials.json")).map_err(|_| error())
            })();
            if result.is_err() { let _ = fs::remove_file(tmp); }
            result
        }
        fn clear(&self) -> Result<(), Failure> {
            match fs::remove_file(directory()?.join("credentials.json")) {
                Ok(()) => Ok(()), Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()), Err(_) => Err(error())
            }
        }
    }
    #[cfg(test)]
    #[test]
    fn file_vault_round_trip_and_permissions() {
        use std::os::unix::fs::PermissionsExt;
        if std::env::var_os("TORMIE_VAULT_TEST_CHILD").is_none() {
            let base = std::env::temp_dir().join(format!("tormie-vault-test-{}", Uuid::new_v4()));
            std::fs::create_dir_all(&base).unwrap();
            let status = std::process::Command::new(std::env::current_exe().unwrap())
                .args(["--exact", "auth::system::file_vault_round_trip_and_permissions"])
                .env("TORMIE_VAULT_TEST_CHILD", "1")
                .env("XDG_CONFIG_HOME", &base)
                .status().unwrap();
            std::fs::remove_dir_all(base).unwrap();
            assert!(status.success());
            return;
        }
        let base = PathBuf::from(std::env::var_os("XDG_CONFIG_HOME").unwrap());
        let state = Stored::Connected(SavedCredentials {
            origin: "https://example.invalid".into(), user_id: Uuid::new_v4(),
            email: "synthetic@example.invalid".into(), token: "synthetic".into(),
            expires_at: "2099-01-01T00:00:00Z".into(), scopes: vec!["records:read".into()],
        });
        Keychain.save(&state).unwrap();
        assert!(matches!(Keychain.load().unwrap(), Some(Stored::Connected(_))));
        assert_eq!(std::fs::metadata(base.join("tormie")).unwrap().permissions().mode() & 0o777, 0o700);
        assert_eq!(std::fs::metadata(base.join("tormie/credentials.json")).unwrap().permissions().mode() & 0o777, 0o600);
        Keychain.clear().unwrap();
        assert!(Keychain.load().unwrap().is_none());
    }
    pub(super) fn require_keychain() -> Result<(), Failure> { directory().map(|_| ()) }
    pub(super) fn guard() -> Result<Guard, Failure> {
        let file = OpenOptions::new().read(true).write(true).create(true).mode(0o600).open(directory()?.join("credentials.lock")).map_err(|_| error())?;
        lock_file(&file).map_err(|_| Failure::operational("authorization_busy",409,"Wait for the current auth command, or interrupt it before retrying."))?;
        Ok(Guard { _file: file })
    }
}

#[cfg(not(unix))]
mod system {
    use super::*;
    pub(super) struct Keychain;
    pub(super) struct Guard;
    fn unsupported() -> Failure { Failure::operational("vault_unavailable", 503, "Saved device authorization is unavailable on this system.") }
    impl Vault for Keychain {
        fn load(&self) -> Result<Option<Stored>, Failure> { Ok(None) }
        fn save(&self, _: &Stored) -> Result<(), Failure> { Err(unsupported()) }
        fn clear(&self) -> Result<(), Failure> { Err(unsupported()) }
    }
    pub(super) fn require_keychain() -> Result<(), Failure> { Err(unsupported()) }
    pub(super) fn guard() -> Result<Guard, Failure> { Err(unsupported()) }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::{Cell, RefCell};

    const ACCOUNT: Uuid = Uuid::from_u128(0x6c9e8faf070f4aa0b7a2760c70b08f9e);
    const EMAIL: &str = "synthetic@example.invalid";
    const EXPIRY: &str = "2099-12-01T00:00:00Z";

    #[derive(Default)]
    struct MemoryVault(RefCell<Option<Stored>>);

    impl Vault for MemoryVault {
        fn load(&self) -> Result<Option<Stored>, Failure> {
            Ok(self.0.borrow().clone())
        }

        fn save(&self, state: &Stored) -> Result<(), Failure> {
            self.0.replace(Some(state.clone()));
            Ok(())
        }

        fn clear(&self) -> Result<(), Failure> {
            self.0.take();
            Ok(())
        }
    }

    #[derive(Default)]
    struct DeviceFixture {
        starts: Cell<usize>,
        live: RefCell<Option<Approval>>,
        revoked: Cell<bool>,
        cancelled: Cell<bool>,
        fail_revoke: Cell<bool>,
        cancel_error: Cell<Option<&'static str>>,
        sessions: Cell<usize>,
    }

    impl DeviceApi for DeviceFixture {
        fn start(&self, _: Access, hash: &str, _: Option<&str>) -> Result<Device, Failure> {
            assert_eq!(hash.len(), 64);
            self.starts.set(self.starts.get() + 1);
            Ok(Device {
                device_code: "synthetic-device".into(),
                user_code: "AB12-CD34".into(),
                expires_at: EXPIRY.into(),
                interval_seconds: 2,
            })
        }

        fn poll(&self, _: &Pending) -> Result<Poll, Failure> {
            Ok(self
                .live
                .borrow()
                .clone()
                .map_or(Poll::Pending, |grant| Poll::Approved { grant }))
        }

        fn cancel(&self, _: &Pending) -> Result<(), Failure> {
            if let Some(code) = self.cancel_error.get() {
                return Err(Failure::operational(code, 503, "Retry cancellation."));
            }
            if self.live.borrow().is_some() {
                return Err(Failure::operational(
                    "cli_device_already_issued",
                    409,
                    "Revoke the token.",
                ));
            }
            self.cancelled.set(true);
            Ok(())
        }

        fn session(&self, _: &str, _: Option<Uuid>) -> Result<Option<Approval>, Failure> {
            self.sessions.set(self.sessions.get() + 1);
            Ok(self.live.borrow().clone())
        }

        fn revoke(&self, _: &SavedCredentials) -> Result<(), Failure> {
            if self.fail_revoke.replace(false) {
                return Err(Failure::operational(
                    "connection_failed",
                    0,
                    "Retry logout.",
                ));
            }
            self.revoked.set(true);
            self.live.take();
            Ok(())
        }
    }

    fn target(access: Access) -> LoginTarget {
        LoginTarget::new(DEFAULT_ORIGIN, Some(EMAIL), access, None).unwrap()
    }

    fn approval(access: Access) -> Approval {
        Approval {
            user: Account {
                id: ACCOUNT,
                email: EMAIL.into(),
            },
            scopes: access
                .scopes()
                .iter()
                .map(|scope| (*scope).into())
                .collect(),
            expires_at: EXPIRY.into(),
        }
    }

    #[test]
    fn reuses_the_persisted_token_and_device_after_an_interruption() {
        let vault = MemoryVault::default();
        let api = DeviceFixture::default();
        let first = begin_login(&vault, &api, target(Access::Read)).unwrap();
        let resumed = begin_login(&vault, &api, target(Access::Read)).unwrap();
        let (Login::Pending(first), Login::Pending(resumed)) = (first, resumed) else {
            panic!("expected a pending device approval");
        };
        assert_eq!(api.starts.get(), 1);
        assert!(
            first.token == resumed.token && first.device.device_code == resumed.device.device_code
        );
    }

    #[test]
    fn refuses_unrequested_scopes_without_losing_the_pending_request() {
        let vault = MemoryVault::default();
        let api = DeviceFixture::default();
        let Login::Pending(pending) = begin_login(&vault, &api, target(Access::Read)).unwrap()
        else {
            panic!("expected a pending device approval");
        };
        let result = finish_login(&vault, &api, pending, approval(Access::Write));
        assert_eq!(result.err().unwrap().code, "grant_mismatch");
        assert!(matches!(vault.load().unwrap(), Some(Stored::Pending(_))));
    }

    #[test]
    fn only_clears_active_credentials_after_confirming_revocation() {
        let vault = MemoryVault::default();
        let api = DeviceFixture::default();
        let Login::Pending(pending) = begin_login(&vault, &api, target(Access::Read)).unwrap()
        else {
            panic!("expected a pending device approval");
        };
        api.live.replace(Some(approval(Access::Read)));
        let saved = finish_login(&vault, &api, pending, approval(Access::Read)).unwrap();
        api.fail_revoke.set(true);
        assert_eq!(
            revoke_and_clear(&vault, &api, &saved).unwrap_err().code,
            "connection_failed"
        );
        assert!(matches!(vault.load().unwrap(), Some(Stored::Connected(_))));
        let result = revoke_and_clear(&vault, &api, &saved).unwrap();
        assert_eq!(result["revoked"], true);
        assert!(api.revoked.get());
        assert!(vault.load().unwrap().is_none());
    }

    #[test]
    fn pending_logout_cancels_or_revokes_when_issuance_already_happened() {
        for issued in [false, true] {
            let vault = MemoryVault::default();
            let api = DeviceFixture::default();
            let Login::Pending(pending) = begin_login(&vault, &api, target(Access::Read)).unwrap()
            else {
                panic!("expected a pending device approval");
            };
            if issued {
                api.live.replace(Some(approval(Access::Read)));
            }
            assert_eq!(
                cancel_pending(&vault, &api, &pending).unwrap()["revoked"],
                true
            );
            assert_eq!(api.cancelled.get(), !issued);
            assert_eq!(api.revoked.get(), issued);
            assert!(vault.load().unwrap().is_none());
        }
    }

    #[test]
    fn expired_credential_cannot_fall_back_and_renewal_keeps_account_pinned() {
        let vault = MemoryVault::default();
        let api = DeviceFixture::default();
        let Login::Pending(pending) = begin_login(&vault, &api, target(Access::Read)).unwrap()
        else {
            panic!("expected a pending device approval");
        };
        let mut saved = pending_credentials(&pending, approval(Access::Read)).unwrap();
        saved.expires_at = "2000-01-01T00:00:00Z".into();
        vault.save(&Stored::Connected(saved.clone())).unwrap();
        assert_eq!(saved_status(&saved, false)["status"], "expired");
        assert_eq!(
            load_credentials(&vault).err().unwrap().code,
            "credential_expired"
        );
        let renewal = LoginTarget::new(DEFAULT_ORIGIN, None, Access::Read, None).unwrap();
        let Login::Pending(renewed) = begin_login(&vault, &api, renewal).unwrap() else {
            panic!("expected a pending renewal");
        };
        assert_eq!(renewed.expected_user, Some(ACCOUNT));
        assert_eq!(renewed.expected_email.as_deref(), Some(EMAIL));
    }

    #[test]
    fn unicode_email_matches_the_approved_grant_and_remains_revocable() {
        assert_eq!(
            canonical_email("\u{feff}İ.ΟΣ@example.invalid\u{00a0}"),
            "i\u{307}.ος@example.invalid"
        );
        let vault = MemoryVault::default();
        let api = DeviceFixture::default();
        let target = || {
            LoginTarget::new(
                DEFAULT_ORIGIN,
                Some("MÜLLER@example.invalid"),
                Access::Read,
                None,
            )
            .unwrap()
        };
        let Login::Pending(mut pending) = begin_login(&vault, &api, target()).unwrap() else {
            panic!("expected a pending device approval");
        };
        assert_eq!(
            pending.expected_email.as_deref(),
            Some("müller@example.invalid")
        );
        // A pending request saved by the previous CLI may still hold uppercase Unicode.
        pending.expected_email = Some("mÜller@example.invalid".into());
        vault.save(&Stored::Pending(pending)).unwrap();
        let Login::Pending(pending) = begin_login(&vault, &api, target()).unwrap() else {
            panic!("expected to resume the same approval");
        };
        let mut grant = approval(Access::Read);
        grant.user.email = "müller@example.invalid".into();
        api.live.replace(Some(grant.clone()));
        assert!(pending_credentials(&pending, grant).is_ok());
        assert_eq!(
            cancel_pending(&vault, &api, &pending).unwrap()["revoked"],
            true
        );
        assert!(api.revoked.get());
    }

    #[test]
    fn expired_pending_waits_for_cancellation_or_recovers_an_issued_grant() {
        for (cancel_error, issued) in [
            (None, false),
            (None, true),
            (Some("cli_device_already_issued"), false),
            (Some("cli_device_unavailable"), false),
            (Some("cli_device_unavailable"), true),
            (Some("connection_failed"), false),
        ] {
            let vault = MemoryVault::default();
            let api = DeviceFixture::default();
            let Login::Pending(mut pending) =
                begin_login(&vault, &api, target(Access::Read)).unwrap()
            else {
                panic!("expected a pending device approval");
            };
            pending.device.expires_at = "2000-01-01T00:00:00Z".into();
            let original_token = pending.token.clone();
            vault.save(&Stored::Pending(pending)).unwrap();
            api.cancel_error.set(cancel_error);
            if issued {
                api.live.replace(Some(approval(Access::Read)));
            }
            let resolution = begin_login(&vault, &api, target(Access::Read));
            if cancel_error == Some("connection_failed") {
                assert_eq!(resolution.err().unwrap().code, "connection_failed");
                assert_eq!(api.starts.get(), 1);
                let Some(Stored::Pending(old)) = vault.load().unwrap() else {
                    panic!("expected to preserve an unconfirmed cancellation");
                };
                assert!(old.token == original_token);
            } else if issued {
                let Login::Connected(saved) = resolution.unwrap() else {
                    panic!("expected to recover the already-issued token");
                };
                assert_eq!(api.starts.get(), 1);
                assert!(saved.token == original_token);
            } else {
                let Login::Pending(new) = resolution.unwrap() else {
                    panic!("expected a fresh request after confirming the previous one is closed");
                };
                assert_eq!(api.starts.get(), 2);
                assert!(new.token != original_token);
                assert_eq!(api.cancelled.get(), cancel_error.is_none());
                assert_eq!(
                    api.sessions.get(),
                    if cancel_error.is_some() { 1 } else { 0 }
                );
            }
        }
    }

    #[test]
    fn opens_official_settings_and_keeps_self_hosted_realms_separate() {
        let official = target(Access::Read);
        assert_eq!(
            official.web_url.as_str(),
            "https://app.tormie.com/?settings=developer"
        );
        let self_hosted =
            LoginTarget::new("http://127.0.0.1:4173/api/v1", None, Access::Read, None).unwrap();
        assert_eq!(
            self_hosted.web_url.as_str(),
            "http://127.0.0.1:4173/?settings=developer"
        );
        assert!(
            LoginTarget::new(
                DEFAULT_ORIGIN,
                None,
                Access::Read,
                Some("https://example.invalid")
            )
            .is_err()
        );
    }
}
