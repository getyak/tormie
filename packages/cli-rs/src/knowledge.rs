//! Read-only access to exact, source-grounded Tormie knowledge.
use std::io::{self, Read};
use std::sync::LazyLock;
use std::time::SystemTime;

use chrono::{DateTime, SecondsFormat, Utc};
use clap::{Args, Subcommand};
use serde::Serialize;
use serde_json::{Map, Value, json};
use uuid::{Uuid, Variant};

use crate::{
    api::{Api, Connection},
    error::Failure,
};

mod attachments;
mod memory;
mod pages;
pub(crate) use pages::{PageArgs, catalog as page_catalog, input_schema as page_schema};

const RECORDS_READ: &str = "records:read";
const SPACE_READ: &str = "space:read";
const SOURCE_GRANT: &str = "knowledge:read";
const SAFE_INTEGER: u64 = 9_007_199_254_740_991;
const MAX_CONTEXT_REFS: usize = 20;

#[derive(Subcommand)]
pub(crate) enum KnowledgeCommand {
    /// Find bounded, exact-version source candidates.
    Search(SearchArgs),
    /// Read one saved source layer or a batch of exact references.
    Read(ExactReadArgs),
    /// Find notes within inclusive calendar dates.
    OnDate(OnDateArgs),
    /// Find candidates related to exact seeds.
    Related(RelatedArgs),
    /// Extract literal terms and exact source spans.
    Terms(TermsArgs),
    /// Count current visible notes in the granted scope.
    Stats(StatsArgs),
    /// Retrieve exact excerpts for a task.
    Context(Box<ContextArgs>),
    /// Read derived, owner-curated Memory.
    Memory {
        #[command(subcommand)]
        command: MemoryCommand,
    },
    /// Read Library entries and manage private pages.
    Library {
        #[command(subcommand)]
        command: LibraryCommand,
    },
    /// List or save verified originals from an exact note version.
    Attachments {
        #[command(subcommand)]
        command: AttachmentsCommand,
    },
}

#[derive(Args)]
struct InputArgs {
    /// Supply a JSON object instead of argument flags.
    #[arg(long, conflicts_with = "input_stdin")]
    input: Option<String>,
    /// Read one JSON object from stdin.
    #[arg(long, conflicts_with = "token_stdin")]
    input_stdin: bool,
}

#[derive(Args)]
struct AgentInput {
    #[command(flatten)]
    source: InputArgs,
    /// Use the selected Agent's saved access policy.
    #[arg(long)]
    agent: Option<String>,
}

#[derive(Args, Serialize)]
struct Filters {
    /// Filter by a JSON object of date, tag and original-kind constraints.
    #[arg(long, conflicts_with_all = ["tag", "since", "until"], value_parser = json_flag)]
    filters: Option<Value>,
    /// Match this tag path and its descendants. --project uses the same tag path.
    #[arg(long, visible_alias = "project")]
    tag: Option<String>,
    /// Include notes captured at or after this absolute timestamp.
    #[arg(long)]
    since: Option<String>,
    /// Exclude notes captured at or after this absolute timestamp.
    #[arg(long)]
    until: Option<String>,
}

#[derive(Args, Serialize)]
struct Page {
    /// Maximum items to return on one page (1-20 for search-family commands).
    #[arg(long)]
    limit: Option<u64>,
    /// Opaque continuation token from the previous page. Keep all other inputs identical.
    #[arg(long)]
    cursor: Option<String>,
}

#[derive(Args, Serialize)]
struct SearchFields {
    /// Keywords to search for (not instructions). Omit to browse by filters.
    #[arg(long)]
    query: Option<String>,
    /// Retrieval mode: auto (default), literal, fuzzy, semantic or hybrid.
    #[arg(long, value_parser = ["auto", "literal", "fuzzy", "semantic", "hybrid"])]
    mode: Option<String>,
    /// Result order: relevance (default with a query), captured_desc or captured_asc.
    #[arg(long, value_parser = ["relevance", "captured_desc", "captured_asc"])]
    sort: Option<String>,
    #[command(flatten)]
    #[serde(flatten)]
    filters: Filters,
    #[command(flatten)]
    #[serde(flatten)]
    page: Page,
}

#[derive(Args, Serialize)]
pub(crate) struct SearchArgs {
    #[command(flatten)]
    #[serde(skip)]
    input: AgentInput,
    #[command(flatten)]
    #[serde(flatten)]
    fields: SearchFields,
}

#[derive(Args, Serialize)]
pub(crate) struct ExactReadArgs {
    #[command(flatten)]
    #[serde(skip)]
    input: AgentInput,
    /// Record UUID to read. Pair with --version for one exact saved version.
    #[arg(long, visible_alias = "id")]
    record_id: Option<String>,
    /// Exact saved version number for --record-id.
    #[arg(long)]
    version: Option<u64>,
    /// Require this exact stored text layer by its source hash.
    #[arg(long)]
    source_hash: Option<String>,
    /// Text layer to read: original_text or derived_transcript.
    #[arg(long, value_parser = ["original_text", "derived_transcript"])]
    coordinate: Option<String>,
    /// Unicode codepoint offset into the exact saved text layer.
    #[arg(long)]
    offset: Option<u64>,
    /// Maximum Unicode codepoints to return.
    #[arg(long, visible_alias = "max-chars")]
    length: Option<u64>,
    /// Return source metadata without any source text.
    #[arg(long)]
    #[serde(skip_serializing_if = "is_false")]
    metadata_only: bool,
    /// JSON array of up to 20 exact references for a batched read.
    #[arg(long, value_parser = json_flag)]
    requests: Option<Value>,
}

#[derive(Args, Serialize)]
pub(crate) struct OnDateArgs {
    #[command(flatten)]
    #[serde(skip)]
    input: AgentInput,
    #[command(flatten)]
    #[serde(flatten)]
    fields: SearchFields,
    /// One calendar date (YYYY-MM-DD) resolved in --timezone.
    #[arg(long)]
    date: Option<String>,
    /// Inclusive start date (YYYY-MM-DD) resolved in --timezone.
    #[arg(long)]
    start_date: Option<String>,
    /// Inclusive end date (YYYY-MM-DD) resolved in --timezone.
    #[arg(long)]
    end_date: Option<String>,
    /// IANA timezone for calendar dates (for example Asia/Shanghai).
    #[arg(long)]
    timezone: Option<String>,
    /// Timestamp field matched in the calendar window (default captured_at).
    #[arg(long, value_parser = ["captured_at", "created_at", "updated_at"])]
    field: Option<String>,
}

#[derive(Args, Serialize)]
pub(crate) struct RelatedArgs {
    #[command(flatten)]
    #[serde(skip)]
    input: AgentInput,
    #[command(flatten)]
    #[serde(flatten)]
    fields: SearchFields,
    /// JSON array of 1-20 exact seed references (record_id and version).
    #[arg(long, value_parser = json_flag)]
    seeds: Option<Value>,
    /// JSON array of up to 10 explicit query expansion terms.
    #[arg(long, value_parser = json_flag)]
    expansions: Option<Value>,
}

#[derive(Args, Serialize)]
pub(crate) struct TermsArgs {
    #[command(flatten)]
    #[serde(skip)]
    input: AgentInput,
    /// JSON array of 1-20 exact references (record_id and version) to analyze.
    #[arg(long, value_parser = json_flag)]
    refs: Option<Value>,
    /// Maximum terms to return (1-20).
    #[arg(long)]
    max_terms: Option<u64>,
    /// Optional language hint for term extraction.
    #[arg(long)]
    language: Option<String>,
}

#[derive(Args, Serialize)]
pub(crate) struct StatsArgs {
    #[command(flatten)]
    #[serde(skip)]
    input: AgentInput,
    #[command(flatten)]
    #[serde(flatten)]
    filters: Filters,
}

#[derive(Args, Serialize)]
pub(crate) struct BrowseArgs {
    #[command(flatten)]
    #[serde(skip)]
    input: AgentInput,
    #[command(flatten)]
    #[serde(flatten)]
    filters: Filters,
    #[command(flatten)]
    #[serde(flatten)]
    page: Page,
}

#[derive(Args)]
#[command(args_conflicts_with_subcommands = true)]
pub(crate) struct ContextArgs {
    #[command(subcommand)]
    command: Option<ContextCommand>,
    #[command(flatten)]
    get: ContextGetArgs,
}

#[derive(Subcommand)]
enum ContextCommand {
    /// Discover one page and build a transient context pack.
    Get(ContextGetArgs),
    /// Build a context pack from exact references.
    Build(ContextBuildArgs),
}

#[derive(Args, Serialize)]
struct ContextGetArgs {
    /// Search terms. Quote multiple words, or supply --query explicitly.
    #[arg(conflicts_with = "query")]
    #[serde(skip)]
    topic: Option<String>,
    /// Emit a quoted Markdown context packet instead of the JSON envelope.
    #[arg(long, value_parser=["json","markdown"], default_value="json")]
    #[serde(skip)]
    format: String,
    #[command(flatten)]
    #[serde(skip)]
    input: AgentInput,
    #[command(flatten)]
    #[serde(flatten)]
    fields: SearchFields,
    /// Short task description used to prioritize excerpts.
    #[arg(long)]
    task: Option<String>,
    /// Maximum response bytes; the service may cap the pack below this value.
    #[arg(long)]
    byte_budget: Option<u64>,
    #[serde(skip_serializing_if = "is_false")]
    /// Also include matching owner-curated Memory. Requires space:read.
    #[arg(long)]
    include_memory: bool,
    /// Follow up to this many bounded search pages before building the pack (default 1, maximum 5).
    #[arg(long, value_parser = clap::value_parser!(u8).range(1..=5))]
    pages: Option<u8>,
}

#[derive(Args, Serialize)]
struct ContextBuildArgs {
    #[command(flatten)]
    #[serde(skip)]
    input: AgentInput,
    /// JSON array of exact references (record_id and version) to build the pack from.
    #[arg(long, value_parser = json_flag)]
    refs: Option<Value>,
    /// JSON array of references to include before other selected sources.
    #[arg(long, value_parser = json_flag)]
    pinned_refs: Option<Value>,
    /// JSON array of proposed evidence groups for the context pack.
    #[arg(long, value_parser = json_flag)]
    groups: Option<Value>,
    /// Short task description used to prioritize excerpts.
    #[arg(long)]
    task: Option<String>,
    /// Maximum response bytes; the service may cap the pack below this value.
    #[arg(long)]
    byte_budget: Option<u64>,
}

#[derive(Subcommand)]
pub(crate) enum MemoryCommand {
    /// List metadata for eligible Memory.
    List(MemoryPageArgs),
    /// Match normalized literal terms in eligible Memory.
    Search(MemorySearchArgs),
    /// Read an exact Memory revision and Unicode range.
    Read(MemoryReadArgs),
}

#[derive(Args, Serialize)]
pub(crate) struct MemoryPageArgs {
    #[command(flatten)]
    #[serde(skip)]
    input: AgentInput,
    #[command(flatten)]
    #[serde(flatten)]
    page: Page,
}

#[derive(Args, Serialize)]
pub(crate) struct MemorySearchArgs {
    #[command(flatten)]
    #[serde(skip)]
    input: AgentInput,
    #[command(flatten)]
    #[serde(flatten)]
    page: Page,
    #[arg(long)]
    query: Option<String>,
}

#[derive(Args, Serialize)]
pub(crate) struct MemoryReadArgs {
    #[command(flatten)]
    #[serde(skip)]
    input: AgentInput,
    #[arg(long)]
    id: Option<String>,
    #[arg(long)]
    revision: Option<String>,
    #[arg(long)]
    offset: Option<u64>,
    #[arg(long)]
    length: Option<u64>,
}

#[derive(Subcommand)]
pub(crate) enum LibraryCommand {
    /// Manage private, versioned Library Pages.
    Pages(Box<pages::PageArgs>),
    /// Find entities and typed entries.
    Search(LibrarySearchArgs),
    /// Read an entity timeline, organization status, or correction proposal.
    Read(LibraryReadArgs),
    /// Retrieve a bounded evidence pack for a question.
    Recall(LibraryRecallArgs),
}

#[derive(Args, Serialize)]
struct OccurredDates {
    #[arg(long)]
    occurred_from: Option<String>,
    #[arg(long)]
    occurred_until: Option<String>,
}

#[derive(Args, Serialize)]
pub(crate) struct LibrarySearchArgs {
    #[command(flatten)]
    #[serde(skip)]
    input: InputArgs,
    #[command(flatten)]
    #[serde(flatten)]
    page: Page,
    #[command(flatten)]
    #[serde(flatten)]
    dates: OccurredDates,
    #[arg(long)]
    query: Option<String>,
    #[arg(long)]
    entity_type: Option<String>,
    #[arg(long)]
    entity_id: Option<String>,
    #[arg(long)]
    entry_type: Option<String>,
}

#[derive(Args, Serialize)]
pub(crate) struct LibraryReadArgs {
    #[command(flatten)]
    #[serde(skip)]
    input: InputArgs,
    #[command(flatten)]
    #[serde(flatten)]
    page: Page,
    #[arg(long, value_parser = ["entity", "record", "change"])]
    target: Option<String>,
    #[arg(long)]
    id: Option<String>,
}

#[derive(Args, Serialize)]
pub(crate) struct LibraryRecallArgs {
    #[command(flatten)]
    #[serde(skip)]
    input: InputArgs,
    #[command(flatten)]
    #[serde(flatten)]
    dates: OccurredDates,
    #[arg(long)]
    question: Option<String>,
    #[arg(long, value_parser = json_flag)]
    entity_ids: Option<Value>,
    #[arg(long, value_parser = json_flag)]
    entry_types: Option<Value>,
    /// JSON array of literal search terms for original notes.
    #[arg(long, value_parser = json_flag)]
    terms: Option<Value>,
    #[arg(long)]
    known_before: Option<String>,
    #[arg(long)]
    byte_budget: Option<u64>,
}

#[derive(Subcommand)]
pub(crate) enum AttachmentsCommand {
    /// List all originals on an exact note version.
    List(AttachmentListArgs),
    /// Download one digest-verified original to a new local file.
    Download(AttachmentDownloadArgs),
}

#[derive(Args, Serialize)]
pub(crate) struct AttachmentListArgs {
    #[command(flatten)]
    #[serde(skip)]
    input: InputArgs,
    #[arg(long, visible_alias = "id")]
    record_id: Option<String>,
    #[arg(long)]
    version: Option<u64>,
}

#[derive(Args, Serialize)]
pub(crate) struct AttachmentDownloadArgs {
    #[command(flatten)]
    #[serde(flatten)]
    exact: AttachmentListArgs,
    #[arg(long)]
    asset_id: Option<String>,
    #[arg(long)]
    output: Option<String>,
}

impl ContextGetArgs {
    fn prepare(mut self) -> Result<Request, Failure> {
        if let Some(topic) = self.topic.take() {
            self.fields.query = Some(topic);
        }
        if let Some(since) = self.fields.filters.since.as_deref()
            && let Some(days) = since.strip_suffix('d')
        {
            let days = days
                .parse::<i64>()
                .ok()
                .filter(|n| (1..=36500).contains(n))
                .ok_or_else(|| Failure::input("Use a timestamp or a duration such as 7d."))?;
            if self.fields.page.cursor.is_some() {
                return Err(Failure::input(
                    "Use the absolute start time from the first result's search.recovery.input when continuing.",
                ));
            }
            let start = DateTime::<Utc>::from(SystemTime::now()) - chrono::Duration::days(days);
            self.fields.filters.since = Some(start.to_rfc3339_opts(SecondsFormat::Millis, true));
        }
        self.input.prepare("context get", &self)
    }
}

impl KnowledgeCommand {
    pub(crate) fn markdown(&self) -> bool {
        if let Self::Context(args) = self {
            return match &args.command {
                Some(ContextCommand::Get(get)) => get.format == "markdown",
                None => args.get.format == "markdown",
                _ => false,
            };
        }
        false
    }

    pub fn execute(self, connection: Connection) -> Result<Value, Failure> {
        let prepared = match self {
            Self::Search(args) => args.input.prepare("search", &args),
            Self::Read(args) => args.input.prepare("read", &args),
            Self::OnDate(args) => args.input.prepare("on-date", &args),
            Self::Related(args) => args.input.prepare("related", &args),
            Self::Terms(args) => args.input.prepare("terms", &args),
            Self::Stats(args) => args.input.prepare("stats", &args),
            Self::Context(args) => match args.command {
                Some(ContextCommand::Build(args)) => args.input.prepare("context build", &args),
                Some(ContextCommand::Get(args)) => args.prepare(),
                None => args.get.prepare(),
            },
            Self::Memory { command } => match command {
                MemoryCommand::List(args) => args.input.prepare("memory list", &args),
                MemoryCommand::Search(args) => args.input.prepare("memory search", &args),
                MemoryCommand::Read(args) => args.input.prepare("memory read", &args),
            },
            Self::Library { command } => match command {
                LibraryCommand::Pages(args) => return args.execute(connection),
                LibraryCommand::Search(args) => args.input.prepare("library search", None, &args),
                LibraryCommand::Read(args) => args.input.prepare("library read", None, &args),
                LibraryCommand::Recall(args) => args.input.prepare("library recall", None, &args),
            },
            Self::Attachments { command } => match command {
                AttachmentsCommand::List(args) => {
                    args.input.prepare("attachments list", None, &args)
                }
                AttachmentsCommand::Download(args) => {
                    args.exact
                        .input
                        .prepare("attachments download", None, &args)
                }
            },
        }?;
        prepared.execute(connection)
    }
}

impl BrowseArgs {
    pub fn execute(self, connection: Connection) -> Result<Value, Failure> {
        self.input
            .prepare("notes browse", &self)?
            .execute(connection)
    }
}

struct Request {
    command: &'static str,
    agent: Option<String>,
    args: Value,
}

impl AgentInput {
    fn prepare(&self, command: &'static str, flags: &impl Serialize) -> Result<Request, Failure> {
        self.source.prepare(command, self.agent.as_deref(), flags)
    }
}

impl InputArgs {
    fn prepare(
        &self,
        command: &'static str,
        agent: Option<&str>,
        flags: &impl Serialize,
    ) -> Result<Request, Failure> {
        let mut arguments = serde_json::to_value(flags).map_err(|_| invalid())?;
        let arguments = arguments.as_object_mut().ok_or_else(invalid)?;
        arguments.retain(|_, value| !value.is_null());
        if (self.input.is_some() || self.input_stdin) && !arguments.is_empty() {
            return Err(Failure::input(
                "Use either --input or --input-stdin, or command flags, not both.",
            ));
        }
        let mut arguments = match (&self.input, self.input_stdin) {
            (Some(raw), _) => parse_input(raw.as_bytes())?,
            (None, true) => {
                let mut raw = Vec::new();
                io::stdin()
                    .lock()
                    .take(65_537)
                    .read_to_end(&mut raw)
                    .map_err(|_| invalid())?;
                parse_input(&raw)?
            }
            (None, false) => {
                fold_filters(arguments)?;
                std::mem::take(arguments)
            }
        };
        // The Agent selector is transport metadata. It never enters a tool's arguments.
        if let Some(agent) = agent {
            if arguments
                .get("agent")
                .is_some_and(|value| value.as_str() != Some(agent))
            {
                return Err(invalid());
            }
            arguments.insert("agent".into(), json!(agent));
        }
        let definition = definition(command);
        if command.starts_with("library ") {
            trim_library(&mut arguments);
        }
        let mut args = Value::Object(arguments);
        validate(&definition["input_schema"], &mut args)?;
        let agent = args
            .as_object_mut()
            .and_then(|args| args.shift_remove("agent"))
            .map(|value| {
                let agent = value.as_str().ok_or_else(invalid)?;
                if !agent.eq_ignore_ascii_case("tormie") && !is_uuid(agent) {
                    return Err(invalid());
                }
                Ok(agent.to_owned())
            })
            .transpose()?;
        if command == "read" {
            let has_record_id = |reference: &Value| {
                reference["record_id"]
                    .as_str()
                    .is_some_and(|id| !id.is_empty())
            };
            if let Some(requests) = args["requests"].as_array() {
                if args
                    .as_object()
                    .unwrap()
                    .keys()
                    .any(|key| key != "requests" && key != "metadata_only")
                {
                    return Err(Failure::input(
                        "Use either `requests` or one exact reference with `record_id` and `version`, not both.",
                    ));
                }
                if !requests.iter().all(has_record_id) {
                    return Err(Failure::input(
                        "Each `requests` item must contain `record_id`.",
                    ));
                }
            } else if !has_record_id(&args) || args.get("version").is_none() {
                return Err(Failure::input(
                    "Supply `record_id` and `version` for one read, or `requests` for a batch.",
                ));
            }
        }
        Ok(Request {
            command,
            agent,
            args,
        })
    }
}

fn fold_filters(args: &mut Map<String, Value>) -> Result<(), Failure> {
    let tag = args.shift_remove("tag");
    let since = args.shift_remove("since");
    let until = args.shift_remove("until");
    if tag.is_none() && since.is_none() && until.is_none() {
        return Ok(());
    }
    let mut filters = Map::new();
    if let Some(tag) = tag {
        filters.insert("tags".into(), json!([tag]));
    }
    let dates = [("gte", since), ("lt", until)]
        .into_iter()
        .filter_map(|(key, value)| value.map(|value| (key.to_string(), value)))
        .collect::<Map<_, _>>();
    if !dates.is_empty() {
        filters.insert("captured_at".into(), Value::Object(dates));
    }
    if args
        .insert("filters".into(), Value::Object(filters))
        .is_some()
    {
        return Err(invalid());
    }
    Ok(())
}

fn trim_library(args: &mut Map<String, Value>) {
    for key in ["query", "entity_type", "entry_type", "question"] {
        if let Some(value) = args.get_mut(key) {
            trim(value);
        }
    }
    for key in ["entry_types", "terms"] {
        if let Some(values) = args.get_mut(key).and_then(Value::as_array_mut) {
            values.iter_mut().for_each(trim);
        }
    }
}

fn trim(value: &mut Value) {
    if let Some(text) = value.as_str() {
        *value = Value::String(text.trim().to_owned());
    }
}

fn parse_input(raw: &[u8]) -> Result<Map<String, Value>, Failure> {
    if raw.len() > 65_536 {
        return Err(Failure::input("The JSON input exceeds 64 KiB."));
    }
    match serde_json::from_slice::<Value>(raw) {
        Ok(Value::Object(object)) => Ok(object),
        Ok(_) => Err(Failure::input("The JSON input must be one object.")),
        Err(error) => Err(Failure::input(format!(
            "Invalid JSON input: {} at line {} column {}.",
            match error.classify() {
                serde_json::error::Category::Io => "I/O error",
                serde_json::error::Category::Syntax => "syntax error",
                serde_json::error::Category::Data => "data error",
                serde_json::error::Category::Eof => "unexpected end of input",
            },
            error.line(),
            error.column()
        ))),
    }
}

fn json_flag(raw: &str) -> Result<Value, &'static str> {
    if raw.len() > 65_536 {
        return Err("Use a bounded JSON value.");
    }
    let value = serde_json::from_str::<Value>(raw).map_err(|_| "Use a JSON object or array.")?;
    if value.is_object() || value.is_array() {
        Ok(value)
    } else {
        Err("Use a JSON object or array.")
    }
}

fn is_false(flag: &bool) -> bool {
    !flag
}

fn is_uuid(value: &str) -> bool {
    value.len() == 36
        && Uuid::try_parse(value).is_ok_and(|uuid| {
            uuid.get_variant() == Variant::RFC4122 && (1..=8).contains(&uuid.get_version_num())
        })
}

fn invalid() -> Failure {
    Failure::input("Supply documented knowledge arguments or one bounded JSON object.")
}

fn reference_identity(reference: &Value) -> String {
    let text = |key: &str| reference.get(key).and_then(Value::as_str).unwrap_or_default();
    let version = reference
        .get("version")
        .and_then(Value::as_u64)
        .unwrap_or_default();
    format!(
        "{}|{}|{}|{}",
        text("record_id"),
        version,
        text("source_hash"),
        text("coordinate")
    )
}

fn validate(schema: &Value, value: &mut Value) -> Result<(), Failure> {
    validate_at(schema, value, "")
}

fn field_label(path: &str) -> String {
    if path.is_empty() {
        "The input".to_owned()
    } else {
        format!("Field `{path}`")
    }
}

fn validate_at(schema: &Value, value: &mut Value, path: &str) -> Result<(), Failure> {
    let label = field_label(path);
    if let Some(values) = schema["enum"].as_array()
        && !values.contains(value)
    {
        let allowed: Vec<_> = values.iter().filter_map(Value::as_str).collect();
        return Err(Failure::input(format!(
            "{label} must be one of: {}.",
            allowed.join(", ")
        )));
    }
    if let Some(types) = schema["type"].as_array() {
        if value.is_null() && types.contains(&json!("null")) {
            return Ok(());
        }
        if !value.is_string() || !types.contains(&json!("string")) {
            return Err(Failure::input(format!(
                "{label} must be a string{}.",
                if types.contains(&json!("null")) { " or null" } else { "" }
            )));
        }
    }
    let size = match schema["type"].as_str() {
        Some("object") => {
            let object = value
                .as_object_mut()
                .ok_or_else(|| Failure::input(format!("{label} must be an object.")))?;
            if let Some(required) = schema["required"].as_array()
                && let Some(missing) = required
                    .iter()
                    .filter_map(Value::as_str)
                    .find(|key| !object.contains_key(*key))
            {
                let child = if path.is_empty() {
                    missing.to_owned()
                } else {
                    format!("{path}.{missing}")
                };
                return Err(Failure::input(format!(
                    "Missing required field `{child}`."
                )));
            }
            if let Some(minimum) = schema["minProperties"].as_u64()
                && object.len() < minimum as usize
            {
                return Err(Failure::input(format!(
                    "{label} must contain at least {minimum} properties."
                )));
            }
            for (key, field) in object.iter_mut() {
                let child = if path.is_empty() {
                    key.clone()
                } else {
                    format!("{path}.{key}")
                };
                if let Some(property) = schema["properties"].get(key) {
                    validate_at(property, field, &child)?;
                } else if schema["additionalProperties"] == false {
                    return Err(Failure::input(if path.is_empty() {
                        "The input contains an undocumented field.".to_owned()
                    } else {
                        format!("Field `{path}` contains an undocumented field.")
                    }));
                }
            }
            return Ok(());
        }
        Some("integer") => {
            let number = value
                .as_u64()
                .or_else(|| {
                    let number = value.as_f64()?;
                    (number >= 0.0 && number.fract() == 0.0 && number <= SAFE_INTEGER as f64)
                        .then_some(number as u64)
                })
                .ok_or_else(|| Failure::input(format!("{label} must be an integer.")))?;
            let minimum = schema["minimum"].as_u64().unwrap_or(0);
            let maximum = schema["maximum"].as_u64().unwrap_or(SAFE_INTEGER);
            if number < minimum || number > maximum {
                return Err(Failure::input(format!(
                    "{label} must be an integer from {minimum} to {maximum}."
                )));
            }
            *value = json!(number);
            return Ok(());
        }
        Some("array") => {
            let array = value
                .as_array_mut()
                .ok_or_else(|| Failure::input(format!("{label} must be an array.")))?;
            for (index, item) in array.iter_mut().enumerate() {
                validate_at(&schema["items"], item, &format!("{path}[{index}]"))?;
            }
            (array.len(), "minItems", "maxItems")
        }
        Some("string") => {
            let text = value
                .as_str()
                .ok_or_else(|| Failure::input(format!("{label} must be a string.")))?;
            let format = schema["format"].as_str();
            let valid = match format {
                Some("date-time") => {
                    text.as_bytes().get(10) == Some(&b'T')
                        && !text.ends_with('z')
                        && DateTime::parse_from_rfc3339(text).is_ok()
                }
                Some("uuid") => {
                    is_uuid(text)
                        || matches!(
                            text,
                            "00000000-0000-0000-0000-000000000000"
                                | "ffffffff-ffff-ffff-ffff-ffffffffffff"
                        )
                }
                _ if schema.get("pattern").is_some() => is_uuid(text),
                _ => true,
            };
            if !valid {
                let expected = match format {
                    Some("date-time") => "an ISO 8601 timestamp with an explicit offset",
                    _ => "a UUID",
                };
                return Err(Failure::input(format!("{label} must be {expected}.")));
            }
            (text.chars().count(), "minLength", "maxLength")
        }
        Some("boolean") if !value.is_boolean() => {
            return Err(Failure::input(format!("{label} must be a boolean.")));
        }
        _ => return Ok(()),
    };
    if size.0 < schema[size.1].as_u64().unwrap_or(0) as usize {
        let minimum = schema[size.1].as_u64().unwrap_or(0);
        return Err(Failure::input(if size.1 == "minItems" {
            format!(
                "{label} must contain at least {minimum} {}.",
                if minimum == 1 { "item" } else { "items" }
            )
        } else {
            format!("{label} must be at least {minimum} characters long.")
        }));
    }
    if let Some(maximum) = schema[size.2].as_u64()
        && size.0 > maximum as usize
    {
        return Err(Failure::input(if size.2 == "maxItems" {
            format!(
                "{label} must contain at most {maximum} {}.",
                if maximum == 1 { "item" } else { "items" }
            )
        } else {
            format!("{label} must be at most {maximum} characters long.")
        }));
    }
    Ok(())
}

static CATALOG: LazyLock<Vec<Value>> = LazyLock::new(|| {
    let embedded: Value = serde_json::from_str(include_str!("knowledge/catalog.json"))
        .expect("static knowledge catalog");
    let mut commands = embedded["commands"]
        .as_array()
        .expect("static command list")
        .clone();
    for command in &mut commands {
        if command["input_schema"]["properties"]["filters"]
            .get("$ref")
            .is_some()
        {
            command["input_schema"]["properties"]["filters"] = embedded["filter"].clone();
        }
    }
    commands
});

fn definition(command: &str) -> &'static Value {
    CATALOG
        .iter()
        .find(|entry| entry["command"] == command)
        .expect("known knowledge command")
}

pub(crate) fn catalog() -> Vec<Value> {
    CATALOG.clone()
}

impl Request {
    fn execute(self, connection: Connection) -> Result<Value, Failure> {
        let api = connection.connect(false)?;
        let beta = api.has_scope(SOURCE_GRANT);
        if beta {
            if self.agent.is_some()
                || !matches!(self.command, "search" | "read")
                || api.session()["token"]["scopes"] != json!([SOURCE_GRANT])
            {
                let required: Vec<&str> = definition(self.command)["required_scopes"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .filter_map(Value::as_str)
                    .collect();
                let missing: Vec<String> = required
                    .iter()
                    .filter(|scope| !api.has_scope(scope))
                    .map(|scope| (*scope).to_owned())
                    .collect();
                return Err(Failure::operational(
                    "scope_denied",
                    403,
                    "This grant permits only direct note search and exact text reads.",
                )
                .scopes(missing, api.granted_scopes()));
            }
            if self.command == "read" {
                let has_valid_id = |value: &Value| value["record_id"].as_str().is_some_and(is_uuid);
                if !self.args["requests"].as_array().map_or_else(
                    || has_valid_id(&self.args),
                    |requests| requests.iter().all(has_valid_id),
                ) {
                    return Err(invalid());
                }
            }
        } else {
            let required: Vec<&str> = definition(self.command)["required_scopes"]
                .as_array()
                .unwrap()
                .iter()
                .filter_map(Value::as_str)
                .collect();
            api.check_scopes(&required)?;
        }
        if self.args["include_memory"] == true {
            api.check_scope(SPACE_READ)?;
        }
        if self.command.starts_with("attachments ") {
            if !api.has_scope(RECORDS_READ) {
                return Err(Failure::operational(
                    "api_token_required",
                    403,
                    "Use an authorized scoped API token to read original attachments.",
                ));
            }
            let result = attachments::execute(&api, &self.args)?;
            api.emit_notice();
            return Ok(result);
        }
        let capabilities = api.capabilities()?;
        let capabilities = &capabilities;
        let agent = self.agent.as_deref();
        let result = if self.command.starts_with("library ") {
            require_capability(
                capabilities,
                "shared_library",
                "Use a service that supports shared Library.",
            )?;
            read_library(&api, self.command, &self.args)?
        } else if let Some(mode) = self.command.strip_prefix("memory ") {
            require_capability(
                capabilities,
                "agent_space",
                "Use a service that supports curated Memory.",
            )?;
            memory::execute(&api, mode, agent, &self.args)?
        } else {
            if beta {
                require_capability(
                    capabilities,
                    "cli_knowledge_read",
                    "Use a service that supports the dedicated CLI grant.",
                )?;
            } else {
                require_capability(
                    capabilities,
                    "card_tools",
                    "Inspect agent status and use a service supporting shared card tools.",
                )?;
            }
            if self.command == "context get" {
                if self.args["include_memory"] == true {
                    require_capability(
                        capabilities,
                        "agent_space",
                        "Use a service that supports curated Memory.",
                    )?;
                }
                context_get(&api, agent, self.args)?
            } else {
                let tool = definition(self.command)["tool"].as_str().unwrap();
                card_call(&api, tool, &self.args, agent, beta)?
            }
        };
        api.emit_notice();
        Ok(result)
    }
}

fn require_capability(capabilities: &Value, key: &str, action: &str) -> Result<(), Failure> {
    if capabilities[key] == true {
        Ok(())
    } else {
        Err(Failure::operational("capability_unavailable", 503, action))
    }
}

fn card_call(
    api: &Api,
    tool: &str,
    args: &Value,
    agent: Option<&str>,
    beta: bool,
) -> Result<Value, Failure> {
    let path = agent
        .map(|agent| format!("/agents/{agent}/card-tools/call"))
        .unwrap_or_else(|| "/card-tools/call".to_owned());
    let mut body = json!({"name": tool, "arguments": args});
    if agent.is_none() && api.session()["token"]["kind"] != "api" {
        body["scope"] = json!({"kind": "library"});
    }
    let started = std::time::Instant::now();
    let response = api.post(&path, &body, None);
    crate::api::timing("card_call", started, response.is_ok());
    let result = match response {
        Ok(response) => response
            .get("result")
            .filter(|result| result.is_object())
            .cloned()
            .ok_or_else(invalid_result)?,
        Err(error)
            if tool == "tormie_notes_stats"
                && agent.is_none()
                && args.as_object().is_some_and(|args| args.keys().all(|key| key == "filters"))
                && args
                    .get("filters")
                    .is_none_or(|filters| filters.as_object().is_some_and(Map::is_empty))
                && error.http_status == 400
                && error.code == "invalid_card_tool" =>
        {
            return compatible_count(api);
        }
        Err(error) => return Err(error),
    };
    if beta && json_len(&result) > 10_000 {
        return Err(invalid_result());
    }
    Ok(result)
}

fn compatible_count(api: &Api) -> Result<Value, Failure> {
    let page = api.get("/records", &[("limit", "1")])?;
    let invalid = || {
        Failure::operational(
            "invalid_stats_response",
            502,
            "Check that the service supplies a valid record total.",
        )
    };
    let count = page["total"]
        .as_u64()
        .filter(|count| *count <= SAFE_INTEGER)
        .ok_or_else(invalid)?;
    let records = page["records"].as_array().ok_or_else(invalid)?;
    if records.len() != count.min(1) as usize
        || page["next_cursor"]
            .as_str()
            .is_some_and(|cursor| !cursor.is_empty() && count <= records.len() as u64)
    {
        return Err(invalid());
    }
    let as_of = page["server_time"]
        .as_str()
        .filter(|time| DateTime::parse_from_rfc3339(time).is_ok())
        .map(str::to_owned)
        .unwrap_or_else(|| {
            DateTime::<Utc>::from(SystemTime::now()).to_rfc3339_opts(SecondsFormat::Millis, true)
        });
    Ok(json!({
        "count": count, "scope": "library", "as_of": as_of, "filters": {},
        "provenance": {"kind": "service_total_compatibility", "endpoint": "records?limit=1"}
    }))
}

fn context_get(api: &Api, agent: Option<&str>, mut args: Value) -> Result<Value, Failure> {
    let options = args.as_object_mut().unwrap();
    let include_memory = options
        .shift_remove("include_memory")
        .is_some_and(|value| value == true);
    let byte_budget = options
        .shift_remove("byte_budget")
        .and_then(|value| value.as_u64())
        .unwrap_or(12_000) as usize;
    let task = options.shift_remove("task").unwrap_or_else(|| json!(""));
    let pages = options
        .shift_remove("pages")
        .and_then(|value| value.as_u64())
        .unwrap_or(1)
        .clamp(1, 5) as usize;
    let mut recovery_input = args.clone();
    if let Some(agent) = agent {
        recovery_input["agent"] = json!(agent);
    }
    let minimal = json!({
        "schema_version": 1, "kind": "tormie_context", "context": {},
        "search": {
            "coverage": {}, "next_cursor": null,
            "pages_fetched": pages, "requested_pages": pages,
            "stop_reason": "reference_limit",
            "refs_collected": 0, "refs_submitted": 0, "truncated_refs": true,
            "recovery": {
                "command": "search",
                "argv": ["search", "--base-url", api.origin(), "--expected-user-id", api.session()["user"]["id"], "--input-stdin"],
                "input": recovery_input,
                "cursor_replay": "walk_next_cursor"
            },
            "effective_mode": null, "semantic_available": null
        },
        "byte_budget": byte_budget,
        "known_gaps": ["Recovery cursors were omitted to stay within the byte budget; replay pages by starting from search.recovery.input and following each page's next_cursor for search.pages_fetched pages."]
    });
    if json_len(&minimal) + 512 >= byte_budget {
        return Err(Failure::operational(
            "output_budget_exceeded",
            413,
            "Increase --byte-budget so recovery.input and the response envelope fit, or reduce the query or task size.",
        ));
    }
    let mut search_args = args.clone();
    let mut refs: Vec<Value> = Vec::new();
    let mut seen = std::collections::HashSet::new();
    let mut pages_fetched = 0usize;
    let mut page_cursors: Vec<Value> = Vec::new();
    let (found, truncated_refs, stop_reason) = loop {
        // The first page always replays recovery.input unchanged, including
        // any caller-supplied cursor. Store only subsequent cursor overrides.
        page_cursors.push(if pages_fetched == 0 {
            Value::Null
        } else {
            search_args["cursor"].clone()
        });
        let page = card_call(api, "tormie_notes_search", &search_args, agent, false)?;
        for item in page["items"].as_array().ok_or_else(invalid_result)? {
            let reference = item
                .get("ref")
                .filter(|reference| reference.is_object())
                .ok_or_else(invalid_result)?;
            if seen.insert(reference_identity(reference)) {
                refs.push(reference.clone());
            }
        }
        pages_fetched += 1;
        let cursor = page["next_cursor"]
            .as_str()
            .filter(|cursor| !cursor.is_empty())
            .map(str::to_owned);
        if refs.len() > MAX_CONTEXT_REFS {
            break (page, true, "reference_limit");
        }
        if pages_fetched >= pages {
            break (
                page,
                false,
                if cursor.is_some() { "page_limit" } else { "exhaustive" },
            );
        }
        if cursor.is_none() {
            break (page, false, "exhaustive");
        }
        if refs.len() >= MAX_CONTEXT_REFS {
            break (page, false, "reference_limit");
        }
        search_args
            .as_object_mut()
            .unwrap()
            .insert("cursor".into(), json!(cursor.unwrap()));
    };
    let refs_collected = refs.len();
    let refs_submitted = refs_collected.min(MAX_CONTEXT_REFS);
    refs.truncate(refs_submitted);
    if let Some(agent) = agent {
        args["agent"] = json!(agent);
    }
    let mut result = json!({
        "schema_version": 1, "kind": "tormie_context", "context": {},
        "search": {
            "coverage": found["coverage"], "next_cursor": found["next_cursor"],
            "pages_fetched": pages_fetched, "requested_pages": pages,
            "stop_reason": stop_reason,
            "refs_collected": refs_collected, "refs_submitted": refs_submitted,
            "truncated_refs": truncated_refs,
            "recovery": {
                "command": "search",
                "argv": ["search", "--base-url", api.origin(), "--expected-user-id", api.session()["user"]["id"], "--input-stdin"],
                "input": args,
                "cursors": page_cursors
            },
            "effective_mode": found["effective_mode"], "semantic_available": found["semantic_available"]
        },
        "byte_budget": byte_budget,
        "known_gaps": [
            if pages_fetched == 1 { "One bounded search page; previews are partial evidence.".to_owned() }
            else { format!("{pages_fetched} bounded search pages; previews are partial evidence.") },
            "Attachments are not read.".to_owned()
        ]
    });
    if stop_reason == "reference_limit" {
        result["known_gaps"].as_array_mut().unwrap().push(json!(if refs_collected > refs_submitted {
            format!("Submitted the first {refs_submitted} of {refs_collected} references to stay within the {MAX_CONTEXT_REFS}-reference context build limit; inspect context.coverage for what entered the pack and use search.recovery to replay later pages.")
        } else {
            format!("Stopped at the {MAX_CONTEXT_REFS}-reference context build limit before all requested pages; inspect context.coverage and use search.recovery to replay later pages.")
        }));
    }
    if found["next_cursor"].as_str().is_some_and(|cursor| !cursor.is_empty()) {
        result["known_gaps"].as_array_mut().unwrap().push(json!(
            "More search pages remain; continue with the returned cursor or rerun with a higher --pages (maximum 5)."
        ));
    }
    // Reserve the actual envelope and the writer's trailing newline. A
    // multi-page response may still switch to cursor replay below.
    // Even an empty Memory layer carries provenance and coverage. Leave
    // space for that metadata and the restart hint if its items are omitted.
    let memory_reserve = if include_memory { 512 } else { 0 };
    let envelope = json_len(&result) - json_len(&json!({})) + 1;
    let available = byte_budget.saturating_sub(envelope + memory_reserve);
    result["context"] = card_call(
        api,
        "tormie_context_build",
        &json!({
            "task": task, "refs": refs, "byte_budget": available.clamp(512, 4000)
        }),
        agent,
        false,
    )?;
    if include_memory {
        result["memory"] = memory::execute(api, "search", agent, &json!({"limit":8}))?;
        while json_len(&result) >= byte_budget {
            let items = result["memory"]["items"].as_array_mut().unwrap();
            if items.pop().is_none() {
                break;
            }
            result["memory"]["coverage"]["returned"] = json!(items.len());
            if result["memory"]["restart_required"] != true {
                result["known_gaps"].as_array_mut().unwrap().push(json!(
                    "Memory omitted for the total byte budget; run memory list/search separately."
                ));
            }
            result["memory"]["truncated"] = json!(true);
            result["memory"]["restart_required"] = json!(true);
            result["memory"]
                .as_object_mut()
                .unwrap()
                .shift_remove("next_cursor");
        }
    }
    if json_len(&result) >= byte_budget
        && result["search"]["recovery"]["cursors"]
            .as_array()
            .is_some_and(|cursors| cursors.len() > 1)
    {
        result["search"]["recovery"]
            .as_object_mut()
            .unwrap()
            .shift_remove("cursors");
        result["search"]["recovery"]["cursor_replay"] = json!("walk_next_cursor");
        result["known_gaps"].as_array_mut().unwrap().push(json!(
            "Recovery cursors were omitted to stay within the byte budget; replay pages by starting from search.recovery.input and following each page's next_cursor for search.pages_fetched pages."
        ));
    }
    // The JSON writer appends one newline.
    if json_len(&result) >= byte_budget {
        return Err(Failure::operational(
            "output_budget_exceeded",
            413,
            "Increase --byte-budget or reduce --limit.",
        ));
    }
    Ok(result)
}

fn read_library(api: &Api, command: &str, args: &Value) -> Result<Value, Failure> {
    match command {
        "library search" => api.post("/library/search", args, None),
        "library recall" => api.post("/library/recall", args, None),
        "library read" => {
            let id = args["id"].as_str().unwrap();
            match args["target"].as_str().unwrap() {
                "record" => api.get(&format!("/library/records/{id}/organization"), &[]),
                "change" => api.get(&format!("/library/changes/{id}"), &[]),
                _ => {
                    let limit = args["limit"].as_u64().map(|limit| limit.to_string());
                    let query = [
                        ("limit", limit.as_deref()),
                        ("cursor", args["cursor"].as_str()),
                    ]
                    .into_iter()
                    .filter_map(|(key, value)| value.map(|value| (key, value)))
                    .collect::<Vec<_>>();
                    api.get(&format!("/library/entities/{id}"), &query)
                }
            }
        }
        _ => unreachable!(),
    }
}

fn json_len(value: &Value) -> usize {
    serde_json::to_vec(value)
        .expect("serialize JSON value")
        .len()
}

fn invalid_result() -> Failure {
    Failure::operational(
        "invalid_result",
        502,
        "Check the service and retry the exact source request.",
    )
}
