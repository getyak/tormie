use std::env;
use std::io::Read;
use std::time::Duration;

use reqwest::blocking::{Client, Response};
use reqwest::{Method, Url};
use serde::Deserialize;
use serde_json::Value;
use uuid::Uuid;

use crate::error::Failure;

pub(crate) struct Api {
    client: Client,
    origin: Url,
    token: String,
    account: Uuid,
    scopes: Option<Vec<String>>,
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
        let origin = self
            .origin
            .or_else(|| env::var("TORMIE_API_URL").ok())
            .ok_or_else(|| Failure::input("Set TORMIE_API_URL or pass --base-url."))?;
        let origin = api_origin(&origin)?;
        let expected = self
            .expected_user
            .or_else(|| env::var("TORMIE_EXPECTED_USER_ID").ok())
            .ok_or_else(|| {
                Failure::input("Set TORMIE_EXPECTED_USER_ID to the approved workspace UUID.")
            })?;
        let account = Uuid::parse_str(&expected)
            .map_err(|_| Failure::input("The expected workspace must be a UUID."))?;
        let email = self
            .expected_email
            .or_else(|| env::var("TORMIE_EXPECTED_EMAIL").ok());
        let token = if self.token_stdin {
            let mut value = String::new();
            std::io::stdin()
                .take(1025)
                .read_to_string(&mut value)
                .map_err(|_| Failure::input("Could not read a UTF-8 token from stdin."))?;
            value.trim().to_owned()
        } else {
            env::var("TORMIE_TOKEN").unwrap_or_default()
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
        };
        let session: Session = serde_json::from_value(api.get("/auth/session", &[])?)
            .map_err(|_| invalid_response())?;
        let user = session.user.ok_or_else(|| {
            Failure::operational(
                "unauthenticated",
                401,
                "Check the scoped token, expiry, and service.",
            )
        })?;
        if user.id != account
            || email.is_some_and(|expected| !user.email.eq_ignore_ascii_case(expected.trim()))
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
            api.scopes = Some(grant.scopes);
        } else if session.token.is_some() {
            return Err(Failure::operational(
                "invalid_session",
                401,
                "Verify the configured session token.",
            ));
        }
        Ok(api)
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
                "Use an explicitly authorized token with the required scope.",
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
