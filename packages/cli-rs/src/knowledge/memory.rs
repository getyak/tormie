use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use unicode_normalization::UnicodeNormalization;

use super::{RECORDS_READ, SAFE_INTEGER, invalid, json_len};
use crate::{api::Api, error::Failure};

pub(super) fn execute(
    api: &Api,
    mode: &str,
    agent: Option<&str>,
    args: &Value,
) -> Result<Value, Failure> {
    let agent = agent.unwrap_or("tormie");
    let response = api.get(&format!("/agents/{agent}/space"), &[])?;
    let space = &response["space"];
    let unavailable = || {
        Failure::operational(
            "memory_unavailable",
            503,
            "Inspect the Agent and its service capabilities.",
        )
    };
    let items = space["memory"].as_array().ok_or_else(unavailable)?;
    let version = space["version"]
        .as_u64()
        .filter(|version| *version <= SAFE_INTEGER)
        .ok_or_else(unavailable)?;
    if items.iter().any(|item| {
        item["sources"]
            .as_array()
            .is_some_and(|sources| !sources.is_empty())
    }) {
        api.check_scope(RECORDS_READ)?;
    }
    let eligible = items
        .iter()
        .filter(|item| item["enabled"] == true && item["source_available"] == true)
        .map(Item::parse)
        .collect::<Result<Vec<_>, _>>()?;
    let base = json!({
        "schema_version": 1, "layer": "curated_memory", "derived": true, "agent_id": agent,
        "space_version": version, "omitted_unavailable": items.len() - eligible.len()
    });
    if mode == "read" {
        let item = eligible
            .iter()
            .find(|item| Some(item.id) == args["id"].as_str())
            .ok_or_else(|| {
                Failure::operational(
                    "memory_unavailable",
                    404,
                    "Rediscover eligible Memory before reading a revision.",
                )
            })?;
        return read_item(item, base, agent, version, args);
    }
    list_items(api, mode, agent, version, &eligible, base, args)
}

struct Item<'a> {
    id: &'a str,
    title: &'a str,
    text: &'a str,
    sources: &'a [Value],
    revision: String,
}

impl<'a> Item<'a> {
    fn parse(item: &'a Value) -> Result<Self, Failure> {
        let invalid = || {
            Failure::operational(
                "invalid_result",
                502,
                "Check service compatibility before reading curated Memory.",
            )
        };
        let id = item["id"].as_str().ok_or_else(invalid)?;
        let title = item["title"].as_str().ok_or_else(invalid)?;
        let text = item["text"].as_str().ok_or_else(invalid)?;
        let sources = item["sources"].as_array().map(Vec::as_slice).unwrap_or(&[]);
        let revision = hash(&json!([id, title, text, sources]));
        Ok(Self {
            id,
            title,
            text,
            sources,
            revision,
        })
    }

    fn view(&self, agent: &str, version: u64, compact: bool) -> Value {
        let sources = if compact {
            self.sources
                .iter()
                .map(|source| {
                    Value::Object(
                        ["record_id", "version", "source_hash", "coordinate"]
                            .into_iter()
                            .filter_map(|key| {
                                source.get(key).map(|value| (key.into(), value.clone()))
                            })
                            .collect(),
                    )
                })
                .collect::<Vec<_>>()
        } else {
            self.sources.to_vec()
        };
        json!({
            "id": self.id, "title": self.title, "agent_id": agent, "space_version": version,
            "revision": self.revision, "sources": sources,
            "read_args": { "agent": agent, "id": self.id, "revision": self.revision }
        })
    }
}

fn read_item(
    item: &Item<'_>,
    mut result: Value,
    agent: &str,
    version: u64,
    args: &Value,
) -> Result<Value, Failure> {
    if args["revision"].as_str() != Some(&item.revision) {
        return Err(Failure::operational(
            "memory_revision_changed",
            409,
            "List or search again and inspect the current revision.",
        ));
    }
    let points: Vec<char> = item.text.chars().collect();
    let offset = args["offset"].as_u64().unwrap_or(0);
    if offset > points.len() as u64 {
        return Err(invalid());
    }
    let offset = offset as usize;
    let mut length = (args["length"].as_u64().unwrap_or(6000) as usize).min(points.len() - offset);
    let view = item.view(agent, version, false);
    result
        .as_object_mut()
        .unwrap()
        .extend(view.as_object().unwrap().clone());
    result["offset"] = json!(offset);
    result["total_chars"] = json!(points.len());
    loop {
        let end = offset + length;
        result["text"] = json!(points[offset..end].iter().collect::<String>());
        result["next_offset"] = json!((end < points.len()).then_some(end));
        result["text_truncated"] = json!(end < points.len());
        if json_len(&result) < 32_768 && (length > 0 || offset == points.len()) {
            return Ok(result);
        }
        if length == 0 {
            return Err(Failure::operational(
                "output_budget_exceeded",
                413,
                "Inspect fewer source references through the app.",
            ));
        }
        length = length * 7 / 10;
    }
}

fn list_items(
    api: &Api,
    mode: &str,
    agent: &str,
    version: u64,
    eligible: &[Item<'_>],
    mut result: Value,
    args: &Value,
) -> Result<Value, Failure> {
    let query = fold(args["query"].as_str().unwrap_or_default());
    let terms: Vec<&str> = query
        .split(js_whitespace)
        .filter(|term| !term.is_empty())
        .collect();
    let matched: Vec<&Item<'_>> = eligible
        .iter()
        .filter(|item| {
            let text = fold(&format!("{}\n{}", item.title, item.text));
            terms.iter().all(|term| text.contains(term))
        })
        .collect();
    let fingerprint: Vec<Value> = eligible
        .iter()
        .map(|item| json!([item.id, item.revision]))
        .collect();
    let signature = hash(&json!([
        api.session()["user"]["id"],
        agent,
        version,
        fingerprint,
        mode,
        terms
    ]));
    let offset = cursor_offset(args["cursor"].as_str(), &signature, matched.len())?;
    let limit = args["limit"].as_u64().unwrap_or(8) as usize;
    result["items"] = json!([]);
    result["total"] = json!(matched.len());
    result["next_cursor"] = Value::Null;
    result["coverage"] = json!({"eligible":eligible.len(), "matched":matched.len(), "returned":0});
    result["matching"] = json!(if mode == "search" {
        "normalized_literal"
    } else {
        "metadata_only"
    });
    for item in matched.iter().skip(offset).take(limit) {
        let mut view = item.view(agent, version, true);
        if mode == "search" {
            add_preview(&mut view, item.text, terms.first().copied());
        }
        result["items"].as_array_mut().unwrap().push(view);
        if json_len(&result) > 29_000 {
            result["items"].as_array_mut().unwrap().pop();
            break;
        }
    }
    let returned = result["items"].as_array().unwrap().len();
    let next = offset + returned;
    if next < matched.len() {
        if next == offset {
            return Err(Failure::operational(
                "output_budget_exceeded",
                413,
                "Inspect fewer source references through the app.",
            ));
        }
        result["next_cursor"] =
            json!(URL_SAFE_NO_PAD.encode(
                serde_json::to_vec(&json!({"signature":signature, "offset":next})).unwrap()
            ));
    }
    result["coverage"]["returned"] = json!(returned);
    Ok(result)
}

fn add_preview(view: &mut Value, text: &str, term: Option<&str>) {
    let points: Vec<char> = text.chars().collect();
    let mut start = 0;
    if let Some(term) = term {
        let normalized = fold(text);
        if normalized == text.to_lowercase()
            && let Some(hit) = normalized.find(term)
        {
            // Matching uses normalized text. The preview range always indexes the saved text.
            let utf16_offset = normalized[..hit].encode_utf16().count();
            let mut units = 0;
            let hit = points
                .iter()
                .take_while(|&&point| {
                    units += point.len_utf16();
                    units <= utf16_offset
                })
                .count();
            start = hit.saturating_sub(60);
        }
    }
    let end = (start + 240).min(points.len());
    view["preview"] = json!(points[start..end].iter().collect::<String>());
    view["range_codepoints"] = json!([start, end]);
    view["text_truncated"] = json!(start > 0 || end < points.len());
}

fn cursor_offset(cursor: Option<&str>, signature: &str, total: usize) -> Result<usize, Failure> {
    let Some(cursor) = cursor.filter(|cursor| !cursor.is_empty()) else {
        return Ok(0);
    };
    let stale = || {
        Failure::operational(
            "cursor_stale",
            409,
            "Restart the same Memory list or search without a cursor.",
        )
    };
    if cursor.len() > 2048 {
        return Err(stale());
    }
    let bytes = URL_SAFE_NO_PAD.decode(cursor).map_err(|_| stale())?;
    let document: Value = serde_json::from_slice(&bytes).map_err(|_| stale())?;
    let offset = document["offset"]
        .as_u64()
        .filter(|offset| *offset <= total as u64)
        .ok_or_else(stale)?;
    if document["signature"] != signature {
        return Err(stale());
    }
    Ok(offset as usize)
}

fn fold(text: &str) -> String {
    text.nfkc().collect::<String>().to_lowercase()
}

fn js_whitespace(point: char) -> bool {
    (point.is_whitespace() && point != '\u{85}') || point == '\u{feff}'
}

fn hash(value: &Value) -> String {
    let bytes = serde_json::to_vec(value).unwrap();
    format!("{:x}", Sha256::digest(bytes))
}
