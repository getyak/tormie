use std::path::Path;

use serde_json::{Value, json};

use crate::{api::Connection, auth::SavedCredentials, error::Failure};

pub(crate) const CHAT_SCOPES: &[&str] = &["messages:read", "messages:write", "agent:run"];

#[derive(Clone, Copy, Default, clap::ValueEnum)]
pub(crate) enum Access {
    #[default]
    Read,
    Chat,
}

pub(crate) fn credentials() -> Result<Option<SavedCredentials>, Failure> {
    platform::credentials(Access::Read)
}

pub(crate) fn chat_credentials() -> Result<Option<SavedCredentials>, Failure> {
    platform::credentials(Access::Chat)
}

pub(crate) fn status(connection: Connection, access: Access) -> Result<Value, Failure> {
    platform::status(connection, access)
}

#[cfg(target_os = "macos")]
pub(crate) use platform::open_installer;
pub(crate) use platform::{connect, disconnect};

#[cfg(not(target_os = "macos"))]
mod platform {
    use super::*;

    pub(super) fn credentials(_: Access) -> Result<Option<SavedCredentials>, Failure> {
        Ok(None)
    }

    pub(super) fn status(_: Connection, _: Access) -> Result<Value, Failure> {
        Ok(json!({"status":"signed_out","state":"not_configured","connected":false,"stored":false}))
    }

    pub(crate) fn connect(_: Connection, _: Option<&Path>, _: Access) -> Result<Value, Failure> {
        Err(Failure::operational(
            "mac_account_unavailable",
            503,
            "Supply an explicitly scoped token on this platform.",
        ))
    }

    pub(crate) fn disconnect(_: Connection, _: Access) -> Result<Value, Failure> {
        Ok(json!({"local_cleared":true,"revoked":true}))
    }
}

#[cfg(target_os = "macos")]
mod platform {
    use super::*;
    use std::env;
    use std::fs::{self, File, OpenOptions};
    use std::io::{Read, Write};
    use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt};
    use std::path::PathBuf;
    use std::process::{Command, Stdio};

    use chrono::{DateTime, Utc};
    use security_framework::passwords::{
        delete_generic_password, get_generic_password, set_generic_password,
    };
    use serde::{Deserialize, Serialize};
    use sha2::{Digest, Sha256};
    use uuid::Uuid;

    use crate::api::{Api, api_origin, explicit_setting, revoke_session, valid_token};
    use crate::auth::canonical_email;

    const PROFILE: &str = "com.cubxxw.tormie.cli.profile.v1";
    const APP_ID: &str = "com.cubxxw.tormie.pi-prototype";
    const READ_SCOPES: &[&str] = &["records:read", "messages:read", "space:read"];
    const CHAT_LINK_SCOPES: &[&str] = &[
        "records:read",
        "messages:read",
        "space:read",
        "messages:write",
        "agent:run",
    ];

    impl Access {
        fn scopes(self) -> &'static [&'static str] {
            match self {
                Self::Read => READ_SCOPES,
                Self::Chat => CHAT_LINK_SCOPES,
            }
        }

        fn service(self) -> &'static str {
            match self {
                Self::Read => PROFILE,
                Self::Chat => "com.cubxxw.tormie.cli.chat.v1",
            }
        }

        fn disconnect_hint(self) -> &'static str {
            match self {
                Self::Read => "Run tormie auth disconnect with the same verified Mac account.",
                Self::Chat => {
                    "Run tormie auth disconnect --access chat with the same verified Mac account."
                }
            }
        }
    }

    #[derive(Clone, Deserialize, Serialize)]
    struct User {
        id: Uuid,
        email: String,
    }

    #[derive(Deserialize, Serialize)]
    struct Profile {
        format: u8,
        state: String,
        origin: String,
        user: User,
        app_path: Option<PathBuf>,
        marker: String,
        scopes: Vec<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        token: Option<String>,
        token_id: Option<String>,
        expires_at: Option<String>,
    }

    fn keychain_error() -> Failure {
        Failure::operational(
            "keychain_unavailable",
            503,
            "Unlock the login Keychain and retry the same CLI operation.",
        )
    }

    fn profile_service(access: Access) -> Result<String, Failure> {
        match env::var("TORMIE_NATIVE_PROFILE") {
            Ok(name)
                if !name.is_empty()
                    && name.len() <= 32
                    && name
                        .bytes()
                        .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-') =>
            {
                Ok(format!("{}.{name}", access.service()))
            }
            Err(env::VarError::NotPresent) => Ok(access.service().into()),
            _ => Err(Failure::input(
                "TORMIE_NATIVE_PROFILE must contain 1–32 ASCII letters, digits or hyphens.",
            )),
        }
    }

    fn workspace_error() -> Failure {
        Failure::operational(
            "workspace_mismatch",
            409,
            "Check the signed Mac account and the expected workspace.",
        )
    }

    fn not_available() -> Failure {
        Failure::operational(
            "mac_account_unavailable",
            401,
            "Sign in to the intended verified Mac app, then retry auth connect.",
        )
    }

    fn bounded_json(path: &Path) -> Result<Value, Failure> {
        let file = File::open(path).map_err(|_| not_available())?;
        serde_json::from_reader(file.take(128 * 1024)).map_err(|_| not_available())
    }

    fn get_vault<T: serde::de::DeserializeOwned>(service: &str) -> Result<Option<T>, Failure> {
        match get_generic_password(service, "current") {
            Ok(value) if value.len() <= 128 * 1024 => serde_json::from_slice(&value)
                .map(Some)
                .map_err(|_| keychain_error()),
            Err(error) if error.code() == -25300 => Ok(None),
            _ => Err(keychain_error()),
        }
    }

    fn save(profile: &Profile, access: Access) -> Result<(), Failure> {
        let data = serde_json::to_vec(profile).map_err(|_| keychain_error())?;
        set_generic_password(&profile_service(access)?, "current", &data)
            .map_err(|_| keychain_error())
    }

    fn clear(access: Access) -> Result<(), Failure> {
        match delete_generic_password(&profile_service(access)?, "current") {
            Ok(()) => Ok(()),
            Err(error) if error.code() == -25300 => Ok(()),
            Err(_) => Err(keychain_error()),
        }
    }

    fn guard(access: Access) -> Result<File, Failure> {
        let home = env::home_dir().ok_or_else(keychain_error)?;
        let path = home.join("Library/Application Support/Tormie Native CLI");
        fs::DirBuilder::new()
            .recursive(true)
            .mode(0o700)
            .create(&path)
            .map_err(|_| keychain_error())?;
        let file = OpenOptions::new()
            .read(true)
            .write(true)
            .create(true)
            .truncate(false)
            .mode(0o600)
            .open(path.join(format!("{}.lock", profile_service(access)?)))
            .map_err(|_| keychain_error())?;
        file.try_lock().map_err(|_| {
            Failure::operational(
                "profile_busy",
                409,
                "Wait for the current Mac account operation.",
            )
        })?;
        Ok(file)
    }

    fn profile_credential(profile: Profile, access: Access) -> Result<SavedCredentials, Failure> {
        let valid = profile.format == 1
            && profile.state == "connected"
            && !profile.user.id.is_nil()
            && profile.scopes.len() == access.scopes().len()
            && access
                .scopes()
                .iter()
                .all(|scope| profile.scopes.iter().any(|item| item == scope));
        if !valid {
            return Err(Failure::operational(
                "profile_pending",
                409,
                access.disconnect_hint(),
            ));
        }
        let token = profile
            .token
            .filter(|value| valid_token(value, "tmk_"))
            .ok_or_else(keychain_error)?;
        let expires_at = profile.expires_at.ok_or_else(keychain_error)?;
        Ok(SavedCredentials {
            origin: profile.origin,
            user_id: profile.user.id,
            email: profile.user.email,
            token,
            expires_at,
            scopes: profile.scopes,
        })
    }

    pub(super) fn credentials(access: Access) -> Result<Option<SavedCredentials>, Failure> {
        get_vault(&profile_service(access)?)?
            .map(|profile| profile_credential(profile, access))
            .transpose()
    }

    pub(super) fn status(connection: Connection, access: Access) -> Result<Value, Failure> {
        reject_explicit_token(&connection)?;
        let Some(profile) = get_vault::<Profile>(&profile_service(access)?)? else {
            return Ok(
                json!({"status":"signed_out","state":"not_configured","connected":false,"stored":false}),
            );
        };
        validate_profile_selection(connection, &profile)?;
        let mut status = json!({"status":"signed_out","state":profile.state,"connected":false,"stored":true,
            "account":profile.user,"origin":profile.origin,"expires_at":profile.expires_at,"scopes":profile.scopes});
        if profile.state != "connected" {
            return Ok(status);
        }
        let credential = profile_credential(profile, access)?;
        if !live(&credential.expires_at) {
            status["state"] = json!("expired");
            return Ok(status);
        }
        let verifier = Connection {
            origin: Some(credential.origin),
            expected_user: Some(credential.user_id.to_string()),
            expected_email: Some(credential.email),
            token_stdin: false,
        };
        match verifier.connect_token(true, Some(credential.token)) {
            Ok(api) if matches_scopes(&api, access) => {
                status["status"] = json!("signed_in");
                status["state"] = json!("verified");
                status["connected"] = json!(true);
            }
            Ok(_) => {
                status["state"] = json!("unavailable");
                status["code"] = json!("profile_scopes_changed");
            }
            Err(error) => {
                status["state"] = json!(if error.http_status == 401 {
                    "revoked"
                } else {
                    "unavailable"
                });
                status["code"] = json!(error.code);
            }
        }
        Ok(status)
    }

    fn matches_scopes(api: &Api, access: Access) -> bool {
        let scopes = access.scopes();
        scopes.iter().all(|scope| api.has_scope(scope))
            && api.session()["token"]["scopes"]
                .as_array()
                .is_some_and(|actual| actual.len() == scopes.len())
    }

    pub(crate) fn connect(
        connection: Connection,
        app: Option<&Path>,
        access: Access,
    ) -> Result<Value, Failure> {
        let _guard = guard(access)?;
        let previous = get_vault::<Profile>(&profile_service(access)?)?;
        let general = if matches!(access, Access::Chat) {
            match crate::auth::saved_credentials()? {
                Some(credential) => Some(credential),
                None => credentials(Access::Read)?,
            }
        } else {
            None
        };
        let (api, user, path) = if matches!(access, Access::Chat) && connection.token_stdin {
            if app.is_some() {
                return Err(Failure::input(
                    "Choose the signed Mac app or a session on stdin.",
                ));
            }
            let (origin, user_id) = explicit_session_selection(&connection)?;
            if general
                .as_ref()
                .is_some_and(|value| value.origin != origin || value.user_id != user_id)
                || previous
                    .as_ref()
                    .is_some_and(|value| value.origin != origin || value.user.id != user_id)
            {
                return Err(workspace_error());
            }
            let (api, user) = interactive_session(connection)?;
            (api, user, None)
        } else {
            reject_explicit_token(&connection)?;
            let (api, user, path) = app_session(connection, app)?;
            (api, user, Some(path))
        };
        if general.is_some_and(|credential| {
            credential.origin != api.origin()
                || credential.user_id != user.id
                || canonical_email(&credential.email) != canonical_email(&user.email)
        }) {
            return Err(workspace_error());
        }
        if let Some(previous) = previous {
            if previous.origin != api.origin() || !same_account(&previous.user, &user) {
                return Err(workspace_error());
            }
            let credential = profile_credential(previous, access)?;
            let verifier = Connection {
                origin: Some(credential.origin.clone()),
                expected_user: Some(credential.user_id.to_string()),
                expected_email: Some(credential.email.clone()),
                token_stdin: false,
            };
            match verifier.connect_token(true, Some(credential.token)) {
                Ok(current) if matches_scopes(&current, access) => {
                    return Ok(receipt(
                        credential.origin.as_str(),
                        &user,
                        &credential.expires_at,
                        true,
                        access,
                    ));
                }
                Ok(_) => {
                    return Err(Failure::operational(
                        "profile_scopes_changed",
                        403,
                        access.disconnect_hint(),
                    ));
                }
                Err(error) if error.http_status == 401 => {}
                Err(error) => return Err(error),
            }
        }
        let mut profile = Profile {
            format: 1,
            state: "issuing".into(),
            origin: api.origin().into(),
            user,
            app_path: path,
            marker: format!(
                "{} {}",
                if matches!(access, Access::Chat) {
                    "Tormie CLI Chat"
                } else {
                    "Tormie CLI"
                },
                Uuid::new_v4()
            ),
            scopes: access
                .scopes()
                .iter()
                .map(|scope| (*scope).into())
                .collect(),
            token: None,
            token_id: None,
            expires_at: None,
        };
        save(&profile, access)?;
        let grant = match api.post(
            "/tokens",
            &json!({"name":profile.marker,"scopes":access.scopes(),"expires_in_days":30}),
            None,
        ) {
            Ok(grant) => grant,
            Err(error) => {
                if (400..500).contains(&error.http_status) && !error.retryable {
                    clear(access)?;
                }
                return Err(error);
            }
        };
        let token = grant["token"]
            .as_str()
            .filter(|token| valid_token(token, "tmk_"))
            .ok_or_else(keychain_error)?;
        let id = grant["id"]
            .as_str()
            .filter(|id| valid_token_id(id))
            .ok_or_else(keychain_error)?;
        let expiry = grant["expires_at"]
            .as_str()
            .filter(|expiry| live(expiry))
            .ok_or_else(keychain_error)?;
        let verifier = Connection {
            origin: Some(profile.origin.clone()),
            expected_user: Some(profile.user.id.to_string()),
            expected_email: Some(profile.user.email.clone()),
            token_stdin: false,
        };
        let current = verifier.connect_token(true, Some(token.into()))?;
        if !matches_scopes(&current, access) {
            let _ = revoke_session(&profile.origin, profile.user.id, token);
            return Err(Failure::operational(
                "profile_scopes_changed",
                403,
                access.disconnect_hint(),
            ));
        }
        profile.state = "connected".into();
        profile.token = Some(token.into());
        profile.token_id = Some(id.into());
        profile.expires_at = Some(expiry.into());
        save(&profile, access)?;
        Ok(receipt(
            &profile.origin,
            &profile.user,
            expiry,
            false,
            access,
        ))
    }

    pub(crate) fn disconnect(connection: Connection, access: Access) -> Result<Value, Failure> {
        let supplied_session = matches!(access, Access::Chat) && connection.token_stdin;
        if !supplied_session {
            reject_explicit_token(&connection)?;
        }
        let _guard = guard(access)?;
        let Some(mut profile) = get_vault::<Profile>(&profile_service(access)?)? else {
            return Ok(json!({"local_cleared":true,"revoked":true}));
        };
        let supplied_api = if supplied_session {
            let (origin, user_id) = explicit_session_selection(&connection)?;
            if origin != profile.origin || user_id != profile.user.id {
                return Err(workspace_error());
            }
            let (api, user) = interactive_session(connection)?;
            if api.origin() != profile.origin || !same_account(&user, &profile.user) {
                return Err(workspace_error());
            }
            Some(api)
        } else {
            validate_profile_selection(connection, &profile)?;
            None
        };
        if let Some(token) = profile
            .token
            .as_deref()
            .filter(|token| valid_token(token, "tmk_"))
            && revoke_session(&profile.origin, profile.user.id, token).is_ok()
        {
            clear(access)?;
            return Ok(json!({"local_cleared":true,"revoked":true}));
        }
        let proof = Connection {
            origin: Some(profile.origin.clone()),
            expected_user: Some(profile.user.id.to_string()),
            expected_email: Some(profile.user.email.clone()),
            token_stdin: false,
        };
        let owner_api = supplied_api.or_else(|| {
            app_session(proof, profile.app_path.as_deref())
                .ok()
                .map(|(api, _, _)| api)
        });
        if let Some(api) = owner_api
            && let Ok(inventory) = api.get("/tokens", &[])
            && let Some(tokens) = inventory["tokens"].as_array()
        {
            let matches = tokens
                .iter()
                .filter(|row| {
                    profile
                        .token_id
                        .as_deref()
                        .map_or_else(|| row["name"] == profile.marker, |id| row["id"] == id)
                })
                .collect::<Vec<_>>();
            if matches.is_empty() && profile.token_id.is_some() {
                clear(access)?;
                return Ok(json!({"local_cleared":true,"revoked":true}));
            }
            if let [row] = matches.as_slice()
                && let Some(id) = row["id"].as_str().filter(|id| valid_token_id(id))
            {
                profile.token_id = Some(id.into());
                if api.delete(&format!("/tokens/{id}"), None, None).is_ok() {
                    clear(access)?;
                    return Ok(json!({"local_cleared":true,"revoked":true}));
                }
            }
        }
        profile.token = None;
        profile.state = "revocation_pending".into();
        save(&profile, access)?;
        Ok(json!({"local_cleared":true,"revoked":false,"next_action":access.disconnect_hint()}))
    }

    fn validate_profile_selection(
        connection: Connection,
        profile: &Profile,
    ) -> Result<(), Failure> {
        if let Some(origin) = explicit_setting(connection.origin, "TORMIE_API_URL")?
            && api_origin(&origin)?.origin().ascii_serialization() != profile.origin
        {
            return Err(workspace_error());
        }
        if explicit_setting(connection.expected_user, "TORMIE_EXPECTED_USER_ID")?
            .is_some_and(|id| Uuid::parse_str(&id).ok() != Some(profile.user.id))
            || explicit_setting(connection.expected_email, "TORMIE_EXPECTED_EMAIL")?.is_some_and(
                |value| canonical_email(&value) != canonical_email(&profile.user.email),
            )
        {
            return Err(workspace_error());
        }
        Ok(())
    }

    fn reject_explicit_token(connection: &Connection) -> Result<(), Failure> {
        if connection.token_stdin || env::var_os("TORMIE_TOKEN").is_some() {
            return Err(Failure::input(
                "Omit explicit token input when linking or unlinking the Mac app account.",
            ));
        }
        Ok(())
    }

    fn receipt(origin: &str, user: &User, expires_at: &str, reused: bool, access: Access) -> Value {
        json!({"connected":true,"stored":true,"state":"connected","account":user,
            "origin":origin,"expires_at":expires_at,"scopes":access.scopes(),"reused":reused})
    }

    fn valid_token_id(id: &str) -> bool {
        id.len() == 24 && id.bytes().all(|c| c.is_ascii_hexdigit())
    }

    fn live(expiry: &str) -> bool {
        DateTime::parse_from_rfc3339(expiry)
            .is_ok_and(|time| time > DateTime::<Utc>::from(std::time::SystemTime::now()))
    }

    fn same_account(left: &User, right: &User) -> bool {
        left.id == right.id
            && !left.email.trim().is_empty()
            && canonical_email(&left.email) == canonical_email(&right.email)
    }

    fn interactive_session(connection: Connection) -> Result<(Api, User), Failure> {
        let api = connection.connect(false)?;
        if !api.session()["token"].is_null() {
            return Err(Failure::operational(
                "session_required",
                403,
                "Use an interactive account session to authorize a separate chat grant.",
            ));
        }
        let user = User::deserialize(&api.session()["user"]).map_err(|_| workspace_error())?;
        Ok((api, user))
    }

    fn explicit_session_selection(connection: &Connection) -> Result<(String, Uuid), Failure> {
        let origin =
            explicit_setting(connection.origin.clone(), "TORMIE_API_URL")?.ok_or_else(|| {
                Failure::input(
                    "Pin the service with --base-url before supplying an interactive session.",
                )
            })?;
        let user_id =
            explicit_setting(connection.expected_user.clone(), "TORMIE_EXPECTED_USER_ID")?
                .and_then(|value| Uuid::parse_str(&value).ok())
                .ok_or_else(|| {
                    Failure::input("Pin the intended workspace UUID with --expected-user-id.")
                })?;
        Ok((api_origin(&origin)?.origin().ascii_serialization(), user_id))
    }

    fn app_session(
        connection: Connection,
        app: Option<&Path>,
    ) -> Result<(Api, User, PathBuf), Failure> {
        let home = env::home_dir().ok_or_else(not_available)?;
        let path = select_app(app, &home)?;
        let runtime = bounded_json(&path.join("Contents/Resources/runtime.json"))?;
        let overrides = app_overrides();
        let setting = |key| {
            overrides
                .get(key)
                .and_then(Value::as_str)
                .or_else(|| runtime.get(key).and_then(Value::as_str))
                .map(str::to_owned)
        };
        let origin = explicit_setting(connection.origin, "TORMIE_API_URL")?
            .or_else(|| env::var("TORMIE_SERVICE_URL").ok())
            .or_else(|| setting("service"))
            .ok_or_else(not_available)?;
        let origin = api_origin(&origin)?.origin().ascii_serialization();
        let namespace = env::var("TORMIE_SESSION_NAMESPACE")
            .ok()
            .or_else(|| setting("sessionNamespace"));
        let suffix = match namespace {
            Some(value)
                if !value.is_empty()
                    && value.len() <= 80
                    && value
                        .bytes()
                        .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'-')) =>
            {
                format!(".profile.{:x}", Sha256::digest(value.as_bytes()))
            }
            Some(_) => return Err(not_available()),
            None => String::new(),
        };
        let data = env::var_os("TORMIE_PROTO_DATA")
            .map(PathBuf::from)
            .or_else(|| setting("data").map(PathBuf::from))
            .unwrap_or_else(|| home.join("Library/Application Support/Tormie Pi Prototype"));
        let state = bounded_json(&data.join("account-state.json"))?;
        if state["mode"] != "account" || state["requiresSignIn"] != false {
            return Err(not_available());
        }
        let vault = app_vault(&path, &format!("{APP_ID}.session.{origin}{suffix}"))?;
        let user: User = User::deserialize(&vault["user"]).map_err(|_| not_available())?;
        let token = vault["token"]
            .as_str()
            .filter(|token| valid_token(token, "tms_"))
            .ok_or_else(not_available)?;
        let email = canonical_email(&user.email);
        if email.is_empty()
            || vault["origin"] != origin
            || vault["expiresAt"].as_str().is_none_or(|value| !live(value))
            || [state["lastEmail"].as_str(), vault["verifiedEmail"].as_str()]
                .into_iter()
                .any(|value| value.is_none_or(|value| canonical_email(value) != email))
            || explicit_setting(connection.expected_email, "TORMIE_EXPECTED_EMAIL")?
                .is_some_and(|value| canonical_email(&value) != email)
            || explicit_setting(connection.expected_user, "TORMIE_EXPECTED_USER_ID")?
                .is_some_and(|id| Uuid::parse_str(&id).ok() != Some(user.id))
        {
            return Err(workspace_error());
        }
        let api = Connection {
            origin: Some(origin),
            expected_user: Some(user.id.to_string()),
            expected_email: Some(user.email.clone()),
            token_stdin: false,
        }
        .connect_token(false, Some(token.into()))?;
        Ok((api, user, path))
    }

    fn app_vault(app: &Path, service: &str) -> Result<Value, Failure> {
        // The verified application owns this Keychain item. Use the helper
        // that already has its ACL instead of importing the app session.
        let input = serde_json::to_vec(&json!({"action":"read","service":service}))
            .map_err(|_| not_available())?;
        let result = json_process(
            Command::new(app.join("Contents/Resources/TormieSessionVault")),
            &input,
        )
        .ok_or_else(not_available)?;
        if result["ok"] != true || !result["value"].is_object() {
            return Err(not_available());
        }
        Ok(result["value"].clone())
    }

    pub(crate) fn open_installer() -> Result<(), Failure> {
        let home = env::home_dir().ok_or_else(not_available)?;
        // Only the CLI already inside that bundle may explicitly select a local build.
        let exe = env::current_exe().ok().and_then(|p| p.canonicalize().ok());
        let bundled = exe
            .as_deref()
            .filter(|p| p.ends_with("Contents/MacOS/tormie"))
            .and_then(|p| p.ancestors().nth(3))
            .filter(|app| {
                *app == home.join("Applications/Tormie.app")
                    || *app == Path::new("/Applications/Tormie.app")
            });
        let app = select_app(bundled, &home)?;
        if !app.join("Contents/Resources/cli/version").is_file() {
            return Err(Failure::operational(
                "installer_unavailable",
                409,
                "Update the Mac application first, then use Help > Install Command Line Tool.",
            ));
        }
        let ok = Command::new("/usr/bin/open")
            .arg("-a")
            .arg(app)
            .arg("tormie://install-cli")
            .status()
            .is_ok_and(|s| s.success());
        if !ok {
            return Err(not_available());
        }
        Ok(())
    }

    fn select_app(explicit: Option<&Path>, home: &Path) -> Result<PathBuf, Failure> {
        let current = env::current_exe()
            .ok()
            .and_then(|path| path.canonicalize().ok());
        let bundled = current.as_ref().and_then(|path| {
            path.ancestors()
                .find(|item| item.extension().is_some_and(|ext| ext == "app"))
        });
        if let Some(candidate) = explicit.or(bundled) {
            let path = candidate.canonicalize().map_err(|_| not_available())?;
            let allow_local = explicit.is_some()
                && bundled.and_then(|app| app.canonicalize().ok()).as_ref() == Some(&path);
            return verify_app(&path, allow_local)
                .then_some(path)
                .ok_or_else(unverified);
        }
        let mut candidates = [
            PathBuf::from("/Applications/Tormie.app"),
            home.join("Applications/Tormie.app"),
        ]
        .into_iter()
        .filter_map(|candidate| candidate.canonicalize().ok())
        .collect::<Vec<_>>();
        candidates.sort();
        candidates.dedup();
        let found = !candidates.is_empty();
        candidates.retain(|path| verify_app(path, false));
        match candidates.as_slice() {
            [path] => Ok(path.clone()),
            [] if found => Err(unverified()),
            [] => Err(not_available()),
            _ => Err(Failure::operational(
                "mac_app_ambiguous",
                409,
                "Select the intended signed application with auth connect --app PATH.",
            )),
        }
    }

    fn verify_app(path: &Path, allow_local: bool) -> bool {
        let requirement = format!(
            "=identifier \"{APP_ID}\" and anchor apple generic and certificate leaf[subject.OU] = \"6RG2F8YY59\" and certificate leaf[field.1.2.840.113635.100.6.1.13] exists"
        );
        let verify = |requirement: &str| {
            Command::new("/usr/bin/codesign")
                .args(["--verify", "--deep", "--strict", "-R", requirement])
                .arg(path)
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status()
                .is_ok_and(|status| status.success())
        };
        verify(&requirement)
            || (allow_local
                && Command::new("/usr/bin/codesign")
                    .args(["--display", "--verbose=4"])
                    .arg(path)
                    .stdin(Stdio::null())
                    .output()
                    .is_ok_and(|result| {
                        result.status.success()
                            && String::from_utf8_lossy(&result.stderr)
                                .lines()
                                .any(|line| line == "Signature=adhoc")
                    })
                && verify(&format!("=identifier \"{APP_ID}\"")))
    }

    fn unverified() -> Failure {
        Failure::operational(
            "mac_app_unverified",
            403,
            "Use a signed release of the Tormie app.",
        )
    }

    fn app_overrides() -> Value {
        let Some(settings) = Command::new("/usr/bin/defaults")
            .args(["export", APP_ID, "-"])
            .stderr(Stdio::null())
            .output()
            .ok()
            .filter(|value| value.status.success() && value.stdout.len() <= 128 * 1024)
        else {
            return Value::Null;
        };
        let mut plutil = Command::new("/usr/bin/plutil");
        plutil.args(["-convert", "json", "-o", "-", "--", "-"]);
        json_process(plutil, &settings.stdout)
            .and_then(|mut value| value.as_object_mut()?.remove("LocalRuntimeOverrides.v1"))
            .unwrap_or_default()
    }

    fn json_process(mut command: Command, data: &[u8]) -> Option<Value> {
        let mut child = command
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .ok()?;
        let mut input = child.stdin.take()?;
        std::thread::scope(|scope| {
            let writer = scope.spawn(move || input.write_all(data));
            let output = child.wait_with_output().ok()?;
            writer.join().ok()?.ok()?;
            if !output.status.success() || output.stdout.len() > 128 * 1024 {
                return None;
            }
            serde_json::from_slice(&output.stdout).ok()
        })
    }
}
