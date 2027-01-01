use std::env;
use std::fs::File;
use std::io::{self, BufReader, Read, Write};
use std::path::PathBuf;
use std::process::ExitCode;

use clap::{Args, CommandFactory, Parser, Subcommand, error::ErrorKind};
use serde_json::{Value, json};
use uuid::Uuid;

use crate::api::{Api, Connection, DEFAULT_LOCAL_ORIGIN, explicit_setting, public_post};
use crate::data_tools::DataCommand;
use crate::error::Failure;
use crate::knowledge::{self, BrowseArgs, KnowledgeCommand};
use crate::note_input::{self, NoteInput};
use crate::note_read::{ListArgs, ReadArgs, SearchArgs};
use crate::operations::OperationsCommand;
use crate::{auth, batch, mac_account};

mod discovery;
mod installation;
mod shortcuts;
mod usage;

#[derive(Parser)]
#[command(
    version,
    name = "tormie",
    bin_name = "tormie",
    about = "Tormie CLI for notes, knowledge and automation",
    after_help = "Run `tormie <command> --help` for details. To sign in, see `tormie auth --help`.",
    disable_help_subcommand = true
)]
struct Cli {
    /// Use a specific Tormie service origin.
    #[arg(long, global = true)]
    base_url: Option<String>,
    /// Require this workspace UUID.
    #[arg(long, global = true)]
    expected_user_id: Option<String>,
    /// Require this account email.
    ///
    /// For browser sign-in, approve the code in the workspace for this email.
    #[arg(long, global = true)]
    expected_email: Option<String>,
    /// Read a credential from standard input.
    #[arg(long, global = true)]
    token_stdin: bool,
    #[arg(
        long,
        global = true,
        help = "Use JSON for discovery and errors. Data commands already output JSON."
    )]
    json: bool,
    #[command(subcommand)]
    command: Option<RootCommand>,
}

#[derive(Subcommand)]
enum RootCommand {
    /// Open an interactive terminal conversation with Tormie Agent.
    #[command(visible_alias = "tui")]
    Chat(crate::chat::ChatArgs),
    /// Sign in to Tormie, inspect the terminal grant, or revoke it.
    #[command(
        after_help = "Read notes with browser approval\n  tormie auth login\n  tormie auth status\n\nChat using the signed-in Mac app\n  tormie auth connect --access chat\n  tormie chat\n\nRun `tormie auth <command> --help` for options."
    )]
    Auth {
        #[command(subcommand)]
        command: NativeAuthCommand,
    },
    /// Capture, import and read ordinary notes.
    Notes {
        #[command(subcommand)]
        command: NoteCommand,
    },
    /// Read the owner's explicitly shared Memory selection.
    Profile {
        #[command(subcommand)]
        command: ProfileCommand,
    },
    /// Manage private, versioned Library Spaces.
    Space(Box<knowledge::PageArgs>),
    /// Report the local installation without network access.
    Doctor {
        /// Open the verified Mac application's installation dialog for review.
        #[arg(long)]
        fix: bool,
    },
    /// Identify the running CLI and its installation channel offline.
    Version,
    /// Check the npm beta or report how to update the native installation.
    Update {
        /// Check availability only. Never install or change PATH.
        #[arg(long)]
        check: bool,
    },
    /// Save one original from text, a file or a pipe without requesting AI.
    Add(shortcuts::Add),
    /// Send a saved question to Tormie Agent. This requests AI processing.
    Ask(shortcuts::Ask),
    /// Show available command families.
    Help {
        command: Vec<String>,
        /// Print a small JSON index. Use schema COMMAND for full arguments.
        #[arg(long, conflicts_with = "command")]
        compact: bool,
    },
    /// Print a machine-readable input schema.
    Schema { command: Vec<String> },
    /// Open Tormie Web to set up a scoped terminal grant.
    Setup {
        #[arg(long)]
        open: bool,
    },
    /// Print the independent MCP server configuration.
    Mcp {
        #[command(subcommand)]
        command: McpCommand,
    },
    #[command(flatten)]
    Knowledge(Box<KnowledgeCommand>),
    #[command(flatten)]
    Operations(OperationsCommand),
    #[command(flatten)]
    Data(DataCommand),
}

#[derive(Subcommand)]
enum McpCommand {
    /// Print the local MCP launcher and required environment variable names.
    Config,
}

#[derive(Subcommand)]
enum NativeAuthCommand {
    /// Approve this terminal in Tormie Web and save its scoped grant.
    Login {
        /// Choose read-only or read and write access to notes.
        #[arg(long, default_value = "read", value_parser = ["read", "write"])]
        access: String,
        /// Set the approval page for a self-hosted service.
        #[arg(long)]
        web_url: Option<String>,
        /// Print the approval instructions without opening a browser.
        #[arg(long)]
        no_open: bool,
        /// Use password authentication for this email instead of browser approval.
        #[arg(long, conflicts_with_all = ["access", "web_url", "no_open", "token_stdin"])]
        email: Option<String>,
        /// Read the password from standard input.
        #[arg(long, requires = "email")]
        password_stdin: bool,
        /// Write the session secret to standard output for a trusted caller.
        #[arg(long, requires = "email")]
        token_stdout: bool,
    },
    /// Report the saved native grant and expiration without exposing credentials.
    Status {
        #[arg(long, value_enum, default_value = "read")]
        access: mac_account::Access,
    },
    /// Cancel a pending sign-in or revoke this terminal's saved grant.
    Logout,
    /// Inspect an explicitly supplied session or a saved scoped grant.
    Session,
    /// Link the signed-in Mac app for note reading or Agent chat.
    ///
    /// Chat also accepts an interactive account session via --token-stdin.
    Connect {
        #[arg(long)]
        app: Option<PathBuf>,
        #[arg(long, value_enum, default_value = "read")]
        access: mac_account::Access,
    },
    /// Revoke the linked Mac account grant without signing the app out.
    Disconnect {
        #[arg(long, value_enum, default_value = "read")]
        access: mac_account::Access,
    },
}

impl NativeAuthCommand {
    fn execute(self, connection: Connection) -> Result<(), Failure> {
        match self {
            Self::Login {
                email: Some(email),
                password_stdin,
                token_stdout,
                ..
            } => password_login(connection, email, password_stdin, token_stdout),
            Self::Login {
                access,
                web_url,
                no_open,
                ..
            } => {
                if connection.token_stdin {
                    return Err(Failure::input(
                        "Browser sign-in does not accept --token-stdin.",
                    ));
                }
                let origin = explicit_setting(connection.origin, "TORMIE_API_URL")?
                    .unwrap_or_else(|| "https://api.tormie.com".into());
                let email = explicit_setting(connection.expected_email, "TORMIE_EXPECTED_EMAIL")?;
                let user = explicit_setting(connection.expected_user, "TORMIE_EXPECTED_USER_ID")?;
                output(auth::login(
                    &origin,
                    email.as_deref(),
                    user.as_deref(),
                    &access,
                    web_url.as_deref(),
                    no_open,
                )?)
            }
            Self::Session => {
                let api = connection.connect(false)?;
                output_with_notice(&api, Ok(api.session().clone()))
            }
            Self::Status {
                access: mac_account::Access::Chat,
            } if !connection.token_stdin && env::var_os("TORMIE_TOKEN").is_none() => {
                output(mac_account::status(connection, mac_account::Access::Chat)?)
            }
            Self::Status { .. } | Self::Logout
                if connection.token_stdin || env::var_os("TORMIE_TOKEN").is_some() =>
            {
                let chat = matches!(
                    self,
                    Self::Status {
                        access: mac_account::Access::Chat
                    }
                );
                let api = if chat {
                    connection.connect_for_chat()?
                } else {
                    connection.connect(false)?
                };
                if chat {
                    for scope in mac_account::CHAT_SCOPES {
                        api.check_scope(scope)?;
                    }
                }
                if matches!(self, Self::Logout) {
                    output(api.post("/auth/logout", &json!({}), None)?)
                } else {
                    let public = api.has_scope("knowledge:read");
                    if public
                        && api.get("/config", &[])?["capabilities"]["cli_knowledge_read"] != true
                    {
                        return Err(Failure::operational(
                            "service_unsupported",
                            409,
                            "Use a Tormie service that supports the public knowledge grant.",
                        ));
                    }
                    output_with_notice(
                        &api,
                        Ok(json!({
                            "connected": true,
                            "authenticated": true,
                            "capabilities": if public { json!({"cli_knowledge_read":true}) } else { Value::Null },
                            "state": "verified",
                            "account": api.session()["user"],
                            "origin": api.origin(),
                            "expires_at": api.session()["token"].get("expires_at").filter(|v| !v.is_null()).unwrap_or(&api.session()["session"]["expires_at"]),
                            "scopes": api.session()["token"]["scopes"],
                        })),
                    )
                }
            }
            Self::Status { access } => {
                if auth::has_saved_credentials()? {
                    output(auth::status(connection)?)
                } else {
                    output(mac_account::status(connection, access)?)
                }
            }
            Self::Logout => output(auth::logout(connection)?),
            Self::Connect { app, access } => {
                output(mac_account::connect(connection, app.as_deref(), access)?)
            }
            Self::Disconnect { access } => output(mac_account::disconnect(connection, access)?),
        }
    }
}

fn password_login(
    connection: Connection,
    email: String,
    password_stdin: bool,
    token_stdout: bool,
) -> Result<(), Failure> {
    let expected = explicit_setting(connection.expected_user, "TORMIE_EXPECTED_USER_ID")?
        .map(|id| {
            Uuid::parse_str(&id)
                .map_err(|_| Failure::input("The expected workspace must be a UUID."))
        })
        .transpose()?;
    if explicit_setting(connection.expected_email, "TORMIE_EXPECTED_EMAIL")?
        .is_some_and(|value| auth::canonical_email(&value) != auth::canonical_email(&email))
    {
        return Err(Failure::input(
            "The login address and expected account differ.",
        ));
    }
    let origin = explicit_setting(connection.origin, "TORMIE_API_URL")?
        .unwrap_or_else(|| DEFAULT_LOCAL_ORIGIN.into());
    let mut password = String::new();
    if password_stdin {
        io::stdin()
            .take(16_385)
            .read_to_string(&mut password)
            .map_err(|_| Failure::input("Read the password as UTF-8 from stdin."))?;
        if password.ends_with('\n') {
            password.pop();
            if password.ends_with('\r') {
                password.pop();
            }
        }
    } else {
        password = env::var("TORMIE_PASSWORD").unwrap_or_default();
    }
    if password.is_empty() || password.len() > 16_384 {
        return Err(Failure::input(
            "Provide the password through TORMIE_PASSWORD or --password-stdin.",
        ));
    }
    let response = public_post(
        &origin,
        "/auth/email/login",
        &json!({"email":email,"password":password,"client":"cli"}),
    )?;
    let user = &response["user"];
    let id = user["id"].as_str().and_then(|id| Uuid::parse_str(id).ok());
    let token = response["access_token"]
        .as_str()
        .filter(|token| crate::api::valid_token(token, "tms_"))
        .ok_or_else(|| {
            Failure::operational("invalid_response", 0, "Check the service sign-in response.")
        })?;
    if id.is_none()
        || expected.is_some_and(|expected| Some(expected) != id)
        || user["email"]
            .as_str()
            .is_none_or(|value| auth::canonical_email(value) != auth::canonical_email(&email))
    {
        if let Some(id) = id {
            let _ = crate::api::revoke_session(&origin, id, token);
        }
        return Err(Failure::operational(
            "workspace_mismatch",
            409,
            "Check the intended login account.",
        ));
    }
    if token_stdout {
        io::stdout()
            .lock()
            .write_all(token.as_bytes())
            .map_err(|_| output_failure())
    } else {
        crate::api::revoke_session(&origin, id.unwrap(), token)?;
        output(json!({
            "user": user, "expires_at": response["expires_at"],
            "authenticated": true, "tokenReturned": false
        }))
    }
}

fn setup(open: bool, as_json: bool) -> Result<(), Failure> {
    let url = "https://app.tormie.com/?settings=developer";
    if open {
        auth::open_browser(url)?;
    }
    if as_json {
        return output(
            json!({"schema_version":1, "developer_url":url,"opened":open,
            "browser_login":cfg!(target_os="macos").then_some("tormie auth login"),
            "required_environment":["TORMIE_API_URL","TORMIE_TOKEN","TORMIE_EXPECTED_USER_ID"],"cloud_origin":"https://api.tormie.com",
            "verify":"tormie auth status", "chat_verification":"tormie auth status --access chat",
            "next_action": if cfg!(target_os="macos") {"Run tormie auth login to approve note access."} else {"Set the intended service URL, a scoped token and the expected workspace UUID."}}),
        );
    }
    writeln!(io::stdout().lock(),
        "Open Tormie Web Developer access and create a scoped grant.\n{url}\n\nOn macOS use tormie auth login for browser approval. For an explicit token, pin TORMIE_API_URL to https://api.tormie.com or your intended service, set TORMIE_TOKEN in your host secret store and pin TORMIE_EXPECTED_USER_ID. Verify with tormie auth status."
    ).map_err(|_| output_failure())
}

fn mcp_config() -> Result<(), Failure> {
    let bundle = installation::bundled_mcp();
    let (command, args, channel) = match env::var("TORMIE_PACKAGED_MCP") {
        Ok(path) if std::path::Path::new(&path).is_absolute() => (
            PathBuf::from(env::var_os("TORMIE_PACKAGED_NODE").unwrap_or_else(|| "node".into())),
            vec![PathBuf::from(path)],
            "npm",
        ),
        _ => match bundle {
            Some((node, script)) => (node, vec![script], "mac_app"),
            None => (PathBuf::from("tormie-mcp"), Vec::new(), "standalone"),
        },
    };
    let mut required = vec!["TORMIE_TOKEN", "TORMIE_EXPECTED_USER_ID"];
    if channel == "standalone" {
        required.push("TORMIE_API_URL");
    }
    output(json!({
        "command": command, "args": args, "channel": channel,
        "required_environment": required,
        "optional_environment": ["TORMIE_MCP_SCOPES"],
        "access": if channel == "standalone" {"Use a separately installed tormie-mcp with the intended origin and matching scoped token."} else {"The bundled server uses https://api.tormie.com and defaults to knowledge:read. Additional tools require explicit host scopes and corresponding account grants."}
    }))
}

pub(crate) fn discovery(compact: bool) -> Value {
    let mut commands = knowledge::catalog();
    commands.extend(knowledge::page_catalog());
    for (command, effect, scopes) in [
        (
            "chat",
            "interactive_provider_run",
            &["agent:run", "messages:write", "messages:read"][..],
        ),
        ("notes create", "write", &["records:write"][..]),
        ("notes import", "preview_or_write", &["records:write"][..]),
        ("notes list", "read", &["records:read"][..]),
        ("notes search", "read", &["records:read"][..]),
        ("notes read", "read", &["records:read"][..]),
        ("profile show", "read", &["profile:read"][..]),
        ("auth login", "request_authorization", &[][..]),
        ("auth status", "observe", &[][..]),
        ("auth session", "observe", &[][..]),
        ("auth logout", "credential_revocation", &[][..]),
        ("auth connect", "credential_setup", &[][..]),
        ("auth disconnect", "credential_revocation", &[][..]),
        ("agent guide", "observe", &[][..]),
        ("agent status", "observe", &[][..]),
        (
            "agent workspace context",
            "read",
            &["agent-workspace:read"][..],
        ),
        (
            "agent workspace files",
            "read",
            &["agent-workspace:read"][..],
        ),
        (
            "agent workspace propose",
            "proposal",
            &["agent-workspace:propose"][..],
        ),
        (
            "agent workspace proposals",
            "read",
            &["agent-workspace:propose"][..],
        ),
        (
            "agent run",
            "provider_run",
            &["agent:run", "messages:write", "messages:read"][..],
        ),
        ("conversations list", "read", &["messages:read"][..]),
        ("conversations search", "read", &["messages:read"][..]),
        ("conversations read", "read", &["messages:read"][..]),
        ("conversations create", "write", &["messages:write"][..]),
        ("messages list", "read", &["messages:read"][..]),
        ("messages create", "write", &["messages:write"][..]),
        ("runs read", "read", &["agent:run", "messages:read"][..]),
        ("connections catalog", "read", &["connections:read"][..]),
        ("connections list", "read", &["connections:read"][..]),
        (
            "connections propose",
            "proposal",
            &["connections:write"][..],
        ),
        ("connections status", "read", &["connections:read"][..]),
        (
            "tools propose",
            "proposal",
            &["tools:run", "connections:read"][..],
        ),
        ("tokens list", "credential_administration", &[][..]),
        ("tokens create", "credential_administration", &[][..]),
        ("tokens revoke", "credential_administration", &[][..]),
        ("config", "observe", &[][..]),
        ("sync", "read", &["records:read", "messages:read"][..]),
        (
            "import",
            "preview_or_write",
            &["records:read", "records:write"][..],
        ),
        ("import flomo", "preview_or_write", &["records:write"][..]),
        (
            "export",
            "local_export",
            &["records:read", "messages:read"][..],
        ),
        (
            "harness",
            "observe_or_explicit_write",
            &["records:read", "messages:read"][..],
        ),
        ("doctor", "observe_or_open_installer", &[][..]),
        ("version", "observe", &[][..]),
        ("update", "observe", &[][..]),
        ("add", "preview_or_write", &["records:write"][..]),
        (
            "ask",
            "provider_run",
            &["messages:read", "messages:write", "agent:run"][..],
        ),
        ("setup", "credential_setup", &[][..]),
        ("help", "observe", &[][..]),
        ("schema", "observe", &[][..]),
        ("mcp config", "observe", &[][..]),
    ] {
        commands.push(discovery::entry(command, effect, scopes));
    }
    if compact {
        for entry in &mut commands {
            entry.as_object_mut().unwrap().retain(|name, _| {
                matches!(
                    name.as_str(),
                    "command"
                        | "effect"
                        | "required_scopes"
                        | "conditional_scopes"
                        | "alternative_scopes"
                        | "default"
                        | "aliases"
                        | "required_flags"
                        | "when_request_ai"
                        | "sensitive_output"
                        | "sensitive_output_flag"
                        | "dry_run_scopes"
                        | "notes_only_scopes"
                )
            });
        }
    }
    json!({
        "schema_version": 1,
        "product": "Tormie",
        "engine": "rust",
        "commands": commands,
        "workflow": ["agent status", "search", "read", "context get"],
        "discovery": "Run tormie schema COMMAND for the payload, CLI arguments and required access. A flags_only command takes arguments directly. Its schema does not enable JSON stdin.",
        "output": "Data commands emit JSON on stdout by default. Chat is interactive. Diagnostics go to stderr. Exit 2 for invalid input and 1 for operational failure."
    })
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
    /// Browse authorized knowledge notes with stable continuation.
    Browse(BrowseArgs),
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
    let parsed = match Cli::try_parse() {
        Ok(parsed) => parsed,
        Err(error)
            if matches!(
                error.kind(),
                ErrorKind::DisplayHelp | ErrorKind::DisplayVersion
            ) =>
        {
            if error.kind() == ErrorKind::DisplayHelp
                && error.to_string().contains("Usage: tormie [OPTIONS] [COMMAND]")
            {
                return match print_root_help() {
                    Ok(()) => ExitCode::SUCCESS,
                    Err(_) => ExitCode::FAILURE,
                };
            }
            return if error.print().is_ok() {
                ExitCode::SUCCESS
            } else {
                ExitCode::FAILURE
            };
        }
        Err(error) => return usage::input_error(|cmd| usage::parse_failure(&error, cmd)),
    };
    match parsed.execute() {
        Ok(()) => ExitCode::SUCCESS,
        // A service error may also be named invalid_arguments. Preserve its recovery advice.
        Err(error) if error.exit == 2 => usage::input_error(|_| error),
        Err(error) => usage::emit_json(error),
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
            Some(RootCommand::Chat(args)) => args.execute(connection, self.json),
            Some(RootCommand::Auth { command }) => command.execute(connection),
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
                NoteCommand::Browse(args) => output(args.execute(connection)?),
            },
            Some(RootCommand::Profile { command }) => command.execute(connection),
            Some(RootCommand::Space(args)) => output(args.execute(connection)?),
            Some(RootCommand::Knowledge(command)) if command.markdown() => {
                if self.json {
                    return Err(Failure::input("Choose either --json or --format markdown."));
                }
                shortcuts::markdown(&command.execute(connection)?)
            }
            Some(RootCommand::Knowledge(command)) => output(command.execute(connection)?),
            Some(RootCommand::Operations(command)) => output(command.execute(connection)?),
            Some(RootCommand::Data(command)) => output(command.execute(connection)?),
            Some(RootCommand::Doctor { fix }) => installation::diagnose(fix),
            Some(RootCommand::Version) => output(installation::version()),
            Some(RootCommand::Update { check }) => installation::update(check),
            Some(RootCommand::Add(args)) => args.execute(connection),
            Some(RootCommand::Ask(args)) => args.execute(connection),
            Some(RootCommand::Setup { open }) => setup(open, self.json),
            Some(RootCommand::Mcp {
                command: McpCommand::Config,
            }) => mcp_config(),
            Some(RootCommand::Schema { command }) => output(discovery::schema(&command)?),
            Some(RootCommand::Help { compact: true, .. }) => output(discovery(true)),
            Some(RootCommand::Help { command, .. }) if self.json && !command.is_empty() => {
                output(discovery::schema(&command)?)
            }
            Some(RootCommand::Help { command, .. }) if command == ["legacy"] => {
                print_root_help()
            }
            Some(RootCommand::Help { command, .. }) if !command.is_empty() => {
                let mut root = Cli::command();
                root.build();
                let mut current = &mut root;
                for word in command {
                    current = current
                        .find_subcommand_mut(&word)
                        .ok_or_else(|| Failure::input("Unknown native command."))?;
                }
                print_help(current)
            }
            Some(RootCommand::Help { .. }) | None if self.json => output(discovery(false)),
            Some(RootCommand::Help { .. }) | None => print_root_help(),
        }
    }
}

fn doctor() -> Value {
    let executable = env::current_exe()
        .ok()
        .and_then(|path| path.canonicalize().ok());
    let packaged = env::var_os("TORMIE_PACKAGED_ENTRY")
        .and_then(|path| PathBuf::from(path).canonicalize().ok());
    let on_path = env::var_os("PATH")
        .into_iter()
        .flat_map(|value| {
            env::split_paths(&value)
                .filter(|path| path.is_absolute())
                .collect::<Vec<_>>()
        })
        .find_map(|directory| {
            let names: &[&str] = if cfg!(windows) {
                &["tormie.com", "tormie.exe", "tormie.bat", "tormie.cmd"]
            } else {
                &["tormie"]
            };
            names.iter().find_map(|name| {
                let command = directory.join(name);
                let target = command.canonicalize().ok()?;
                let metadata = target.metadata().ok()?;
                #[cfg(unix)]
                {
                    use std::os::unix::fs::PermissionsExt;
                    if metadata.permissions().mode() & 0o111 == 0 {
                        return None;
                    }
                }
                metadata.is_file().then_some((command, target))
            })
        });
    let (path, next) = match on_path {
        Some((command, target))
            if executable.as_ref() == Some(&target)
                || packaged.as_ref() == Some(&target)
                || packaged_npm_shim(&command, packaged.as_deref()) =>
        {
            (
                json!({"state":"ready","command":command,"target":target}),
                "Run tormie auth status.",
            )
        }
        Some((command, target)) => (
            json!({"state":"shadowed","command":command,"target":target}),
            "Another Tormie executable comes first on PATH. Run that command's doctor to inspect it, or update PATH if this executable should be selected.",
        ),
        None => (
            json!({"state":"missing"}),
            "Install this executable in a directory on PATH.",
        ),
    };
    json!({
        "schema_version": 1, "product": "Tormie", "engine": "rust",
        "version": env!("CARGO_PKG_VERSION"), "executable": executable, "path": path,
        "next_action": next,
        "environment": {
            "TORMIE_API_URL": env::var_os("TORMIE_API_URL").is_some(),
            "TORMIE_EXPECTED_USER_ID": env::var_os("TORMIE_EXPECTED_USER_ID").is_some(),
            "TORMIE_TOKEN": env::var_os("TORMIE_TOKEN").is_some()
        }
    })
}

fn packaged_npm_shim(command: &std::path::Path, packaged: Option<&std::path::Path>) -> bool {
    let Some(packaged) = packaged else {
        return false;
    };
    if !cfg!(windows)
        || command
            .extension()
            .is_none_or(|ext| !ext.eq_ignore_ascii_case("cmd"))
    {
        return false;
    }
    let relative = std::path::Path::new("node_modules/@getyak/tormie/run.mjs");
    command
        .parent()
        .and_then(|path| path.join(relative).canonicalize().ok())
        .as_deref()
        == Some(packaged)
        && std::fs::metadata(command).is_ok_and(|metadata| metadata.len() <= 4096)
        && std::fs::read_to_string(command)
            .is_ok_and(|value| value.contains("node_modules\\@getyak\\tormie\\run.mjs"))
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
        let api = connection.connect_for_write()?;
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
        let api = connection.connect_for_write()?;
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

const ROOT_HELP_GROUPS: &[(&str, &[&str])] = &[
    (
        "Find and read:",
        &[
            "search",
            "read",
            "context",
            "notes",
            "on-date",
            "related",
            "terms",
            "stats",
            "attachments",
        ],
    ),
    ("Capture and chat:", &["add", "ask", "chat"]),
    ("Memory and Spaces:", &["memory", "library", "space", "profile"]),
    (
        "Workspace and automation:",
        &[
            "agent",
            "conversations",
            "messages",
            "runs",
            "sync",
            "connections",
            "tools",
            "tokens",
            "config",
            "mcp",
            "import",
            "export",
            "harness",
        ],
    ),
    (
        "Setup and diagnostics:",
        &["auth", "setup", "doctor", "version", "update", "help", "schema"],
    ),
];

fn root_help() -> String {
    let command = Cli::command();
    let rendered = command.clone().render_long_help().to_string();
    let Some(start) = rendered.find("Commands:\n") else {
        return rendered;
    };
    let Some(offset) = rendered[start..].find("\nOptions:\n") else {
        return rendered;
    };
    let end = start + offset;
    let visible: Vec<_> = command
        .get_subcommands()
        .filter(|sub| !sub.is_hide_set())
        .map(|sub| sub.get_name())
        .collect();
    let width = visible
        .iter()
        .map(|name| name.len())
        .max()
        .unwrap_or(0)
        .max(12)
        + 2;
    let mut remaining = visible.clone();
    let mut sections = String::new();
    let render_group = |heading: &str,
                        names: &[&str],
                        remaining: &mut Vec<&str>,
                        sections: &mut String| {
        let present: Vec<_> = names
            .iter()
            .copied()
            .filter(|name| remaining.contains(name))
            .collect();
        if present.is_empty() {
            return;
        }
        sections.push_str(heading);
        sections.push('\n');
        for name in present {
            let Some(sub) = command.find_subcommand(name) else {
                continue;
            };
            let about = sub.get_about().map(|value| value.to_string()).unwrap_or_default();
            let aliases: Vec<_> = sub
                .get_visible_aliases()
                .into_iter()
                .map(|alias| format!("alias: {alias}"))
                .collect();
            let suffix = if aliases.is_empty() {
                String::new()
            } else {
                format!(" [{}]", aliases.join(", "))
            };
            sections.push_str(&format!("  {name:<width$}{about}{suffix}\n"));
            remaining.retain(|item| *item != name);
        }
        sections.push('\n');
    };
    for (heading, names) in ROOT_HELP_GROUPS {
        render_group(heading, names, &mut remaining, &mut sections);
    }
    if !remaining.is_empty() {
        render_group("Other commands:", &remaining.clone(), &mut remaining, &mut sections);
    }
    while sections.ends_with("\n\n") {
        sections.pop();
    }
    sections.push('\n');
    format!("{}{}{}", &rendered[..start], sections, &rendered[end..])
}

fn print_root_help() -> Result<(), Failure> {
    let text = root_help();
    io::stdout()
        .lock()
        .write_all(text.as_bytes())
        .map_err(|_| output_failure())
}

#[derive(Subcommand)]
enum ProfileCommand {
    /// Show the released summary. Use a dedicated profile token.
    Show {
        #[arg(long, default_value = "json", value_parser = ["json", "markdown"])]
        format: String,
        /// Check a previous revision belonging to this connection.
        #[arg(long)]
        if_revision: Option<String>,
    },
}

impl ProfileCommand {
    fn execute(self, connection: Connection) -> Result<(), Failure> {
        let Self::Show {
            format,
            if_revision,
        } = self;
        let api = connection.connect(true)?;
        api.check_scope("profile:read")?;
        let query: Vec<_> = if_revision
            .as_deref()
            .map(|r| ("if_revision", r))
            .into_iter()
            .collect();
        let view = api.get("/profile", &query)?;
        if format == "json" || view["unchanged"] == true {
            return output(view);
        }
        let mut out = io::stdout().lock();
        writeln!(out, "# About me").map_err(|_| output_failure())?;
        for (section, heading) in [("now", "Now"), ("ongoing", "Over time")] {
            let mut first = true;
            for row in view["items"]
                .as_array()
                .into_iter()
                .flatten()
                .filter(|r| r["section"] == section)
            {
                if first {
                    writeln!(out, "\n## {heading}").map_err(|_| output_failure())?;
                    first = false;
                }
                let text = row["value"]
                    .as_str()
                    .unwrap_or_default()
                    .split_whitespace()
                    .collect::<Vec<_>>()
                    .join(" ");
                let scope = row["scope"]
                    .as_str()
                    .map(|v| format!(" (for {v})"))
                    .unwrap_or_default();
                let end = row["valid_until"]
                    .as_str()
                    .map(|v| format!(" (until {v})"))
                    .unwrap_or_default();
                writeln!(out, "- {text}{scope}{end}").map_err(|_| output_failure())?;
            }
        }
        Ok(())
    }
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
