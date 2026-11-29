use crate::api::Connection;
use crate::error::Failure;
use clap::Subcommand;
use serde_json::Value;
use std::path::PathBuf;

mod bundle;
mod export;
mod flomo;
mod harness;
mod local;
mod private_output;

#[derive(Subcommand)]
pub(crate) enum DataCommand {
    /// Preview or import notes from a Tormie export, a saved snapshot, or a flomo archive.
    #[command(args_conflicts_with_subcommands = true)]
    Import {
        #[command(subcommand)]
        command: Option<ImportCommand>,
        #[arg(long, value_name = "PATH")]
        input: Option<PathBuf>,
        #[arg(long, requires = "input")]
        apply: bool,
        #[arg(long, requires = "input", conflicts_with = "apply")]
        dry_run: bool,
        #[arg(long, requires = "input")]
        text_only: bool,
        #[arg(long, requires = "input")]
        local: bool,
    },
    /// Export record versions, conversations, messages and original media privately.
    Export {
        #[arg(long)]
        output: PathBuf,
        /// Fast export of active notes and their current originals.
        #[arg(long)]
        notes: bool,
        /// Export current note text and metadata without downloading files.
        #[arg(long)]
        text_only: bool,
        /// Use the managed local test workspace.
        #[arg(long)]
        local: bool,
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
                    Some(ImportCommand::Flomo {
                        input,
                        timezone,
                        apply,
                        batch_size,
                        ..
                    }),
                ..
            } => flomo::execute(&input, &timezone, apply, batch_size as usize, connection),
            Self::Import {
                input,
                apply,
                text_only,
                local,
                ..
            } => {
                let input = input.ok_or_else(|| {
                    Failure::input("Provide --input with a Tormie export or snapshot.")
                })?;
                bundle::execute(&input, apply, text_only, local, connection)
            }
            Self::Export {
                output,
                notes,
                text_only,
                local,
            } => {
                let api = if local {
                    local::connect(connection)?
                } else {
                    connected(connection)?
                };
                export::execute(&api, &output, notes || local || text_only, text_only)
            }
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
