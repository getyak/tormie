use std::collections::HashSet;
use std::{env, fs::File, io::Read, path::PathBuf, time::SystemTime};

use chrono::{DateTime, SecondsFormat, Utc};
use clap::Subcommand;
use serde_json::{Map, Value, json};
use uuid::Uuid;

use crate::api::{Api, Connection, explicit_setting, public_get};
use crate::{auth, error::Failure};

use super::{WriteKey, message_body, nonempty, with_workspace};

#[derive(Subcommand)]
pub(crate) enum AgentCommand {
    /// Return the machine-readable CLI guide without contacting the service.
    Guide {
        /// List command effects and scopes. Use schema COMMAND for full arguments.
        #[arg(long)]
        compact: bool,
    },
    /// Verify the workspace and report the current grant and service capabilities.
    Status,
    /// Read Agent Markdown context or submit an exact file proposal.
    Workspace {
        #[arg(long, default_value = "tormie", value_parser = workspace_agent)]
        agent: String,
        #[command(subcommand)]
        command: MarkdownWorkspaceCommand,
    },
    /// Save a message and explicitly request a run with the configured AI provider.
    Run {
        #[arg(long, value_parser = nonempty)]
        text: String,
        #[arg(long)]
        conversation_id: Option<Uuid>,
        #[command(flatten)]
        key: WriteKey,
    },
}

#[derive(Subcommand)]
pub(crate) enum MarkdownWorkspaceCommand {
    /// Get the current approved context before this turn.
    Context,
    /// Read one bounded file page or list authorized paths.
    Files {
        #[arg(long)]
        path: Option<String>,
        #[arg(long, conflicts_with = "path", value_parser = nonempty)]
        query: Option<String>,
        #[arg(long)]
        revision: Option<u64>,
        #[arg(long)]
        hash: Option<String>,
        #[arg(long)]
        offset: Option<u64>,
    },
    /// Submit a JSON proposal for the owner's review.
    Propose {
        #[arg(long)]
        file: PathBuf,
        #[command(flatten)]
        key: WriteKey,
    },
    /// List this recipient's proposal statuses.
    Proposals,
}

fn workspace_agent(value: &str) -> Result<String, String> {
    if value == "tormie" || Uuid::parse_str(value).is_ok_and(|id| id.to_string() == value) {
        return Ok(value.into());
    }
    Err("Choose tormie or the exact Agent UUID.".into())
}

impl MarkdownWorkspaceCommand {
    fn execute(self, api: &Api, agent: &str) -> Result<Value, Failure> {
        let prefix = format!("/agents/{agent}/workspace");
        match self {
            Self::Context => {
                api.check_scope("agent-workspace:read")?;
                api.get(&format!("{prefix}/context"), &[])
            }
            Self::Files {
                path,
                query: journal_query,
                revision,
                hash,
                offset,
            } => {
                api.check_scope("agent-workspace:read")?;
                let mut query = Vec::new();
                let revision = revision.map(|value| value.to_string());
                let offset = offset.map(|value| value.to_string());
                let fields = [
                    ("path", path),
                    ("query", journal_query),
                    ("revision", revision),
                    ("hash", hash),
                    ("offset", offset),
                ];
                for (name, value) in &fields {
                    if let Some(value) = value {
                        query.push((*name, value.as_str()));
                    }
                }
                api.get(&format!("{prefix}/files"), &query)
            }
            Self::Proposals => {
                api.check_scope("agent-workspace:propose")?;
                api.get(&format!("{prefix}/proposals"), &[])
            }
            Self::Propose { file, key } => {
                api.check_scope("agent-workspace:propose")?;
                let invalid = || {
                    Failure::operational(
                        "invalid_workspace_proposal",
                        400,
                        "Provide a JSON proposal file under 256 KiB.",
                    )
                };
                let mut bytes = Vec::new();
                File::open(file)
                    .map_err(|_| invalid())?
                    .take(256 * 1024 + 1)
                    .read_to_end(&mut bytes)
                    .map_err(|_| invalid())?;
                if bytes.len() > 256 * 1024 {
                    return Err(invalid());
                }
                let proposal: Value = serde_json::from_slice(&bytes).map_err(|_| invalid())?;
                if !proposal.is_object() {
                    return Err(invalid());
                }
                api.post(
                    &format!("{prefix}/proposals"),
                    &proposal,
                    Some(&key.into_key()),
                )
            }
        }
    }
}

#[derive(Subcommand)]
pub(crate) enum TokensCommand {
    /// List token identifiers, scopes, and expiry dates.
    List,
    /// Issue a scoped API token. Stdout contains the new secret.
    Create {
        #[arg(long, value_parser = nonempty)]
        name: String,
        #[arg(
            long,
            value_delimiter = ',',
            default_value = "records:read,messages:read"
        )]
        scopes: Vec<String>,
        #[arg(long, default_value_t = 30, value_parser = clap::value_parser!(u8).range(1..=90))]
        days: u8,
        #[command(flatten)]
        key: WriteKey,
    },
    /// Revoke the exact token ID returned by tokens list.
    Revoke {
        #[arg(long, value_parser = token_id)]
        id: String,
        #[command(flatten)]
        key: WriteKey,
    },
}

impl AgentCommand {
    pub(super) fn execute(self, connection: Connection) -> Result<Value, Failure> {
        match self {
            Self::Guide { compact } => Ok(crate::cli::discovery(compact)),
            Self::Status => with_workspace(connection, status),
            Self::Workspace { agent, command } => {
                with_workspace(connection, |api| command.execute(api, &agent))
            }
            Self::Run {
                text,
                conversation_id,
                key,
            } => with_workspace(connection, |api| {
                send_agent_message(
                    api,
                    text,
                    conversation_id,
                    &key.into_key(),
                    None,
                    None,
                    false,
                )
            }),
        }
    }
}

pub(crate) fn send_agent_message(
    api: &Api,
    text: String,
    conversation_id: Option<Uuid>,
    key: &str,
    tools: Option<(&str, bool)>,
    message_id: Option<Uuid>,
    message_only: bool,
) -> Result<Value, Failure> {
    api.check_scope("messages:write")?;
    api.check_scope("agent:run")?;
    api.check_scope("messages:read")?;
    let mut body = message_body(text, conversation_id);
    if let Some(id) = message_id {
        body["id"] = json!(id);
    }
    if message_only {
        api.post("/messages/message-only", &body, Some(key))
    } else {
        body["sources"] = json!([]);
        if let Some(zone) = std::env::var("TZ")
            .ok()
            .or_else(|| iana_time_zone::get_timezone().ok())
            .filter(|z| z.parse::<chrono_tz::Tz>().is_ok())
        {
            body["context_timezone"] = json!(zone);
        }
        if matches!(tools, Some(("1", true))) {
            body["dsh_interactive"] = json!(true);
        }
        api.post_agent_message(&body, key, tools.map(|(mode, _)| mode))
    }
}

impl TokensCommand {
    pub(super) fn execute(self, api: &Api) -> Result<Value, Failure> {
        if api.session()["token"]["kind"] == "api" {
            return Err(Failure::operational(
                "session_required",
                403,
                "Use an interactive account session for token administration.",
            ));
        }
        match self {
            Self::List => api.get("/tokens", &[]),
            Self::Create {
                name,
                scopes,
                days,
                key,
            } => api
                .post(
                    "/tokens",
                    &json!({"name":name,"scopes":scopes,"expires_in_days":days}),
                    Some(&key.into_key()),
                )
                .map_err(|mut error| {
                    if error.retryable {
                        // The issuance route does not replay tokens from an idempotency key.
                        error.retryable = false;
                        error.next_action = "Check tokens list for a newly issued token and revoke any token whose secret was not received before creating another.".into();
                    }
                    error
                }),
            Self::Revoke { id, key } => api.delete(&format!("/tokens/{id}"), None, Some(&key.into_key())),
        }
    }
}

pub(super) fn config(connection: Connection) -> Result<Value, Failure> {
    let origin = explicit_setting(connection.origin, "TORMIE_API_URL")?;
    let saved =
        if origin.is_none() && !connection.token_stdin && env::var_os("TORMIE_TOKEN").is_none() {
            match auth::saved_credentials()? {
                Some(profile) => Some(profile.origin),
                None => crate::mac_account::credentials()?.map(|profile| profile.origin),
            }
        } else {
            None
        };
    public_get(
        origin
            .or(saved)
            .as_deref()
            .unwrap_or("http://127.0.0.1:4173"),
        "/config",
    )
}

fn status(api: &Api) -> Result<Value, Failure> {
    let config = api.get("/config", &[])?;
    let mut status = workspace_status(api.session(), &config);
    status["origin"] = json!(api.origin());
    Ok(status)
}

fn workspace_status(session: &Value, config: &Value) -> Value {
    let is_api = session["token"]["kind"] == "api";
    let mut seen = HashSet::new();
    let scopes: Vec<_> = session["token"]["scopes"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .filter(|scope| is_status_scope(scope) && seen.insert(*scope))
        .take(32)
        .collect();
    let mut authentication = json!({"kind": if is_api { "api" } else { "session" }});
    let token_expiry = &session["token"]["expires_at"];
    if !token_expiry.is_null() {
        authentication["expires_at"] = token_expiry.clone();
    } else if let Some(expiry) = session["session"].get("expires_at") {
        authentication["expires_at"] = expiry.clone();
    }
    let mut entries = config["capabilities"]
        .as_object()
        .into_iter()
        .flatten()
        .filter(|(name, value)| {
            (1..=48).contains(&name.len()) && is_name(name) && value.is_boolean()
        });
    let capabilities: Map<_, _> = entries
        .by_ref()
        .take(128)
        .map(|(name, value)| (name.clone(), value.clone()))
        .collect();
    let now = DateTime::<Utc>::from(SystemTime::now());
    json!({
        "authenticated": true,
        "account": {"id": session["user"]["id"], "email": session["user"]["email"]},
        "authentication": authentication,
        "product": if config["product"] == "Tormie" { "Tormie" } else { "unknown" },
        "api_version": if config["api_version"] == "1" { "1" } else { "unknown" },
        "effective_scopes": is_api.then_some(scopes),
        "scope_policy": if is_api { "token_grant" } else { "interactive_session" },
        "capabilities": capabilities,
        "capabilities_truncated": entries.next().is_some(),
        "observed_at": now.to_rfc3339_opts(SecondsFormat::Millis, true),
        "interface_priority": ["api_mcp_cli", "accessibility_dom", "vision"],
        "execution": {"route":"api","requires_foreground":false,
        "builtin_dsh":config["capabilities"]["deepseek_harness"]==true,
        "terminal_read_dsh":config["capabilities"]["terminal_dsh"]==true,
        "interactive_questions":!is_api && config["capabilities"]["dsh_interactions"]==true},
        "writes": {"require_idempotency_key":true,"retry":"same_input_and_key","verify":"read_saved_id_and_version","ai_requires_explicit_request":true},
    })
}

fn is_status_scope(scope: &str) -> bool {
    if matches!(scope, "agent-workspace:read" | "agent-workspace:propose") {
        return true;
    }
    scope.split_once(':').is_some_and(|(name, effect)| {
        !name.is_empty() && is_name(name) && matches!(effect, "read" | "write" | "run")
    })
}

fn is_name(name: &str) -> bool {
    name.bytes().all(|b| b.is_ascii_lowercase() || b == b'_')
}

fn token_id(value: &str) -> Result<String, String> {
    if value.len() != 24 || !value.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Err("Use the 24-character token ID returned by tokens list.".into());
    }
    Ok(value.to_ascii_lowercase())
}
