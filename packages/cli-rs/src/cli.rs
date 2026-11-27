use std::env;
use std::ffi::OsString;
use std::fs::File;
use std::io::{self, BufReader, Write};
use std::path::PathBuf;
use std::process::{Command, ExitCode};

use clap::{Args, CommandFactory, Parser, Subcommand, error::ErrorKind};
use serde_json::{Value, json};
use uuid::Uuid;

use crate::api::{Api, Connection, explicit_setting};
use crate::error::Failure;
use crate::note_input::{self, NoteInput};
use crate::note_read::{ListArgs, ReadArgs, SearchArgs};
use crate::{auth, batch};

#[derive(Parser)]
#[command(
    version,
    about = "Tormie native CLI for notes and automation",
    disable_help_subcommand = true
)]
struct Cli {
    #[arg(long, global = true)]
    base_url: Option<String>,
    #[arg(long, global = true)]
    expected_user_id: Option<String>,
    #[arg(long, global = true)]
    expected_email: Option<String>,
    #[arg(long, global = true)]
    token_stdin: bool,
    #[arg(
        long,
        global = true,
        help = "Use JSON for command discovery. Data commands already output JSON."
    )]
    json: bool,
    #[command(subcommand)]
    command: Option<RootCommand>,
}

#[derive(Subcommand)]
enum RootCommand {
    /// Sign in to Tormie, inspect the terminal grant, or revoke it.
    Auth {
        #[command(subcommand)]
        command: NativeAuthCommand,
    },
    /// Capture, import and read ordinary notes.
    Notes {
        #[command(subcommand)]
        command: NoteCommand,
    },
    /// Report the local installation and compatible command without network access.
    Doctor,
    /// Show available command families.
    Help { command: Vec<String> },
    /// Print an input schema for a native write command.
    Schema { command: Vec<String> },
}

#[derive(Subcommand)]
enum NativeAuthCommand {
    /// Approve this terminal in Tormie Web and save its scoped grant.
    Login {
        #[arg(long, default_value = "read", value_parser = ["read", "write"])]
        access: String,
        #[arg(long)]
        web_url: Option<String>,
        #[arg(long)]
        no_open: bool,
    },
    /// Report the saved native grant and expiration without exposing credentials.
    Status,
    /// Cancel a pending sign-in or revoke this terminal's saved grant.
    Logout,
}

#[derive(Subcommand)]
enum NoteCommand {
    /// Save one exact original, optionally with capture time, place, tags and assets.
    Create(CreateArgs),
    /// Preview or apply a JSON Lines file with stable per-line write receipts.
    Import(ImportArgs),
    /// List or filter ordinary notes.
    List(ListArgs),
    /// Match ordinary note text or tags.
    Search(SearchArgs),
    /// Read a note and its revisions.
    Read(ReadArgs),
}

#[derive(Args)]
struct CreateArgs {
    #[arg(long)]
    text: Option<String>,
    #[arg(long, value_delimiter = ',')]
    tags: Option<Vec<String>>,
    #[arg(long)]
    captured_at: Option<String>,
    #[arg(long)]
    timezone: Option<String>,
    #[arg(long, visible_alias = "place")]
    city: Option<String>,
    #[arg(long)]
    district: Option<String>,
    #[arg(long = "asset-id")]
    asset_ids: Option<Vec<String>>,
    #[arg(long, conflicts_with_all = ["text", "tags", "captured_at", "timezone", "city", "district", "asset_ids", "token_stdin"])]
    input_stdin: bool,
    #[arg(long)]
    idempotency_key: Option<String>,
}

#[derive(Args)]
#[command(group(clap::ArgGroup::new("input_source").required(true).args(["input", "input_stdin"])))]
struct ImportArgs {
    #[arg(long)]
    input: Option<PathBuf>,
    #[arg(long, conflicts_with = "token_stdin")]
    input_stdin: bool,
    #[arg(long = "format", default_value = "jsonl", value_parser = ["jsonl"])]
    _format: String,
    #[arg(long, conflicts_with = "dry_run", requires = "idempotency_key")]
    apply: bool,
    #[arg(long)]
    dry_run: bool,
    #[arg(long)]
    idempotency_key: Option<String>,
}

pub(crate) fn run() -> ExitCode {
    let arguments: Vec<OsString> = env::args_os().collect();
    if !native_route(&arguments[1..]) {
        return match compatibility(&arguments[1..]) {
            Ok(status) => status,
            Err(error) => emit_error(error),
        };
    }
    let parsed = match Cli::try_parse_from(arguments) {
        Ok(parsed) => parsed,
        Err(error)
            if matches!(
                error.kind(),
                ErrorKind::DisplayHelp | ErrorKind::DisplayVersion
            ) =>
        {
            return if error.print().is_ok() {
                ExitCode::SUCCESS
            } else {
                ExitCode::FAILURE
            };
        }
        Err(_) => {
            return emit_error(Failure::input(
                "Invalid flags, values, or argument combination.",
            ));
        }
    };
    match parsed.execute() {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => emit_error(error),
    }
}

impl Cli {
    fn execute(self) -> Result<(), Failure> {
        let connection = Connection {
            origin: self.base_url,
            expected_user: self.expected_user_id,
            expected_email: self.expected_email,
            token_stdin: self.token_stdin,
        };
        match self.command {
            Some(RootCommand::Auth { command }) => {
                if connection.token_stdin {
                    return Err(Failure::input(
                        "Terminal sign-in does not accept --token-stdin. Use it on an individual data command.",
                    ));
                }
                match command {
                    NativeAuthCommand::Login {
                        access,
                        web_url,
                        no_open,
                    } => {
                        if connection.expected_user.is_some()
                            || env::var_os("TORMIE_EXPECTED_USER_ID").is_some()
                        {
                            return Err(Failure::input(
                                "For interactive sign-in, use --expected-email and review the workspace in the browser. Remove TORMIE_EXPECTED_USER_ID for this command.",
                            ));
                        }
                        let origin = explicit_setting(connection.origin, "TORMIE_API_URL")?
                            .unwrap_or_else(|| "https://api.tormie.com".into());
                        let email =
                            explicit_setting(connection.expected_email, "TORMIE_EXPECTED_EMAIL")?;
                        output(auth::login(
                            &origin,
                            email.as_deref(),
                            &access,
                            web_url.as_deref(),
                            no_open,
                        )?)
                    }
                    NativeAuthCommand::Status | NativeAuthCommand::Logout => {
                        if connection.origin.is_some()
                            || connection.expected_user.is_some()
                            || connection.expected_email.is_some()
                        {
                            return Err(Failure::input(
                                "Status and logout apply only to the selected saved native profile. Omit origin and workspace flags.",
                            ));
                        }
                        if matches!(command, NativeAuthCommand::Status) {
                            output(auth::status()?)
                        } else {
                            output(auth::logout()?)
                        }
                    }
                }
            }
            Some(RootCommand::Notes { command }) => match command {
                NoteCommand::Create(args) => args.execute(connection),
                NoteCommand::Import(args) => args.execute(connection),
                NoteCommand::List(args) => {
                    let api = connection.connect(false)?;
                    output_with_notice(&api, args.execute(&api))
                }
                NoteCommand::Search(args) => {
                    let api = connection.connect(false)?;
                    output_with_notice(&api, args.execute(&api))
                }
                NoteCommand::Read(args) => {
                    let api = connection.connect(false)?;
                    output_with_notice(&api, args.execute(&api))
                }
            },
            Some(RootCommand::Doctor) => output(json!({
                "schema_version": 1,
                "engine": "rust",
                "version": env!("CARGO_PKG_VERSION"),
                "executable": env::current_exe().ok(),
                "compatibility_executable": compatibility_path().ok(),
                "environment": {
                    "TORMIE_API_URL": env::var_os("TORMIE_API_URL").is_some(),
                    "TORMIE_EXPECTED_USER_ID": env::var_os("TORMIE_EXPECTED_USER_ID").is_some(),
                    "TORMIE_TOKEN": env::var_os("TORMIE_TOKEN").is_some()
                }
            })),
            Some(RootCommand::Schema { command }) => output(note_schema(&command)?),
            Some(RootCommand::Help { command }) if !command.is_empty() => {
                let mut root = Cli::command();
                let mut current = &mut root;
                for word in command {
                    current = current
                        .find_subcommand_mut(&word)
                        .ok_or_else(|| Failure::input("Unknown native command."))?;
                }
                print_help(current)
            }
            Some(RootCommand::Help { .. }) | None if self.json => output(json!({
                "schema_version": 1,
                "engine": "rust",
                "commands": [
                    {"command": "notes create", "effect": "write", "scope": "records:write"},
                    {"command": "notes import", "effect": "preview_or_write", "scope": "records:write"},
                    {"command": "notes list", "effect": "read", "scope": "records:read"},
                    {"command": "notes search", "effect": "read", "scope": "records:read"},
                    {"command": "notes read", "effect": "read", "scope": "records:read"},
                    {"command": "auth login", "effect": "request_authorization", "default_access": "read"},
                    {"command": "auth status", "effect": "observe"},
                    {"command": "auth logout", "effect": "revoke_own_terminal_grant"},
                    {"command": "doctor", "effect": "observe"}
                ],
                "compatibility": {"discover_with": ["help", "legacy"], "configured": compatibility_path().is_ok()}
            })),
            Some(RootCommand::Help { .. }) | None => print_help(&mut Cli::command()),
        }
    }
}

impl CreateArgs {
    fn execute(self, connection: Connection) -> Result<(), Failure> {
        let generated = self.idempotency_key.is_none();
        let key = self
            .idempotency_key
            .unwrap_or_else(|| Uuid::new_v4().to_string());
        batch::key(&key)?;
        let input = if self.input_stdin {
            note_input::read_note(io::stdin().lock()).map_err(Failure::input)?
        } else {
            NoteInput {
                text: self.text,
                tags: self.tags,
                captured_at: self.captured_at,
                timezone: self.timezone,
                city: self.city,
                district: self.district,
                asset_ids: self.asset_ids,
            }
        };
        let note = input.validate().map_err(Failure::input)?;
        let api = connection.connect(true)?;
        api.check_scope("records:write")?;
        let saved = api.create(&note, &key).and_then(|response| {
            batch::validate_receipt(&response)?;
            output_with_notice(&api, Ok(response))
        });
        saved.map_err(|mut error| {
            if error.retryable {
                error.next_action = if generated {
                    format!("Retry with the same original input and --idempotency-key {key}.")
                } else {
                    "Retry with the same original input and idempotency key.".into()
                };
            }
            error
        })
    }
}

impl ImportArgs {
    fn execute(self, connection: Connection) -> Result<(), Failure> {
        if let Some(key) = &self.idempotency_key {
            batch::key(key)?;
        }
        let rows = match self.input {
            Some(path) => {
                let file = File::open(path)
                    .map_err(|_| Failure::input("Could not open the JSON Lines input file."))?;
                note_input::read_batch(BufReader::new(file))
            }
            None => note_input::read_batch(io::stdin().lock()),
        }
        .map_err(Failure::input)?;
        if self.dry_run || !self.apply {
            return output(batch::preview(&rows));
        }
        let key = self
            .idempotency_key
            .as_deref()
            .ok_or_else(|| Failure::input("Provide a stable batch idempotency key."))?;
        let api = connection.connect(true)?;
        api.check_scope("records:write")?;
        let result = batch::apply(&api, &rows, key);
        output(result.summary)?;
        if let Some(mut failure) = result.failure {
            if failure.retryable {
                failure.next_action =
                    "Retry with the same unchanged JSON Lines input and batch idempotency key."
                        .into();
            }
            return Err(failure);
        }
        api.emit_notice();
        Ok(())
    }
}

fn note_schema(command: &[String]) -> Result<Value, Failure> {
    let input = json!({
        "type": "object",
        "additionalProperties": false,
        "properties": {
            "text": {"type": ["string", "null"], "description": "Original text. Nonblank text or an original asset is required."},
            "tags": {"type": ["array", "null"], "items": {"type": "string"}, "maxItems": 200},
            "captured_at": {"type": ["string", "null"], "format": "date-time"},
            "timezone": {"type": ["string", "null"], "description": "IANA timezone, e.g. Asia/Shanghai."},
            "city": {"type": ["string", "null"]},
            "district": {"type": ["string", "null"], "description": "Optional district of the specified city."},
            "asset_ids": {"type": ["array", "null"], "items": {"type": "string", "format": "uuid"}, "maxItems": 100}
        }
    });
    match command
        .iter()
        .map(String::as_str)
        .collect::<Vec<_>>()
        .as_slice()
    {
        ["notes", "create"] => Ok(
            json!({"schema_version": 1, "command": "notes create", "stdin": "json", "input_schema": input, "required_scope": "records:write"}),
        ),
        ["notes", "import"] => Ok(
            json!({"schema_version": 1, "command": "notes import", "stdin": "jsonl", "line_schema": input, "default": "dry_run", "apply": {"required_scope": "records:write", "stable_idempotency_key": true}}),
        ),
        _ => Err(Failure::input(
            "Use schema notes create or schema notes import.",
        )),
    }
}

fn print_help(command: &mut clap::Command) -> Result<(), Failure> {
    command.print_long_help().map_err(|_| output_failure())
}

fn output_failure() -> Failure {
    Failure::operational(
        "output_unavailable",
        0,
        "Check the output stream. Preserve idempotency keys when retrying writes.",
    )
}

fn output(value: Value) -> Result<(), Failure> {
    let mut out = io::stdout().lock();
    serde_json::to_writer(&mut out, &value).map_err(|_| output_failure())?;
    writeln!(&mut out).map_err(|_| output_failure())
}

fn output_with_notice(api: &Api, result: Result<Value, Failure>) -> Result<(), Failure> {
    output(result?)?;
    api.emit_notice();
    Ok(())
}

fn emit_error(error: Failure) -> ExitCode {
    let mut out = io::stderr().lock();
    let code = error.exit;
    let _ = serde_json::to_writer(&mut out, &json!({"error": error}));
    let _ = writeln!(&mut out);
    ExitCode::from(code)
}

fn native_route(args: &[OsString]) -> bool {
    let mut remaining = args;
    let mut compatible_prefix = true;
    while let Some(flag) = remaining.first().and_then(|value| value.to_str()) {
        match flag {
            "--base-url" | "--expected-user-id" | "--expected-email" => {
                if remaining
                    .get(1)
                    .and_then(|value| value.to_str())
                    .is_none_or(|value| value.is_empty() || value.starts_with("--"))
                {
                    return true;
                }
                remaining = &remaining[2..];
            }
            "--token-stdin" => remaining = &remaining[1..],
            _ if flag == "--json"
                || ["--base-url=", "--expected-user-id=", "--expected-email="]
                    .iter()
                    .any(|prefix| flag.starts_with(prefix)) =>
            {
                // The legacy parser would consume the command word as a separate flag value.
                compatible_prefix = false;
                remaining = &remaining[1..];
            }
            _ => break,
        }
    }
    if !compatible_prefix {
        return true;
    }
    let first = remaining.first().and_then(|value| value.to_str());
    let second = remaining.get(1).and_then(|value| value.to_str());
    let third = remaining.get(2).and_then(|value| value.to_str());
    match (first, second, third) {
        (None | Some("--help" | "-h" | "--version" | "-V" | "doctor"), _, _) => true,
        (Some("help"), None | Some("--json" | "doctor"), _) => true,
        (Some("auth"), None | Some("login" | "status" | "logout" | "--help" | "-h"), _) => true,
        (Some("help"), Some("auth"), None | Some("login" | "status" | "logout")) => true,
        (Some("help"), Some("notes"), Some("browse")) => false,
        (Some("help"), Some("notes"), _) => true,
        (Some("schema"), Some("notes"), Some("create" | "import")) => true,
        (Some("notes"), Some("list" | "read" | "search"), _) => {
            [
                "TORMIE_TOKEN",
                "TORMIE_EXPECTED_USER_ID",
                "TORMIE_EXPECTED_EMAIL",
            ]
            .iter()
            .any(|name| env::var_os(name).is_some())
                || args
                    .iter()
                    .filter_map(|argument| argument.to_str())
                    .any(|argument| {
                        matches!(
                            argument,
                            "--token-stdin"
                                | "--expected-user-id"
                                | "--expected-email"
                                | "--help"
                                | "-h"
                        ) || argument.starts_with("--expected-user-id=")
                            || argument.starts_with("--expected-email=")
                    })
                || manages_native_auth()
        }
        (Some("notes"), Some("browse"), _) => false,
        (Some("notes"), _, _) => true,
        (
            Some(
                "help" | "schema" | "search" | "read" | "on-date" | "related" | "terms" | "stats"
                | "context" | "memory" | "library" | "attachments" | "auth" | "agent" | "config"
                | "conversations" | "messages" | "runs" | "connections" | "tools" | "tokens"
                | "import" | "export" | "harness" | "sync",
            ),
            _,
            _,
        ) => false,
        _ => true,
    }
}

fn manages_native_auth() -> bool {
    #[cfg(target_os = "macos")]
    {
        auth::has_saved_credentials().unwrap_or(true)
    }
    #[cfg(not(target_os = "macos"))]
    {
        false
    }
}

fn executable(path: &std::path::Path) -> bool {
    let Ok(metadata) = path.metadata() else {
        return false;
    };
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        metadata.is_file() && metadata.permissions().mode() & 0o111 != 0
    }
    #[cfg(not(unix))]
    {
        metadata.is_file()
    }
}

fn compatibility_path() -> Result<PathBuf, Failure> {
    let failure = || {
        Failure::operational(
            "compatibility_cli_unavailable",
            503,
            "Set TORMIE_COMPAT_CLI to the absolute path of the existing Tormie CLI.",
        )
    };
    let current = env::current_exe()
        .ok()
        .and_then(|path| path.canonicalize().ok());
    let usable = |path: &PathBuf| {
        path.canonicalize()
            .is_ok_and(|target| Some(&target) != current.as_ref() && executable(&target))
    };
    if let Some(explicit) = env::var_os("TORMIE_COMPAT_CLI") {
        let path = PathBuf::from(explicit);
        return if path.is_absolute() && usable(&path) {
            Ok(path)
        } else {
            Err(failure())
        };
    }
    env::var_os("PATH")
        .into_iter()
        .flat_map(|paths| env::split_paths(&paths).collect::<Vec<_>>())
        .filter(|directory| directory.is_absolute())
        .map(|directory| directory.join("tormie"))
        .find(usable)
        .ok_or_else(failure)
}

fn compatibility(args: &[OsString]) -> Result<ExitCode, Failure> {
    if env::var_os("TORMIE_NATIVE_COMPAT_ACTIVE").is_some() {
        return Err(Failure::operational(
            "compatibility_loop",
            503,
            "Point TORMIE_COMPAT_CLI to the existing Tormie CLI.",
        ));
    }
    let mut child = Command::new(compatibility_path()?);
    child.args(args).env("TORMIE_NATIVE_COMPAT_ACTIVE", "1");
    let failure = || {
        Failure::operational(
            "compatibility_cli_unavailable",
            503,
            "Check that the existing CLI is executable.",
        )
    };
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        let _ = child.exec();
        Err(failure())
    }
    #[cfg(not(unix))]
    {
        child
            .status()
            .map(|status| ExitCode::from(status.code().unwrap_or(1) as u8))
            .map_err(|_| failure())
    }
}
