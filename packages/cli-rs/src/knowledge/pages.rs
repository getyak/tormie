use super::*;
use std::path::PathBuf;

// Keep the executable offline. The parity test checks this snapshot against
// the same Zod objects that the API and agent tools use.
static ACTIONS: LazyLock<Value> = LazyLock::new(|| {
    serde_json::from_str(include_str!("pages.json")).expect("embedded Space actions")
});

pub(crate) fn input_schema(action: &str) -> Value {
    ACTIONS[action]["input_schema"].clone()
}

pub(crate) fn catalog() -> Vec<Value> {
    ACTIONS
        .as_object()
        .unwrap()
        .iter()
        .map(|(action, value)| {
            let mut row = value.clone();
            row.as_object_mut().unwrap().remove("input_schema");
            let write = row["effect"] == "write";
            row["command"] = json!(format!("library pages {action}"));
            row["aliases"] = json!([format!("space {action}")]);
            row["capability"] = json!("library_pages");
            row["stdin"] = json!("json");
            row["example"] = json!(format!(
                "tormie space {action} --input-stdin{}",
                if write { " --key KEY" } else { "" }
            ));
            if write {
                row["required_flags"] = json!(["--key"]);
                row["idempotency"] =
                    json!("Keep the same key only for retries of identical input.");
            }
            row
        })
        .collect()
}

#[derive(Args)]
#[command(
    after_help = "Examples\n  tormie space list --limit 5\n  tormie space read --id UUID --length 0\n  tormie space create --title Walks --file walks.html --key KEY\n  tormie space update --id UUID --expected-revision 1 --pinned true --key KEY\n\nUse tormie schema space ACTION for the exact input and required access."
)]
pub(crate) struct PageArgs {
    #[command(subcommand)]
    action: Action,
    // Older versions accepted these options before the action. Keep the
    // two locations distinct so clap cannot silently replace a write key.
    #[command(flatten)]
    before: Upload,
}

#[derive(Args, Default)]
struct Source {
    /// JSON object of action fields. Each field can be supplied only once.
    #[arg(long, conflicts_with = "input_stdin")]
    input: Option<String>,
    /// Read one JSON object from stdin. Prefer this for private content.
    #[arg(long, conflicts_with = "token_stdin")]
    input_stdin: bool,
}

#[derive(Args, Default)]
struct Write {
    #[command(flatten)]
    source: Source,
    /// Required for writes. Reuse only to retry identical input.
    #[arg(long, visible_alias = "idempotency-key")]
    key: Option<String>,
}

#[derive(Args, Default)]
struct Upload {
    #[command(flatten)]
    write: Write,
    /// Create or update from an HTML file, JSON block array or static Space folder.
    #[arg(long)]
    file: Option<PathBuf>,
    /// Name a new Space or rename an existing one.
    #[arg(long)]
    title: Option<String>,
}

fn once<T>(before: Option<T>, after: Option<T>) -> Result<Option<T>, Failure> {
    match (before, after) {
        (Some(_), Some(_)) => Err(invalid_page()),
        (a, b) => Ok(a.or(b)),
    }
}

#[derive(Args, Serialize)]
struct Target {
    /// Space UUID from list.
    #[arg(long)]
    id: Option<String>,
    /// Current revision from read. Required when changing an existing Space.
    #[arg(long)]
    expected_revision: Option<u64>,
}

#[derive(Args, Serialize)]
struct Window {
    /// Start at the next_offset returned by the previous request.
    #[arg(long)]
    offset: Option<u64>,
    /// Return between 1 and 10 entries.
    #[arg(long)]
    limit: Option<u64>,
}

#[derive(Subcommand, Serialize)]
#[serde(tag = "action", rename_all = "lowercase")]
enum Action {
    /// List private Spaces, optionally searching by title.
    List {
        #[command(flatten)]
        #[serde(skip)]
        source: Source,
        /// Match a title.
        #[arg(long)]
        query: Option<String>,
        /// List Spaces in Trash.
        #[arg(long)]
        #[serde(skip_serializing_if = "is_false")]
        trash: bool,
        #[command(flatten)]
        #[serde(flatten)]
        window: Window,
    },
    /// Read a revision. Use --length 0 to get the current metadata and state.
    Read {
        #[command(flatten)]
        #[serde(skip)]
        source: Source,
        /// Space UUID from list.
        #[arg(long)]
        id: Option<String>,
        /// Omit to read the latest revision.
        #[arg(long)]
        revision: Option<u64>,
        /// Continue a previous read from next_offset.
        #[arg(long)]
        offset: Option<u64>,
        /// Number of Unicode characters, up to 2,000.
        #[arg(long)]
        length: Option<u64>,
    },
    /// List saved revisions of a Space, newest first.
    History {
        #[command(flatten)]
        #[serde(skip)]
        source: Source,
        /// Space UUID from list.
        #[arg(long)]
        id: Option<String>,
        #[command(flatten)]
        #[serde(flatten)]
        window: Window,
    },
    /// Save a private Space with --title and --file, or pass JSON on stdin.
    Create {
        #[command(flatten)]
        #[serde(skip)]
        upload: Upload,
    },
    /// Rename, pin or change a Space. A find and replacement pair must match exactly once.
    Update {
        #[command(flatten)]
        #[serde(skip)]
        upload: Upload,
        #[command(flatten)]
        #[serde(flatten)]
        target: Target,
        /// Set true to pin or false to unpin.
        #[arg(long, action = clap::ArgAction::Set)]
        pinned: Option<bool>,
        #[arg(long)]
        find: Option<String>,
        #[arg(long)]
        replacement: Option<String>,
    },
    /// Save JSON data without changing the layout. Supply both current revisions.
    State {
        #[command(flatten)]
        #[serde(skip)]
        write: Write,
        #[command(flatten)]
        #[serde(flatten)]
        target: Target,
        #[arg(long)]
        expected_state_revision: Option<u64>,
        /// A JSON object of up to 2 KiB.
        #[arg(long)]
        state_json: Option<String>,
    },
    /// Move the selected Space to Trash.
    Delete {
        #[command(flatten)]
        #[serde(skip)]
        write: Write,
        #[command(flatten)]
        #[serde(flatten)]
        target: Target,
    },
    /// Restore a Space from Trash.
    Restore {
        #[command(flatten)]
        #[serde(skip)]
        write: Write,
        #[command(flatten)]
        #[serde(flatten)]
        target: Target,
    },
    /// Copy a historical layout and title into a new revision.
    Rollback {
        #[command(flatten)]
        #[serde(skip)]
        write: Write,
        #[command(flatten)]
        #[serde(flatten)]
        target: Target,
        /// Historical revision to copy.
        #[arg(long)]
        revision: Option<u64>,
    },
}

impl Action {
    fn options(self) -> Upload {
        let write = match self {
            Self::Create { upload } | Self::Update { upload, .. } => return upload,
            Self::List { source, .. }
            | Self::Read { source, .. }
            | Self::History { source, .. } => Write { source, key: None },
            Self::State { write, .. }
            | Self::Delete { write, .. }
            | Self::Restore { write, .. }
            | Self::Rollback { write, .. } => write,
        };
        Upload {
            write,
            ..Upload::default()
        }
    }
}

fn invalid_page() -> Failure {
    Failure::input(
        "Check the action fields in `tormie schema space ACTION`. Supply each field only once.",
    )
}

impl PageArgs {
    pub(crate) fn execute(self, connection: Connection) -> Result<Value, Failure> {
        let mut args = serde_json::to_value(&self.action).map_err(|_| invalid_page())?;
        let flags = args.as_object_mut().ok_or_else(invalid_page)?;
        let name = flags.remove("action").ok_or_else(invalid_page)?;
        let action = name.as_str().ok_or_else(invalid_page)?;
        let contract = ACTIONS.get(action).ok_or_else(invalid_page)?;
        let write = contract["effect"] == "write";
        let after = self.action.options();
        let key = once(self.before.write.key, after.write.key)?;
        let title = once(self.before.title, after.title)?;
        let file = once(self.before.file, after.file)?;
        let before = self.before.write.source;
        let after = after.write.source;
        if before.input_stdin && after.input_stdin {
            return Err(invalid_page());
        }
        if write != key.is_some() {
            return Err(Failure::input(
                "Use --key for Space writes only. Reuse it when retrying.",
            ));
        }
        if let Some(key) = &key {
            crate::batch::key(key)?;
        }
        let mut body: Value = match (
            once(before.input, after.input)?,
            before.input_stdin || after.input_stdin,
        ) {
            (Some(raw), false) => serde_json::from_str(&raw).map_err(|_| invalid_page())?,
            (None, true) => {
                let mut bytes = Vec::new();
                io::stdin()
                    .lock()
                    .take(12_001_025)
                    .read_to_end(&mut bytes)
                    .map_err(|_| invalid_page())?;
                if bytes.len() > 12_001_024 {
                    return Err(invalid_page());
                }
                serde_json::from_slice(&bytes).map_err(|_| invalid_page())?
            }
            (None, false) => json!({}),
            _ => return Err(invalid_page()),
        };
        let fields = body.as_object_mut().ok_or_else(invalid_page)?;
        for (key, value) in flags {
            if !value.is_null() && fields.insert(key.clone(), value.take()).is_some() {
                return Err(invalid_page());
            }
        }
        if let Some(file) = file {
            if !matches!(action, "create" | "update") {
                return Err(invalid_page());
            }
            let folder = file.is_dir();
            let data = if folder {
                let (suggestion, html) = static_space(&file)?;
                if action == "create"
                    && title.is_none()
                    && let Some(title) = suggestion
                {
                    fields.entry("title").or_insert(json!(title));
                }
                html
            } else {
                std::fs::read_to_string(&file)
                    .map_err(|_| Failure::input("Choose a readable UTF-8 page file."))?
            };
            let format = if !folder && file.extension().is_some_and(|x| x == "json") {
                "blocks"
            } else {
                "html"
            };
            if fields.insert("content".into(), json!(data)).is_some() {
                return Err(invalid_page());
            }
            fields.entry("format").or_insert(json!(format));
        }
        if let Some(title) = title
            && fields.insert("title".into(), json!(title)).is_some()
        {
            return Err(invalid_page());
        }
        validate_page(action, fields)?;
        validate(&contract["input_schema"], &mut body).map_err(|_| invalid_page())?;
        let api = connection.connect(false)?;
        for scope in contract["required_scopes"].as_array().unwrap() {
            api.check_scope(scope.as_str().unwrap())?;
        }
        require_capability(
            &api.get("/config", &[])?["capabilities"],
            "library_pages",
            "Use a service with Library Pages.",
        )?;
        let result = api.post(&format!("/library/pages/{action}"), &body, key.as_deref())?;
        api.emit_notice();
        Ok(result)
    }
}

// The service applies these cross-field constraints in addition to the
// individual Zod types. Catch malformed mutations before any network access.
fn validate_page(action: &str, fields: &mut Map<String, Value>) -> Result<(), Failure> {
    for key in ["title", "query"] {
        if let Some(value) = fields.get_mut(key) {
            trim(value);
        }
    }
    let has = |key: &str| fields.contains_key(key);
    if action == "update"
        && (fields.len() < 3
            || (has("format") && !has("content"))
            || (has("content") && has("find"))
            || has("find") != has("replacement"))
    {
        return Err(Failure::input(
            "Specify a change. Replace content or supply both --find and --replacement.",
        ));
    }
    if action == "state" {
        let data = fields
            .get("state_json")
            .and_then(Value::as_str)
            .ok_or_else(invalid_page)?;
        if data.len() > 2048 || !matches!(serde_json::from_str::<Value>(data), Ok(Value::Object(_)))
        {
            return Err(Failure::input(
                "Use a JSON object up to 2 KiB for state_json.",
            ));
        }
    }
    Ok(())
}

// Compile a static Space to one portable HTML document. Only include directly
// referenced assets. Never upload a folder recursively or run a build script.
fn static_space(path: &std::path::Path) -> Result<(Option<String>, String), Failure> {
    use base64::{Engine, engine::general_purpose::STANDARD};
    use html5gum::{DefaultEmitter, State, Token, Tokenizer};
    use std::path::Component;
    let error = || {
        Failure::input(
            "Use a static space.json and index.html. Keep referenced CSS and images under assets/ inside the folder.",
        )
    };
    let root = path.canonicalize().map_err(|_| error())?;
    let read = |name: &str| -> Result<Vec<u8>, Failure> {
        if !std::path::Path::new(name)
            .components()
            .all(|c| matches!(c, Component::Normal(_)))
        {
            return Err(error());
        }
        let resolved = root.join(name).canonicalize().map_err(|_| error())?;
        let meta = resolved.metadata().map_err(|_| error())?;
        if !resolved.starts_with(&root) || !meta.is_file() || meta.len() > 12_000_000 {
            return Err(error());
        }
        std::fs::read(resolved).map_err(|_| error())
    };
    let manifest: Value = serde_json::from_slice(&read("space.json")?).map_err(|_| error())?;
    if !matches!(
        manifest["runtime"].as_str(),
        Some("static" | "space-static")
    ) {
        return Err(error());
    }
    let title = ["title", "name", "slug"]
        .into_iter()
        .find_map(|key| manifest[key].as_str())
        .map(String::from);
    let html = String::from_utf8(read("index.html")?).map_err(|_| error())?;
    let mut result = String::new();
    let mut start = 0;
    let mut tokenizer =
        Tokenizer::new_with_emitter(html.as_str(), DefaultEmitter::<usize>::new_with_span());
    while let Some(token) = tokenizer.next() {
        let Token::StartTag(tag) = token.map_err(|_| error())? else {
            continue;
        };
        let name = std::str::from_utf8(&tag.name).map_err(|_| error())?;
        if matches!(name, "style" | "script" | "textarea" | "title") {
            tokenizer.set_state(State::RawText);
            continue;
        }
        let attribute = |key: &[u8]| {
            tag.attributes
                .get(key)
                .and_then(|v| std::str::from_utf8(&v.value).ok())
        };
        let reference = match name {
            "img" => attribute(b"src"),
            "link" if attribute(b"rel") == Some("stylesheet") => attribute(b"href"),
            _ => None,
        };
        let Some(reference) = reference else { continue };
        if reference.starts_with("data:image/") {
            continue;
        }
        let asset = reference.strip_prefix("./").unwrap_or(reference);
        if !asset.starts_with("assets/") {
            return Err(error());
        }
        let data = read(asset)?;
        result.push_str(html.get(start..tag.span.start).ok_or_else(error)?);
        if name == "link" {
            let css = String::from_utf8(data).map_err(|_| error())?;
            if !asset.ends_with(".css") || css.to_ascii_lowercase().contains("</style") {
                return Err(error());
            }
            result.push_str(&format!("<style>{css}</style>"));
        } else {
            let mime = match asset
                .rsplit('.')
                .next()
                .unwrap_or_default()
                .to_ascii_lowercase()
                .as_str()
            {
                "png" => "png",
                "jpg" | "jpeg" => "jpeg",
                "gif" => "gif",
                "webp" => "webp",
                _ => return Err(error()),
            };
            let alt = attribute(b"alt")
                .unwrap_or("")
                .replace('&', "&amp;")
                .replace('"', "&quot;")
                .replace('<', "&lt;");
            result.push_str(&format!(
                r#"<img alt="{alt}" src="data:image/{mime};base64,{}">"#,
                STANDARD.encode(data)
            ));
        }
        if result.len() > 12_000_000 {
            return Err(error());
        }
        start = tag.span.end;
    }
    result.push_str(html.get(start..).ok_or_else(error)?);
    Ok((title, result))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    #[test]
    fn static_space_packs_only_referenced_files() {
        let dir = std::env::temp_dir().join(Uuid::new_v4().to_string());
        let path = dir.join("space");
        fs::create_dir_all(path.join("assets")).unwrap();
        fs::write(
            path.join("space.json"),
            r#"{"runtime":"static","slug":"sample"}"#,
        )
        .unwrap();
        fs::write(path.join("index.html"),r#"<link rel="stylesheet" href="assets/style.css"><img src="./assets/a.png" alt="Test">End"#).unwrap();
        fs::write(path.join("assets/style.css"), "p{color:red}").unwrap();
        fs::write(path.join("assets/a.png"), "sample").unwrap();
        fs::write(dir.join("private.png"), "unrelated").unwrap();
        let (title, html) = static_space(&path).unwrap();
        assert_eq!(title.as_deref(), Some("sample"));
        assert_eq!(
            html,
            r#"<style>p{color:red}</style><img alt="Test" src="data:image/png;base64,c2FtcGxl">End"#
        );
        fs::write(
            path.join("index.html"),
            r#"<img src="assets/../../private.png">"#,
        )
        .unwrap();
        assert!(static_space(&path).is_err());
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(dir.join("private.png"), path.join("assets/out.png"))
                .unwrap();
            fs::write(path.join("index.html"), r#"<img src="assets/out.png">"#).unwrap();
            assert!(static_space(&path).is_err());
        }
        fs::remove_dir_all(dir).unwrap();
    }
}
