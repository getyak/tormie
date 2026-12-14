use super::*;
use std::path::PathBuf;

#[derive(Args)]
pub(crate) struct PageArgs {
    #[arg(value_parser=["list","read","history","create","update","state","delete","restore","rollback"])]
    action: String,
    /// JSON object containing action fields, e.g. id and expected_revision.
    #[arg(long, conflicts_with = "input_stdin")]
    input: Option<String>,
    /// Read one JSON object from standard input.
    #[arg(long)]
    input_stdin: bool,
    /// Read an HTML file, JSON block array or static Space folder.
    #[arg(long)]
    file: Option<PathBuf>,
    #[arg(long)]
    title: Option<String>,
    /// Stable key for a write. Reuse only to retry identical input.
    #[arg(long)]
    key: Option<String>,
}

impl PageArgs {
    pub(super) fn execute(self, connection: Connection) -> Result<Value, Failure> {
        let mut body: Value = match (self.input, self.input_stdin) {
            (Some(raw), false) => serde_json::from_str(&raw).map_err(|_| invalid())?,
            (None, true) => serde_json::from_reader(io::stdin().lock().take(12_001_025))
                .map_err(|_| invalid())?,
            (None, false) => json!({}),
            _ => return Err(invalid()),
        };
        let fields = body.as_object_mut().ok_or_else(invalid)?;
        if let Some(file) = self.file {
            if !matches!(self.action.as_str(), "create" | "update") {
                return Err(invalid());
            }
            let folder = file.is_dir();
            let data = if folder {
                let (title, html) = static_space(&file)?;
                if self.action == "create"
                    && self.title.is_none()
                    && let Some(title) = title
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
                return Err(invalid());
            }
            fields.entry("format").or_insert(json!(format));
        }
        if let Some(title) = self.title
            && fields.insert("title".into(), json!(title)).is_some()
        {
            return Err(invalid());
        }
        let write = !matches!(self.action.as_str(), "list" | "read" | "history");
        if write != self.key.is_some() {
            return Err(Failure::input(
                "Use --key for page writes only. Reuse it when retrying.",
            ));
        }
        let api = connection.connect(false)?;
        api.check_scope("records:read")?;
        api.check_scope("library:read")?;
        api.check_scope("pages:read")?;
        if write {
            api.check_scope("pages:write")?;
        }
        require_capability(
            &api.get("/config", &[])?["capabilities"],
            "library_pages",
            "Use a service with Library Pages.",
        )?;
        let result = api.post(
            &format!("/library/pages/{}", self.action),
            &body,
            self.key.as_deref(),
        )?;
        api.emit_notice();
        Ok(result)
    }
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
