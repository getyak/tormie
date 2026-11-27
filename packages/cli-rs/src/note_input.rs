use chrono::DateTime;
use serde::Deserialize;
use serde_json::{Value, json};
use std::io::{BufRead, Read};
use uuid::{Uuid, Variant};

const MAX_TEXT_BYTES: usize = 1024 * 1024;
const MAX_JSON_BYTES: usize = 2 * 1024 * 1024;
const MAX_BATCH_BYTES: usize = 16 * 1024 * 1024;
const MAX_BATCH_ROWS: usize = 1000;
const MAX_TAGS: usize = 200;
const MAX_TAG_UNITS: usize = 200;
const MAX_ASSETS: usize = 100;

#[derive(Default, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct NoteInput {
    pub text: Option<String>,
    pub tags: Option<Vec<String>>,
    pub captured_at: Option<String>,
    pub timezone: Option<String>,
    pub city: Option<String>,
    pub district: Option<String>,
    pub asset_ids: Option<Vec<String>>,
}

impl NoteInput {
    pub(crate) fn validate(self) -> Result<Value, String> {
        let text = self.text.as_deref().unwrap_or_default();
        if text.contains('\0') {
            return Err("Original text cannot include a NUL character.".into());
        }
        if text.len() > MAX_TEXT_BYTES {
            return Err("Note text exceeds 1 MiB of UTF-8.".into());
        }

        let tags: Vec<_> = self
            .tags
            .as_deref()
            .unwrap_or_default()
            .iter()
            .filter_map(|tag| trim_nonempty(tag))
            .collect();
        if tags.len() > MAX_TAGS {
            return Err("A note can contain at most 200 tags.".into());
        }
        if tags
            .iter()
            .any(|tag| tag.encode_utf16().count() > MAX_TAG_UNITS)
        {
            return Err("Each tag must fit within 200 UTF-16 code units.".into());
        }

        let asset_ids = self.asset_ids.as_deref().unwrap_or_default();
        if asset_ids.len() > MAX_ASSETS {
            return Err("A note can contain at most 100 original assets.".into());
        }
        if trim_nonempty(text).is_none() && asset_ids.is_empty() {
            return Err("Add original text or an original asset.".into());
        }
        let assets = asset_ids
            .iter()
            .map(|asset_id| canonical_asset_id(asset_id))
            .collect::<Result<Vec<_>, _>>()?;

        let mut request = json!({
            "text": text,
            "tags": tags,
            "assets": assets,
            "meta": {"source": "cli"}
        });
        if let Some(captured_at) = self.captured_at.as_deref().and_then(trim_nonempty) {
            if !matches!(captured_at.as_bytes().get(10), Some(b'T' | b't'))
                || !DateTime::parse_from_rfc3339(captured_at)
                    .is_ok_and(|date| date.timestamp_subsec_nanos() < 1_000_000_000)
            {
                return Err("Use an RFC 3339 capture timestamp with Z or a UTC offset.".into());
            }
            request["captured_at"] = json!(captured_at);
        }
        if let Some(timezone) = self.timezone.as_deref().and_then(trim_nonempty) {
            if timezone.parse::<chrono_tz::Tz>().is_err() {
                return Err("Use an IANA timezone such as Asia/Shanghai or UTC.".into());
            }
            request["meta"]["timezone"] = json!(timezone);
        }

        let city = self.city.as_deref().and_then(trim_nonempty);
        let district = self.district.as_deref().and_then(trim_nonempty);
        if city
            .into_iter()
            .chain(district)
            .any(|part| part.len() > 256)
        {
            return Err("City and district must each fit within 256 UTF-8 bytes.".into());
        }
        if let Some(city) = city {
            let mut place = json!({"city": city});
            if let Some(district) = district {
                place["district"] = json!(district);
            }
            request["meta"]["capture_context"] = json!({"place": place});
        } else if district.is_some() {
            return Err("Add a city when supplying a district.".into());
        }
        Ok(request)
    }
}

fn trim_nonempty(value: &str) -> Option<&str> {
    let trimmed =
        value.trim_matches(|character: char| character.is_whitespace() || character == '\u{feff}');
    (!trimmed.is_empty()).then_some(trimmed)
}

fn canonical_asset_id(value: &str) -> Result<String, String> {
    const INVALID: &str = "Each original asset ID must be a hyphenated UUID.";
    let value = value.trim();
    let id = Uuid::parse_str(value).map_err(|_| INVALID)?;
    if value.len() != 36
        || id.get_variant() != Variant::RFC4122
        || !(1..=8).contains(&id.get_version_num())
    {
        return Err(INVALID.into());
    }
    Ok(id.to_string())
}

fn parse_note(bytes: &[u8]) -> Result<NoteInput, String> {
    if bytes.iter().find(|byte| !byte.is_ascii_whitespace()) != Some(&b'{') {
        return Err("Expected a JSON object for the note.".into());
    }
    serde_json::from_slice(bytes).map_err(|error| {
        // Serde's data errors can include unknown field names or string values supplied by the caller.
        if error.is_data() {
            "The note JSON has unsupported fields or invalid field types.".into()
        } else {
            format!(
                "Invalid note JSON at input line {}, column {}.",
                error.line(),
                error.column()
            )
        }
    })
}

pub(crate) fn read_note(reader: impl Read) -> Result<NoteInput, String> {
    let mut bytes = Vec::new();
    reader
        .take((MAX_JSON_BYTES + 1) as u64)
        .read_to_end(&mut bytes)
        .map_err(|_| "Could not read the note JSON.")?;
    if bytes.len() > MAX_JSON_BYTES {
        return Err("Note JSON exceeds 2 MiB.".into());
    }
    parse_note(&bytes)
}

#[derive(Debug)]
pub(crate) struct BatchRow {
    pub line: usize,
    pub note: Value,
}

pub(crate) fn read_batch(mut reader: impl BufRead) -> Result<Vec<BatchRow>, String> {
    let mut rows = Vec::new();
    let mut bytes = Vec::new();
    let mut total_bytes = 0;
    for line in 1.. {
        bytes.clear();
        let read_limit = (MAX_BATCH_BYTES - total_bytes + 1).min(MAX_JSON_BYTES + 2);
        let size = (&mut reader)
            .take(read_limit as u64)
            .read_until(b'\n', &mut bytes)
            .map_err(|_| format!("Could not read JSONL line {line}."))?;
        if size == 0 {
            break;
        }
        total_bytes += size;
        if total_bytes > MAX_BATCH_BYTES {
            return Err(format!("JSONL exceeds 16 MiB at line {line}."));
        }
        let input = bytes
            .strip_suffix(b"\n")
            .map_or(bytes.as_slice(), |content| {
                content.strip_suffix(b"\r").unwrap_or(content)
            });
        if input.len() > MAX_JSON_BYTES {
            return Err(format!("JSONL line {line} exceeds 2 MiB."));
        }
        if std::str::from_utf8(input).is_ok_and(|input| trim_nonempty(input).is_none()) {
            continue;
        }
        if rows.len() == MAX_BATCH_ROWS {
            return Err(format!("JSONL exceeds 1000 notes at line {line}."));
        }
        let note = parse_note(input)
            .and_then(NoteInput::validate)
            .map_err(|error| format!("JSONL line {line} — {error}"))?;
        rows.push(BatchRow { line, note });
    }
    Ok(rows)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::io::Cursor;

    const ASSET_ID: &str = "e407f838-1a07-4b34-86ea-28f5fa7a22e7";

    #[test]
    fn embedded_nul_is_rejected_before_any_batch_write() {
        let input = r#"{"text":"valid"}
{"text":"before\u0000after"}"#;
        let error = read_batch(std::io::Cursor::new(input)).unwrap_err();
        assert!(error.contains("2") && error.contains("NUL"));
        assert!(!error.contains("before") && !error.contains("after"));
    }

    #[test]
    fn import_rejects_leap_seconds_and_oversized_places_before_writing() {
        let leap = "{\"text\":\"ok\"}\n{\"text\":\"legacy leap\",\"captured_at\":\"2016-12-31T23:59:60Z\"}";
        assert!(
            read_batch(std::io::Cursor::new(leap))
                .unwrap_err()
                .contains("2")
        );
        let huge =
            serde_json::json!({"text": "ok", "city": "a".repeat(1024 * 1024 + 1)}).to_string();
        assert!(read_batch(std::io::Cursor::new(huge)).is_err());
    }

    #[test]
    fn preserves_original_text_and_canonicalizes_optional_metadata() {
        let original = " \n  这是第一行\r\n\n这是第二行  \n";
        let input = json!({
            "text": original,
            "tags": ["   ", "  words with spaces ", "中文 标签"],
            "captured_at": " 2026-11-27T08:30:00+08:00 ",
            "timezone": " Asia/Shanghai ",
            "city": " 上海市 ",
            "district": " 浦东新区 ",
            "asset_ids": [ASSET_ID]
        });
        let actual = read_note(input.to_string().as_bytes())
            .unwrap()
            .validate()
            .unwrap();
        assert_eq!(
            actual,
            json!({
                "text": original,
                "tags": ["words with spaces", "中文 标签"],
                "assets": ["e407f838-1a07-4b34-86ea-28f5fa7a22e7"],
                "captured_at": "2026-11-27T08:30:00+08:00",
                "meta": {
                    "source": "cli",
                    "timezone": "Asia/Shanghai",
                    "capture_context": {"place": {"city": "上海市", "district": "浦东新区"}}
                }
            })
        );
    }

    #[test]
    fn omits_blank_optional_metadata_and_retains_asset_only_originals() {
        for text in [None, Some(" \n  ".into())] {
            let expected_text = text.clone().unwrap_or_default();
            let actual = NoteInput {
                text,
                tags: Some(vec![" ".into(), "\t\n".into()]),
                captured_at: Some(" ".into()),
                timezone: Some(" ".into()),
                city: Some(" ".into()),
                district: Some(" ".into()),
                asset_ids: Some(vec![ASSET_ID.into()]),
            }
            .validate()
            .unwrap();
            assert_eq!(
                actual,
                json!({
                    "text": expected_text,
                    "tags": [],
                    "assets": ["e407f838-1a07-4b34-86ea-28f5fa7a22e7"],
                    "meta": {"source": "cli"}
                })
            );
        }
    }

    #[test]
    fn a_capture_place_requires_a_city_and_allows_an_absent_district() {
        let valid = NoteInput {
            text: Some("note".into()),
            city: Some("Shanghai".into()),
            district: Some(" ".into()),
            ..Default::default()
        };
        let request = valid.validate().unwrap();
        assert_eq!(
            request["meta"]["capture_context"]["place"],
            json!({"city": "Shanghai"})
        );
        let invalid = NoteInput {
            text: Some("note".into()),
            city: Some(" ".into()),
            district: Some("private-district".into()),
            ..Default::default()
        };
        let error = invalid.validate().unwrap_err();
        assert!(error.contains("city"));
        assert!(!error.contains("private-district"));
    }

    #[test]
    fn rejects_empty_notes_local_times_unknown_zones_and_invalid_assets() {
        let inputs = [
            json!({"text": " \n\t"}),
            json!({"text": "note", "captured_at": "2026-11-27T08:30:00"}),
            json!({"text": "note", "captured_at": "2026-11-31T08:30:00Z"}),
            json!({"text": "note", "timezone": "Europe/NotAZone"}),
            json!({"asset_ids": ["private-value"]}),
            json!({"asset_ids": ["00000000-0000-0000-0000-000000000000"]}),
        ];
        for input in inputs {
            let message = read_note(input.to_string().as_bytes())
                .unwrap()
                .validate()
                .unwrap_err();
            assert!(!message.contains("private-value"));
        }
    }

    #[test]
    fn rejects_text_and_collections_beyond_the_record_limits() {
        let mut note = NoteInput {
            text: Some("é".repeat(512 * 1024)),
            ..Default::default()
        };
        assert!(std::mem::take(&mut note).validate().is_ok());
        let inputs = [
            NoteInput {
                text: Some("é".repeat(512 * 1024 + 1)),
                ..Default::default()
            },
            NoteInput {
                text: Some("note".into()),
                tags: Some(vec!["tag".into(); 201]),
                ..Default::default()
            },
            NoteInput {
                text: Some("note".into()),
                tags: Some(vec!["🎈".repeat(101)]),
                ..Default::default()
            },
            NoteInput {
                asset_ids: Some(vec![ASSET_ID.into(); 101]),
                ..Default::default()
            },
        ];
        for input in inputs {
            assert!(input.validate().is_err());
        }
    }

    #[test]
    fn rejects_unknown_fields_and_non_object_json_without_exposing_the_input() {
        for input in [
            r#"{"private-unknown-key": "secret","text":"note"}"#,
            r#"{"text": "note", "tags": "private-unknown-key"}"#,
            r#"["private-unknown-key"]"#,
            r#"{"text": "private-unknown-key","#,
        ] {
            let message = read_note(input.as_bytes()).unwrap_err();
            assert!(!message.contains("private-unknown-key"));
        }
    }

    #[test]
    fn rejects_json_beyond_the_input_limit() {
        let input = " ".repeat(2 * 1024 * 1024 + 1);
        let error = read_note(input.as_bytes()).unwrap_err();
        assert!(error.contains("2 MiB"));
    }

    #[test]
    fn numbers_jsonl_rows_by_physical_line_and_supports_crlf_without_final_newline() {
        let input = b"\r\n{\"text\":\"  first\\n\"}\r\n \t\n{\"text\":\"second\"}";
        let rows = read_batch(Cursor::new(input)).unwrap();
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0].line, 2);
        assert_eq!(rows[0].note["text"], "  first\n");
        assert_eq!(rows[1].line, 4);
        assert_eq!(rows[1].note["text"], "second");
    }

    #[test]
    fn a_later_invalid_jsonl_row_reports_its_line_without_leaking_source_text() {
        for later in [
            r#"{"text": "note", "private-unknown-key": "hidden"}"#,
            r#"{"text": "note", "asset_ids": ["private-unknown-key"]}"#,
            r#"{"text": "private-unknown-key"#,
        ] {
            let input = format!("{{\"text\":\"first\"}}\n\n{later}\n");
            let error = read_batch(Cursor::new(input)).unwrap_err();
            assert!(error.contains("line 3"));
            assert!(!error.contains("private-unknown-key"));
        }
    }

    #[test]
    fn bounds_each_jsonl_line_including_blank_lines() {
        let bytes = [
            b"{\"text\":\"first\"}\n".as_slice(),
            &vec![b' '; 2 * 1024 * 1024 + 1],
        ]
        .concat();
        let error = read_batch(Cursor::new(bytes)).unwrap_err();
        assert!(error.contains("line 2"));
        assert!(error.contains("2 MiB"));
    }

    #[test]
    fn bounds_jsonl_total_bytes_including_blank_lines() {
        let mut input = vec![b' '; 16 * 1024 * 1024 + 1];
        for i in (1024 * 1024 - 1..input.len()).step_by(1024 * 1024) {
            input[i] = b'\n';
        }
        let error = read_batch(Cursor::new(input)).unwrap_err();
        assert!(error.contains("16 MiB"));
    }

    #[test]
    fn allows_one_thousand_jsonl_rows_and_rejects_the_next() {
        let mut input = "{\"text\":\"note\"}\n".repeat(1000);
        assert_eq!(
            read_batch(Cursor::new(input.as_bytes())).unwrap().len(),
            1000
        );
        input.push_str("{\"text\":\"extra\"}");
        let error = read_batch(Cursor::new(input)).unwrap_err();
        assert!(error.contains("1000"));
        assert!(error.contains("line 1001"));
    }
}
