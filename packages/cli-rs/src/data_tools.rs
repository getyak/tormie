use crate::api::Connection;
use crate::error::Failure;
use clap::Subcommand;
use serde_json::Value;
use std::path::PathBuf;

mod export;
mod flomo;
mod harness;
mod private_output;

#[derive(Subcommand)]
pub(crate) enum DataCommand {
    /// Validate or import an original flomo archive.
    Import {
        #[command(subcommand)]
        command: ImportCommand,
    },
    /// Export record versions, conversations, messages and original media privately.
    Export {
        #[arg(long)]
        output: PathBuf,
    },
    /// Verify the workspace and optionally write synthetic test data.
    Harness {
        #[arg(long)]
        write: bool,
        #[arg(long, requires = "write")]
        agent: bool,
    },
}

#[derive(Subcommand)]
pub(crate) enum ImportCommand {
    /// Read a flomo ZIP without requesting models or transcription.
    Flomo {
        #[arg(long)]
        input: PathBuf,
        #[arg(long, default_value = "Asia/Shanghai")]
        timezone: String,
        #[arg(long, conflicts_with = "dry_run")]
        apply: bool,
        #[arg(long)]
        dry_run: bool,
        #[arg(long, default_value_t = 100, value_parser = clap::value_parser!(u32).range(1..=100))]
        batch_size: u32,
    },
}

impl DataCommand {
    pub fn execute(self, connection: Connection) -> Result<Value, Failure> {
        match self {
            Self::Import {
                command:
                    ImportCommand::Flomo {
                        input,
                        timezone,
                        apply,
                        batch_size,
                        ..
                    },
            } => flomo::execute(&input, &timezone, apply, batch_size as usize, connection),
            Self::Export { output } => export::execute(&connected(connection)?, &output),
            Self::Harness { write, agent } => {
                harness::execute(&connected(connection)?, write, agent)
            }
        }
    }
}

fn connected(connection: Connection) -> Result<crate::api::Api, Failure> {
    let api = connection.connect(false)?;
    api.emit_notice();
    Ok(api)
}

fn checked_array<'a>(value: &'a Value, field: &str) -> Result<&'a [Value], Failure> {
    value[field]
        .as_array()
        .map(Vec::as_slice)
        .ok_or_else(invalid_response)
}

fn identifier(value: &Value) -> Result<&str, Failure> {
    value
        .as_str()
        .filter(|id| {
            !id.is_empty()
                && id.len() <= 100
                && id
                    .bytes()
                    .all(|ch| ch.is_ascii_alphanumeric() || ch == b'-')
        })
        .ok_or_else(invalid_response)
}

fn invalid_response() -> Failure {
    Failure::operational(
        "invalid_response",
        502,
        "Check that the service supports the requested workspace operation.",
    )
}
