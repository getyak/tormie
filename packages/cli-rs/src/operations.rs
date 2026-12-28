mod connections;
mod conversations;
mod workspace;

use clap::{Args, Subcommand};
use serde_json::{Value, json};
use uuid::Uuid;

use crate::api::{Api, Connection};
use crate::{batch, error::Failure};

use self::connections::{ConnectionsCommand, ToolsCommand};
use self::conversations::{ConversationsCommand, MessagesCommand};
pub(crate) use self::conversations::{create_conversation, message_page};
pub(crate) use self::workspace::send_agent_message;
use self::workspace::{AgentCommand, TokensCommand};

#[derive(Subcommand)]
pub(crate) enum OperationsCommand {
    /// Discover the CLI, verify the workspace, or explicitly request a model run.
    Agent {
        #[command(subcommand)]
        command: AgentCommand,
    },
    /// Read public service configuration and capabilities.
    Config,
    /// Read paginated workspace changes.
    Sync(SyncArgs),
    /// Browse, search, read, or create conversations.
    Conversations {
        #[command(subcommand)]
        command: ConversationsCommand,
    },
    /// List or save messages in the workspace.
    Messages {
        #[command(subcommand)]
        command: MessagesCommand,
    },
    /// Inspect a saved AI run.
    Runs {
        #[command(subcommand)]
        command: RunsCommand,
    },
    /// Discover connections and submit or inspect setup proposals.
    Connections {
        #[command(subcommand)]
        command: ConnectionsCommand,
    },
    /// Propose a selected external tool call for review.
    Tools {
        #[command(subcommand)]
        command: ToolsCommand,
    },
    /// Manage workspace API tokens with an interactive account session.
    Tokens {
        #[command(subcommand)]
        command: TokensCommand,
    },
}

#[derive(Args)]
pub(crate) struct SyncArgs {
    #[arg(long, default_value = "0")]
    cursor: String,
    #[arg(long, default_value_t = 100, value_parser = clap::value_parser!(u8).range(1..=100))]
    limit: u8,
}

#[derive(Subcommand)]
pub(crate) enum RunsCommand {
    /// Read an authorized run by its saved ID.
    Read {
        #[arg(long)]
        id: Uuid,
    },
}

impl OperationsCommand {
    pub fn execute(self, connection: Connection) -> Result<Value, Failure> {
        match self {
            Self::Config => workspace::config(connection),
            Self::Agent { command } => command.execute(connection),
            Self::Sync(args) => with_workspace(connection, |api| args.execute(api)),
            Self::Conversations { command } => {
                with_workspace(connection, |api| command.execute(api))
            }
            Self::Messages { command } => with_workspace(connection, |api| command.execute(api)),
            Self::Runs { command } => {
                // Resume a one-shot question with the same pinned chat grant.
                // Explicit credentials still take precedence over a saved grant.
                let api = connection.connect_for_chat()?;
                let run = command.execute(&api)?;
                api.emit_notice();
                Ok(run)
            }
            Self::Connections { command } => with_workspace(connection, |api| command.execute(api)),
            Self::Tools { command } => with_workspace(connection, |api| command.execute(api)),
            Self::Tokens { command } => with_workspace(connection, |api| command.execute(api)),
        }
    }
}

impl SyncArgs {
    fn execute(self, api: &Api) -> Result<Value, Failure> {
        api.check_scope("records:read")?;
        api.check_scope("messages:read")?;
        api.get(
            "/sync",
            &[("cursor", &self.cursor), ("limit", &self.limit.to_string())],
        )
    }
}

impl RunsCommand {
    fn execute(self, api: &Api) -> Result<Value, Failure> {
        let Self::Read { id } = self;
        read_run(api, id)
    }
}

pub(crate) fn read_run(api: &Api, id: Uuid) -> Result<Value, Failure> {
    api.check_scope("agent:run")?;
    api.check_scope("messages:read")?;
    api.get(&format!("/runs/{id}"), &[])
}

fn with_workspace(
    connection: Connection,
    action: impl FnOnce(&Api) -> Result<Value, Failure>,
) -> Result<Value, Failure> {
    let api = connection.connect(false)?;
    let result = action(&api)?;
    api.emit_notice();
    Ok(result)
}

#[derive(Args)]
pub(crate) struct WriteKey {
    #[arg(long, value_parser = parse_key)]
    idempotency_key: Option<String>,
}

impl WriteKey {
    fn into_key(self) -> String {
        self.idempotency_key
            .unwrap_or_else(|| Uuid::new_v4().to_string())
    }
}

fn parse_key(value: &str) -> Result<String, String> {
    batch::key(value).map_err(|error| error.message)?;
    Ok(value.into())
}

fn nonempty(value: &str) -> Result<String, String> {
    if value.trim().is_empty() {
        return Err("Provide a nonempty value.".into());
    }
    Ok(value.into())
}

fn message_body(text: String, conversation_id: Option<Uuid>) -> Value {
    let mut body = json!({"text": text});
    if let Some(id) = conversation_id {
        body["conversation_id"] = json!(id);
    }
    body
}
