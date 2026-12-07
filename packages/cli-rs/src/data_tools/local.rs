use crate::{
    api::{Api, Connection, TEST_WORKSPACE_HOST, transport},
    error::Failure,
};
use ring::hmac;
use serde_json::Value;
use std::{
    fs,
    path::Path,
    process::{Command, Stdio},
};
use uuid::Uuid;

pub(super) fn connect(connection: Connection) -> Result<Api, Failure> {
    let unavailable = || {
        Failure::operational(
            "local_workspace_unavailable",
            409,
            "Open the managed local Tormie preview and retry with --local.",
        )
    };
    if connection.origin.is_some() || connection.token_stdin {
        return Err(Failure::input(
            "Use --local without --base-url or --token-stdin.",
        ));
    }
    if !cfg!(target_os = "macos") {
        return Err(unavailable());
    }
    let email = std::env::var("TORMIE_LOCAL_TEST_EMAIL")
        .ok()
        .filter(|value| !value.is_empty())
        .ok_or_else(|| {
            Failure::input("Set TORMIE_LOCAL_TEST_EMAIL in the private operator environment.")
        })?;
    let home = std::env::var_os("HOME").ok_or_else(unavailable)?;
    let guard = Path::new(&home).join(".local/bin/dev-private-store");
    let checked = Command::new("/usr/bin/python3")
        .arg(guard)
        .arg("check")
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .map_err(|_| unavailable())?;
    if !checked.success() {
        return Err(unavailable());
    }
    let root = Path::new("/Volumes/AgentColdStore/Backups/Tormie/local-test-workspace");
    let authority: Value =
        serde_json::from_slice(&fs::read(root.join("account.json")).map_err(|_| unavailable())?)
            .map_err(|_| unavailable())?;
    let user = authority["user"]
        .as_str()
        .filter(|id| Uuid::parse_str(id).is_ok())
        .ok_or_else(unavailable)?;
    if authority["email"] != email.as_str()
        || authority["origin"] != "https://api.tormie.com"
        || connection
            .expected_user
            .as_deref()
            .is_some_and(|id| id != user)
        || connection
            .expected_email
            .as_deref()
            .is_some_and(|value| !value.eq_ignore_ascii_case(&email))
    {
        return Err(Failure::input(
            "The local workspace must match the configured test account.",
        ));
    }
    let bytes = fs::read(root.join("workspaces/default/bridge.key")).map_err(|_| unavailable())?;
    if bytes.len() != 32 {
        return Err(unavailable());
    }
    let key = hmac::Key::new(hmac::HMAC_SHA256, &bytes);
    let sign = |purpose: &str, nonce: &str| {
        hmac::sign(&key, format!("{purpose}:{nonce}").as_bytes())
            .as_ref()
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect::<String>()
    };
    let origin = format!("http://{TEST_WORKSPACE_HOST}:4174");
    let url = |suffix: &str| format!("{origin}/__local-test/{suffix}");
    let client = transport()?;
    let nonce = Uuid::new_v4().to_string();
    let status: Value = client
        .get(url("status"))
        .header("X-Tormie-Local-Nonce", &nonce)
        .send()
        .and_then(|reply| reply.error_for_status()?.json())
        .map_err(|_| unavailable())?;
    if status["workspace"] != "default" || status["proof"] != sign("status", &nonce) {
        return Err(unavailable());
    }
    let challenge: Value = client
        .get(url("challenge"))
        .send()
        .and_then(|reply| reply.error_for_status()?.json())
        .map_err(|_| unavailable())?;
    let nonce = challenge["nonce"]
        .as_str()
        .filter(|value| Uuid::parse_str(value).is_ok())
        .ok_or_else(unavailable)?;
    let credential: Value = client
        .post(url("cli"))
        .header("X-Tormie-Local-Proof", sign("cli", nonce))
        .send()
        .and_then(|reply| reply.error_for_status()?.json())
        .map_err(|_| unavailable())?;
    let token = credential["token"]
        .as_str()
        .ok_or_else(unavailable)?
        .to_owned();
    Connection {
        origin: Some(origin),
        expected_user: Some(user.into()),
        expected_email: Some(email),
        token_stdin: false,
    }
    .connect_token(true, Some(token))
}
