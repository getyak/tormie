use super::archive::Media;
use super::{invalid_archive, sha256};
use crate::error::Failure;
use chrono::{Datelike, NaiveDateTime, Offset, Timelike};
use chrono_tz::Tz;
use html5gum::{DefaultEmitter, Span, StartTag, State, Token, Tokenizer};
use serde_json::json;
use std::collections::{BTreeMap, BTreeSet, HashSet};

const MAX_MEMO: usize = 4 * 1024 * 1024;
const MAX_NODES: usize = 500_000;
const MAX_DEPTH: usize = 200;

pub(super) struct Record<'a> {
    pub text: String,
    pub html: &'a str,
    pub timestamp: String,
    pub captured_at: String,
    pub tags: BTreeSet<String>,
    pub media: Vec<Media>,
    pub original_id: Option<String>,
    pub source_hash: String,
    pub source_id: String,
    pub index: usize,
    pub ordinal: usize,
}

#[derive(Default)]
pub(super) struct Summary {
    pub records: usize,
    pub unique_tags: BTreeSet<String>,
    pub days: HashSet<chrono::NaiveDate>,
    pub earliest: Option<String>,
    pub latest: Option<String>,
    pub duplicates: usize,
    pub media_references: usize,
}

#[derive(Copy, Clone, PartialEq)]
enum Role {
    Memo,
    Time,
    Content,
    Files,
}

struct Frame {
    tag: String,
    role: Option<Role>,
    tag_select: bool,
}

struct Memo<'a> {
    start: usize,
    timestamp: String,
    text: String,
    media: Vec<Media>,
    media_entries: HashSet<String>,
    content_start: Option<usize>,
    html: Option<&'a str>,
    original_id: Option<String>,
}

struct Document<'a> {
    input: &'a str,
    timezone: Tz,
    stack: Vec<Frame>,
    memo: Option<Memo<'a>>,
    catalog: BTreeSet<String>,
    longest_catalog_entry: usize,
    occurrences: BTreeMap<String, usize>,
    summary: Summary,
    last_token_end: usize,
    nodes: usize,
}

pub(super) fn read(
    input: &str,
    timezone: Tz,
    mut media: impl FnMut(&str) -> Result<Media, Failure>,
    mut visit: impl FnMut(Record<'_>) -> Result<(), Failure>,
) -> Result<Summary, Failure> {
    let mut document = Document {
        input,
        timezone,
        stack: Vec::new(),
        memo: None,
        catalog: BTreeSet::new(),
        longest_catalog_entry: 0,
        occurrences: BTreeMap::new(),
        summary: Summary::default(),
        last_token_end: 0,
        nodes: 0,
    };
    let mut tokenizer =
        Tokenizer::new_with_emitter(input, DefaultEmitter::<usize>::new_with_span());
    while let Some(token) = tokenizer.next() {
        match token.expect("tokenizing a string is infallible") {
            Token::StartTag(tag) => {
                document.before(tag.span)?;
                let name = std::str::from_utf8(&tag.name).map_err(|_| invalid_archive())?;
                document.start(name, &tag, &mut media)?;
                if tag.self_closing {
                    document.end(name, tag.span.end, &mut visit)?;
                } else if matches!(name, "script" | "style") {
                    tokenizer.set_state(State::RawText);
                }
            }
            Token::EndTag(tag) => {
                document.before(tag.span)?;
                let name = std::str::from_utf8(&tag.name).map_err(|_| invalid_archive())?;
                document.end(name, tag.span.start, &mut visit)?;
            }
            Token::Comment(comment) => document.before(comment.span)?,
            Token::Doctype(doctype) => document.before(doctype.span)?,
            Token::ProcessingInstruction(instruction) => document.before(instruction.span)?,
            Token::String(_) | Token::Error(_) => {}
        }
    }
    if document.memo.is_some() || !document.stack.is_empty() || document.summary.records == 0 {
        return Err(invalid_archive());
    }
    Ok(document.summary)
}

impl<'a> Document<'a> {
    fn before(&mut self, span: Span<usize>) -> Result<(), Failure> {
        if let Some(memo) = &self.memo {
            if span.end.saturating_sub(memo.start) > MAX_MEMO {
                return Err(invalid_archive());
            }
            let gap = self
                .input
                .get(self.last_token_end..span.start)
                .ok_or_else(invalid_archive)?;
            self.read_text(gap)?;
        }
        self.last_token_end = span.end;
        Ok(())
    }

    fn inside(&self, role: Role) -> bool {
        self.stack.iter().any(|frame| frame.role == Some(role))
    }

    fn read_text(&mut self, raw: &str) -> Result<(), Failure> {
        if raw.is_empty()
            || self.stack.iter().any(|frame| {
                matches!(
                    frame.tag.as_str(),
                    "script" | "style" | "template" | "noscript"
                )
            })
        {
            return Ok(());
        }
        let time = self.inside(Role::Time);
        let content = self.inside(Role::Content);
        if time || content {
            let value = decode_text(raw)?;
            if let Some(memo) = &mut self.memo {
                if time {
                    memo.timestamp.push_str(&value);
                }
                if content {
                    memo.text.push_str(&value);
                }
            }
        }
        Ok(())
    }

    fn start(
        &mut self,
        name: &str,
        tag: &StartTag<usize>,
        media: &mut impl FnMut(&str) -> Result<Media, Failure>,
    ) -> Result<(), Failure> {
        self.nodes += 1;
        if self.nodes > MAX_NODES || self.stack.len() >= MAX_DEPTH {
            return Err(invalid_archive());
        }
        let attribute = |key: &[u8]| -> Option<&str> {
            tag.attributes
                .get(key)
                .and_then(|v| std::str::from_utf8(&v.value).ok())
        };
        let classes = attribute(b"class").unwrap_or("");
        let role = [
            ("memo", Role::Memo),
            ("time", Role::Time),
            ("content", Role::Content),
            ("files", Role::Files),
        ]
        .into_iter()
        .find_map(|(name, role)| {
            classes
                .split_whitespace()
                .any(|class| class == name)
                .then_some(role)
        });
        if role == Some(Role::Memo) {
            if self.memo.is_some() {
                return Err(invalid_archive());
            }
            self.memo = Some(Memo {
                start: tag.span.start,
                timestamp: String::new(),
                text: String::new(),
                media: Vec::new(),
                media_entries: HashSet::new(),
                content_start: None,
                html: None,
                original_id: attribute(b"data-id")
                    .filter(|value| !value.is_empty())
                    .or_else(|| attribute(b"id"))
                    .map(str::to_owned),
            });
        }
        if self.inside(Role::Content) && (is_block(name) || name == "br") {
            self.read_text("\n")?;
        }
        let in_files = self.inside(Role::Files);
        let in_content = self.inside(Role::Content);
        if let Some(memo) = &mut self.memo {
            if role == Some(Role::Content) && memo.content_start.replace(tag.span.end).is_some() {
                return Err(invalid_archive());
            }
            if in_files || in_content {
                let reference = if matches!(
                    name,
                    "img" | "audio" | "video" | "source" | "object" | "embed"
                ) {
                    attribute(b"src")
                } else if name == "a" && in_files {
                    attribute(b"href")
                } else {
                    None
                };
                if let Some(reference) = reference.filter(|value| !value.is_empty()) {
                    let found = media(reference)?;
                    if memo.media_entries.insert(found.source_entry.clone()) {
                        memo.media.push(found);
                    }
                }
            }
        }
        if name == "option" {
            let value = attribute(b"value").unwrap_or("").trim();
            if !value.is_empty()
                && (value.starts_with('#') || self.stack.iter().any(|frame| frame.tag_select))
            {
                let tag = format!("#{}", value.trim_start_matches('#'));
                self.longest_catalog_entry = self.longest_catalog_entry.max(tag.len());
                self.catalog.insert(tag);
            }
        }
        if !is_void(name) {
            let tag_select = name == "select"
                && [b"id".as_slice(), b"name", b"class"].iter().any(|key| {
                    attribute(key).is_some_and(|value| value.to_ascii_lowercase().contains("tag"))
                });
            self.stack.push(Frame {
                tag: name.to_owned(),
                role: if name == "select" { None } else { role },
                tag_select,
            });
        }
        Ok(())
    }

    fn end(
        &mut self,
        name: &str,
        start: usize,
        visit: &mut impl FnMut(Record<'a>) -> Result<(), Failure>,
    ) -> Result<(), Failure> {
        if is_void(name) {
            return Ok(());
        }
        let frame = self
            .stack
            .last()
            .filter(|frame| frame.tag == name)
            .ok_or_else(invalid_archive)?;
        let role = frame.role;
        if let Some(memo) = &mut self.memo
            && role == Some(Role::Content)
        {
            let offset = memo.content_start.ok_or_else(invalid_archive)?;
            memo.html = Some(self.input.get(offset..start).ok_or_else(invalid_archive)?);
        }
        if self.inside(Role::Content) && is_block(name) {
            self.read_text("\n")?;
        }
        self.stack.pop();
        if role == Some(Role::Memo) {
            self.finish(visit)?;
        }
        Ok(())
    }

    fn finish(
        &mut self,
        visit: &mut impl FnMut(Record<'a>) -> Result<(), Failure>,
    ) -> Result<(), Failure> {
        let memo = self.memo.take().ok_or_else(invalid_archive)?;
        let timestamp = memo.timestamp.trim().to_owned();
        let naive = NaiveDateTime::parse_from_str(&timestamp, "%Y-%m-%d %H:%M:%S")
            .map_err(|_| invalid_archive())?;
        if !(1..=9999).contains(&naive.year()) || naive.nanosecond() >= 1_000_000_000 {
            return Err(invalid_archive());
        }
        // zoneinfo's default fold chooses the earlier instant at a repeated local time.
        let captured = naive
            .and_local_timezone(self.timezone)
            .earliest()
            .ok_or_else(invalid_archive)?;
        let zone_seconds = captured.offset().fix().local_minus_utc();
        let format = if zone_seconds % 60 == 0 {
            "%Y-%m-%dT%H:%M:%S%:z"
        } else {
            "%Y-%m-%dT%H:%M:%S%::z"
        };
        let html = memo.html.ok_or_else(invalid_archive)?;
        let text = normalized_text(&memo.text);
        let tags = self.tags(&text);
        let canonical = json!({
            "html": html,
            "media": memo.media.iter().map(|media| &media.sha256).collect::<Vec<_>>(),
            "timestamp": timestamp,
        });
        let source_hash = sha256(canonical.to_string().as_bytes());
        let ordinal = self.occurrences.entry(source_hash.clone()).or_default();
        *ordinal += 1;
        let identity = memo
            .original_id
            .as_deref()
            .filter(|value| !value.is_empty())
            .unwrap_or(&source_hash);
        let source_id = format!("flomo:{}:{ordinal}", sha256(identity.as_bytes()));
        self.summary.unique_tags.extend(tags.iter().cloned());
        self.summary.days.insert(naive.date());
        if self
            .summary
            .earliest
            .as_ref()
            .is_none_or(|value| &timestamp < value)
        {
            self.summary.earliest = Some(timestamp.clone());
        }
        if self
            .summary
            .latest
            .as_ref()
            .is_none_or(|value| &timestamp > value)
        {
            self.summary.latest = Some(timestamp.clone());
        }
        self.summary.media_references += memo.media.len();
        self.summary.duplicates += usize::from(*ordinal > 1);
        let index = self.summary.records;
        self.summary.records += 1;
        visit(Record {
            text,
            html,
            timestamp,
            captured_at: captured.format(format).to_string(),
            tags,
            media: memo.media,
            original_id: memo.original_id,
            source_hash,
            source_id,
            index,
            ordinal: *ordinal,
        })
    }

    fn tags(&self, text: &str) -> BTreeSet<String> {
        let mut tags = BTreeSet::new();
        let mut skip = 0;
        let mut boundary = true;
        for (index, character) in text.char_indices() {
            if index >= skip && character == '#' && boundary {
                let candidate = &text[index..];
                let tail = &candidate[1..];
                let fallback = tail
                    .find(tag_end)
                    .map(|offset| offset + 1)
                    .unwrap_or(candidate.len());
                let label = tail
                    .char_indices()
                    .map(|(at, ch)| (at + 1, ch))
                    .chain(std::iter::once((candidate.len(), ' ')))
                    .take_while(|(at, _)| *at <= self.longest_catalog_entry)
                    .filter(|(at, ch)| tag_end(*ch) && self.catalog.contains(&candidate[..*at]))
                    .map(|(at, _)| at)
                    .last()
                    .unwrap_or(fallback);
                if label > 1 || self.catalog.contains(&candidate[..label]) {
                    tags.insert(candidate[..label].to_owned());
                }
                skip = index + label;
            }
            boundary = tag_end(character);
        }
        tags
    }
}

fn decode_text(raw: &str) -> Result<String, Failure> {
    if !raw.contains('&') {
        return Ok(raw.to_owned());
    }
    let mut text = String::with_capacity(raw.len());
    // Preserve literal carriage returns in source text. The HTML tokenizer normally normalizes them.
    for chunk in raw.split_inclusive('\r') {
        let value = chunk.strip_suffix('\r').unwrap_or(chunk);
        for token in Tokenizer::new(value) {
            if let Token::String(decoded) = token.expect("tokenizing a string is infallible") {
                text.push_str(std::str::from_utf8(&decoded.value).map_err(|_| invalid_archive())?);
            }
        }
        if chunk.ends_with('\r') {
            text.push('\r');
        }
    }
    Ok(text)
}

fn normalized_text(text: &str) -> String {
    let mut result = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(at) = rest.find('\n') {
        result.push_str(&rest[..at + 1]);
        rest = &rest[at + 1..];
        let after_spaces = rest.trim_start_matches([' ', '\t']);
        if after_spaces.starts_with('\n') {
            rest = after_spaces.trim_start_matches('\n');
        }
    }
    result.push_str(rest);
    result.trim().to_owned()
}

fn tag_end(ch: char) -> bool {
    ch.is_whitespace() || "#.,;:!?，。、；：！？…()（）【】[]{}<>《》「」“”\"'".contains(ch)
}

fn is_void(name: &str) -> bool {
    matches!(
        name,
        "area"
            | "base"
            | "br"
            | "col"
            | "embed"
            | "hr"
            | "img"
            | "input"
            | "link"
            | "meta"
            | "param"
            | "source"
            | "track"
            | "wbr"
    )
}

fn is_block(name: &str) -> bool {
    matches!(
        name,
        "div"
            | "p"
            | "li"
            | "ul"
            | "ol"
            | "blockquote"
            | "pre"
            | "h1"
            | "h2"
            | "h3"
            | "h4"
            | "h5"
            | "h6"
            | "table"
            | "tr"
    )
}
