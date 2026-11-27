use std::env;
use std::io::{Read, Write};
use std::time::{Duration, SystemTime};

use chrono::{DateTime, Utc};
use reqwest::blocking::{Client, Response};
use reqwest::{Method, Url};
use serde::Deserialize;
use serde_json::{Value, json};
use uuid::Uuid;

use crate::{
    auth::{self, canonical_email},
    error::Failure,
};

pub(crate) struct Api {
    client: Client,
    origin: Url,
    token: String,
    account: Uuid,
    scopes: Option<Vec<String>>,
    saved_profile: bool,
    notice: Option<Value>,
}

#[derive(Deserialize)]
struct Account {
    id: Uuid,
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

impl Connection {
    pub fn connect(self, require_scoped_token: bool) -> Result<Api, Failure> {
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
        let saved = if explicit_token.is_none() {
            auth::saved_credentials()?
        } else {
            None
        };
        let token = explicit_token
            .or_else(|| saved.as_ref().map(|profile| profile.token.clone()))
            .ok_or_else(|| {
                Failure::operational("login_required", 401, login_action(require_scoped_token))
            })?;
        let origin = explicit_setting(self.origin, "TORMIE_API_URL")?
            .or_else(|| saved.as_ref().map(|profile| profile.origin.clone()))
            .ok_or_else(|| Failure::input("Set TORMIE_API_URL or pass --base-url."))?;
        let origin = api_origin(&origin)?;
        let expected = explicit_setting(self.expected_user, "TORMIE_EXPECTED_USER_ID")?
            .or_else(|| saved.as_ref().map(|profile| profile.user_id.to_string()))
            .ok_or_else(|| {
                Failure::input("Set TORMIE_EXPECTED_USER_ID to the approved workspace UUID.")
            })?;
        let account = Uuid::parse_str(&expected)
            .map_err(|_| Failure::input("The expected workspace must be a UUID."))?;
        let email = explicit_setting(self.expected_email, "TORMIE_EXPECTED_EMAIL")?
            .map(|email| canonical_email(&email));
        let expiry = if let Some(profile) = &saved {
            if api_origin(&profile.origin)? != origin
                || profile.user_id != account
                || email
                    .as_ref()
                    .is_some_and(|expected| canonical_email(&profile.email) != *expected)
            {
                return Err(Failure::operational(
                    "profile_context_mismatch",
                    409,
                    "Run tormie-native auth status and use the saved origin and workspace, or supply an explicit scoped credential.",
                ));
            }
            let expiry = DateTime::parse_from_rfc3339(&profile.expires_at).map_err(|_| {
                Failure::operational(
                    "profile_invalid",
                    409,
                    "Run tormie-native auth logout, then sign in again.",
                )
            })?;
            if expiry <= DateTime::<Utc>::from(SystemTime::now()) {
                return Err(Failure::operational(
                    "credential_expired",
                    401,
                    login_action(require_scoped_token),
                ));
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
        let client = Client::builder()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_secs(60))
            .build()
            .map_err(|_| Failure::operational("transport_unavailable", 0, "Retry the command."))?;
        let mut api = Api {
            client,
            origin,
            token,
            account,
            scopes: None,
            saved_profile: saved.is_some(),
            notice: None,
        };
        let response = api.get("/auth/session", &[]).map_err(|error| {
            if api.saved_profile && error.http_status == 401 {
                Failure::operational(
                    "credential_revoked",
                    401,
                    login_action(require_scoped_token),
                )
            } else {
                error
            }
        })?;
        let session: Session = serde_json::from_value(response).map_err(|_| invalid_response())?;
        let user = session.user.ok_or_else(|| {
            if api.saved_profile {
                Failure::operational(
                    "credential_revoked",
                    401,
                    login_action(require_scoped_token),
                )
            } else {
                Failure::operational(
                    "unauthenticated",
                    401,
                    "Check the scoped token, expiry, and service.",
                )
            }
        })?;
        if user.id != account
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
                    "Run tormie-native auth status and review the terminal grant.",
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
                        "Renew by running tormie-native auth logout, then tormie-native auth login --access write."
                    } else {
                        "Renew by running tormie-native auth logout, then tormie-native auth login."
                    }
                }}));
            }
        }
        Ok(api)
    }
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
        "Run tormie-native auth login --access write. Automated hosts can supply a scoped credential."
    } else {
        "Run tormie-native auth login. Automated hosts can supply a scoped credential."
    }
}

fn valid_token(token: &str, prefix: &str) -> bool {
    token.strip_prefix(prefix).is_some_and(|body| {
        body.len() == 43
            && body
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'-')
    })
}

fn api_origin(input: &str) -> Result<Url, Failure> {
    let invalid = || {
        Failure::input(
            "Use an HTTPS service origin, or HTTP on loopback. An optional /api/v1 suffix is accepted.",
        )
    };
    let mut url = Url::parse(input).map_err(|_| invalid())?;
    if url.host().is_none()
        || !(url.scheme() == "https"
            || url.scheme() == "http"
                && matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]")))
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
    pub fn emit_notice(&self) {
        if let Some(notice) = &self.notice {
            let _ = writeln!(std::io::stderr().lock(), "{notice}");
        }
    }

    pub fn check_scope(&self, scope: &str) -> Result<(), Failure> {
        if self
            .scopes
            .as_ref()
            .is_none_or(|scopes| scopes.iter().any(|value| value == scope))
        {
            Ok(())
        } else {
            Err(Failure::operational(
                "scope_denied",
                403,
                if self.saved_profile && scope == "records:write" {
                    "The saved profile is read-only. Run tormie-native auth logout, then tormie-native auth login --access write to review and approve a write grant."
                } else {
                    "Use an explicitly authorized token with the required scope."
                },
            ))
        }
    }

    pub fn get(&self, path: &str, query: &[(&str, &str)]) -> Result<Value, Failure> {
        self.request(Method::GET, path, query, None)
    }

    pub fn create(&self, note: &Value, key: &str) -> Result<Value, Failure> {
        self.request(Method::POST, "/records", &[], Some((note, key)))
    }

    fn request(
        &self,
        method: Method,
        path: &str,
        query: &[(&str, &str)],
        write: Option<(&Value, &str)>,
    ) -> Result<Value, Failure> {
        let mut url = self.origin.clone();
        url.set_path(&format!("/api/v1{path}"));
        let mut request = self
            .client
            .request(method, url)
            .bearer_auth(&self.token)
            .header("X-Tormie-User-ID", self.account.to_string())
            .query(query);
        if let Some((data, key)) = write {
            request = request.header("Idempotency-Key", key).json(data);
        }
        let response = request.send().map_err(|_| {
            Failure::operational(
                "connection_failed",
                0,
                "Check connectivity. For an unconfirmed write, retry with the same input and idempotency key.",
            )
        })?;
        decode(response)
    }
}

fn decode(response: Response) -> Result<Value, Failure> {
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
                "Retry an unconfirmed write with the same input and idempotency key."
            }
            _ => "Check the command schema and service requirements before retrying.",
        };
        return Err(Failure::operational(code, status.as_u16(), action));
    }
    response.json().map_err(|_| invalid_response())
}

#[cfg(test)]
mod tests {
    use super::*;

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
