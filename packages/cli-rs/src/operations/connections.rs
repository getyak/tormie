use clap::Subcommand;
use serde_json::{Value, json};
use uuid::Uuid;

use crate::{api::Api, error::Failure};

use super::{nonempty, parse_key};

#[derive(Subcommand)]
pub(crate) enum ConnectionsCommand {
    /// Discover supported connection presets and authentication types.
    Catalog,
    /// List connection and tool metadata for an Agent.
    List {
        #[arg(long, default_value = "tormie", value_parser = nonempty)]
        agent_id: String,
        #[arg(long, visible_alias = "query")]
        q: Option<String>,
        #[arg(long)]
        connection_id: Option<Uuid>,
        #[arg(long, value_parser = clap::value_parser!(u16).range(0..=10_000))]
        offset: Option<u16>,
        #[arg(long, value_parser = clap::value_parser!(u8).range(1..=20))]
        limit: Option<u8>,
    },
    /// Save a setup proposal for review in a signed-in browser.
    Propose {
        #[arg(long, value_parser = nonempty)]
        agent_id: Option<String>,
        #[arg(long, conflicts_with_all = ["url", "auth_type"], value_parser = nonempty)]
        preset_id: Option<String>,
        #[arg(long, required_unless_present = "preset_id", value_parser = nonempty)]
        name: Option<String>,
        #[arg(long, required_unless_present = "preset_id")]
        url: Option<String>,
        #[arg(long, required_unless_present = "preset_id", value_parser = ["none", "bearer", "oauth"])]
        auth_type: Option<String>,
        #[arg(long, value_parser = parse_key)]
        idempotency_key: String,
    },
    /// Inspect a saved connection or tool proposal and its authorized result.
    Status {
        #[arg(long)]
        id: Uuid,
    },
}

#[derive(Subcommand)]
pub(crate) enum ToolsCommand {
    /// Propose exact arguments for an already selected tool. Review happens in Tormie Web.
    Propose {
        #[arg(long, default_value = "tormie", value_parser = nonempty)]
        agent_id: String,
        #[arg(long)]
        connection_id: Uuid,
        #[arg(long, value_parser = nonempty)]
        name: String,
        #[arg(long, value_parser = tool_arguments)]
        arguments: Value,
        #[arg(long, value_parser = parse_key)]
        idempotency_key: String,
    },
}

impl ConnectionsCommand {
    pub(super) fn execute(self, api: &Api) -> Result<Value, Failure> {
        match self {
            Self::Catalog => {
                api.check_scope("connections:read")?;
                api.get("/connection-tools/catalog", &[])
            }
            Self::List {
                agent_id,
                q,
                connection_id,
                offset,
                limit,
            } => {
                api.check_scope("connections:read")?;
                let fields = [
                    ("agent_id", Some(agent_id)),
                    ("query", q),
                    ("connection_id", connection_id.map(|id| id.to_string())),
                    ("offset", offset.map(|offset| offset.to_string())),
                    ("limit", limit.map(|limit| limit.to_string())),
                ];
                let query: Vec<_> = fields
                    .iter()
                    .filter_map(|(name, value)| value.as_deref().map(|value| (*name, value)))
                    .collect();
                api.get("/connection-tools", &query)
            }
            Self::Propose {
                agent_id,
                preset_id,
                name,
                url,
                auth_type,
                idempotency_key,
            } => {
                api.check_scope("connections:write")?;
                let body = Value::Object(
                    [
                        ("agent_id", agent_id),
                        ("preset_id", preset_id),
                        ("name", name),
                        ("url", url),
                        ("auth_type", auth_type),
                    ]
                    .into_iter()
                    .filter_map(|(name, value)| value.map(|value| (name.into(), json!(value))))
                    .collect(),
                );
                api.post("/connection-requests", &body, Some(&idempotency_key))
            }
            Self::Status { id } => {
                api.check_scope("connections:read")?;
                api.get(&format!("/connection-requests/{id}"), &[])
            }
        }
    }
}

impl ToolsCommand {
    pub(super) fn execute(self, api: &Api) -> Result<Value, Failure> {
        let Self::Propose {
            agent_id,
            connection_id,
            name,
            arguments,
            idempotency_key,
        } = self;
        api.check_scope("tools:run")?;
        api.check_scope("connections:read")?;
        api.post(
            "/connection-tool-requests",
            &json!({"agent_id": agent_id, "connection_id": connection_id, "name": name, "arguments": arguments}),
            Some(&idempotency_key),
        )
    }
}

fn tool_arguments(value: &str) -> Result<Value, String> {
    let value: Value =
        serde_json::from_str(value).map_err(|_| "Provide a JSON tool argument object.")?;
    if !value.is_object() || value.to_string().len() > 16_000 {
        return Err("Provide a JSON tool argument object of at most 16,000 bytes.".into());
    }
    Ok(value)
}
