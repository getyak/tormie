use super::{export::each_page, flomo::FILENAME_ENCODING, invalid_response, local};
use crate::{
    api::{Api, Connection},
    error::Failure,
};
use chrono::DateTime;
use percent_encoding::utf8_percent_encode;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, HashSet},
    fs::{self, File},
    io::{BufRead, BufReader, Read},
    path::{Path, PathBuf},
};
use uuid::Uuid;

const MAX_PACKAGE_BYTES: u64 = 256 * 1024 * 1024;
const MAX_RECORDS: usize = 100_000;

struct Bundle {
    owner: Uuid,
    realm: String,
    records: Vec<Value>,
    assets: PathBuf,
    content_addressed: bool,
    media_included: bool,
}

#[derive(Clone, PartialEq, Eq)]
struct Original {
    id: Uuid,
    digest: String,
    size: u64,
    filename: String,
    mime: String,
}

fn invalid_bundle() -> Failure {
    Failure::input("Use a complete Tormie export directory or a valid saved Notes snapshot.")
}

fn invalid_original() -> Failure {
    Failure::input(
        "An original is missing or failed checksum verification. Restore the file or use --text-only.",
    )
}

fn uuid(value: &Value) -> Result<Uuid, Failure> {
    value
        .as_str()
        .and_then(|id| Uuid::parse_str(id).ok())
        .ok_or_else(invalid_bundle)
}

fn regular_file(path: &Path, limit: u64) -> Result<File, Failure> {
    let info = fs::symlink_metadata(path).map_err(|_| invalid_bundle())?;
    if !info.is_file() || info.len() > limit {
        return Err(invalid_bundle());
    }
    File::open(path).map_err(|_| invalid_bundle())
}

fn read_json(path: &Path, limit: u64) -> Result<Value, Failure> {
    serde_json::from_reader(regular_file(path, limit)?.take(limit + 1))
        .map_err(|_| invalid_bundle())
}

fn read_bundle(path: &Path) -> Result<Bundle, Failure> {
    let info = fs::symlink_metadata(path).map_err(|_| invalid_bundle())?;
    let (manifest, records, assets, content_addressed, realm_key, owner_key) = if info.is_dir() {
        let manifest = read_json(&path.join("manifest.json"), 64 * 1024)?;
        if !matches!(
            manifest["format"].as_str(),
            Some("tormie-notes-export-v1" | "tormie-workspace-export-v1")
        ) {
            return Err(invalid_bundle());
        }
        let mut lines = BufReader::new(
            regular_file(&path.join("records.jsonl"), MAX_PACKAGE_BYTES)?
                .take(MAX_PACKAGE_BYTES + 1),
        );
        let mut records = Vec::new();
        let mut line = String::new();
        while lines.read_line(&mut line).map_err(|_| invalid_bundle())? != 0 {
            let mut entry: Value = serde_json::from_str(&line).map_err(|_| invalid_bundle())?;
            records.push(entry["record"].take());
            if records.len() > MAX_RECORDS {
                return Err(invalid_bundle());
            }
            line.clear();
        }
        if manifest["records"].as_u64() != Some(records.len() as u64) {
            return Err(invalid_bundle());
        }
        (
            manifest,
            records,
            path.join("assets"),
            false,
            "realm",
            "user_id",
        )
    } else {
        let mut snapshot = read_json(path, MAX_PACKAGE_BYTES)?;
        if snapshot["format"] != 1 {
            return Err(invalid_bundle());
        }
        let records = snapshot["records"]
            .take()
            .as_array_mut()
            .map(std::mem::take)
            .ok_or_else(invalid_bundle)?;
        let parent = path.parent().ok_or_else(invalid_bundle)?;
        (
            snapshot,
            records,
            parent.join("originals"),
            true,
            "origin",
            "user",
        )
    };
    if records.len() > MAX_RECORDS {
        return Err(invalid_bundle());
    }
    let realm = manifest[realm_key].as_str().ok_or_else(invalid_bundle)?;
    let realm = crate::api::api_origin(realm).map_err(|_| invalid_bundle())?;
    Ok(Bundle {
        owner: uuid(&manifest[owner_key])?,
        realm: realm.as_str().trim_end_matches('/').to_owned(),
        records,
        assets,
        content_addressed,
        media_included: manifest["media_included"].as_bool().unwrap_or(true),
    })
}

fn originals(record: &Value) -> Result<Vec<Original>, Failure> {
    record["assets"]
        .as_array()
        .ok_or_else(invalid_bundle)?
        .iter()
        .map(|asset| {
            if !asset["user_id"].is_null() && asset["user_id"] != record["user_id"] {
                return Err(invalid_bundle());
            }
            let bounded = |key: &str, max| {
                asset[key]
                    .as_str()
                    .filter(|value| {
                        !value.is_empty()
                            && value.len() <= max
                            && !value.contains(['\0', '\r', '\n'])
                    })
                    .map(str::to_owned)
                    .ok_or_else(invalid_bundle)
            };
            let digest = bounded("sha256", 64)?.to_ascii_lowercase();
            if digest.len() != 64 || !digest.bytes().all(|byte| byte.is_ascii_hexdigit()) {
                return Err(invalid_bundle());
            }
            let size = asset["size_bytes"]
                .as_u64()
                .filter(|size| (1..=100 * 1024 * 1024).contains(size))
                .ok_or_else(invalid_bundle)?;
            Ok(Original {
                id: uuid(&asset["id"])?,
                digest,
                size,
                filename: bounded("filename", 512)?,
                mime: bounded("mime_type", 120)?,
            })
        })
        .collect()
}

fn original_path(bundle: &Bundle, asset: &Original) -> PathBuf {
    if bundle.content_addressed {
        bundle.assets.join(&asset.digest)
    } else {
        bundle.assets.join(asset.id.to_string())
    }
}

fn verified_original(path: &Path, asset: &Original) -> Result<(), Failure> {
    let file = regular_file(path, asset.size).map_err(|_| invalid_original())?;
    let mut reader = BufReader::new(file);
    let mut hash = Sha256::new();
    let size = std::io::copy(&mut reader, &mut hash).map_err(|_| invalid_original())?;
    if size != asset.size || format!("{:x}", hash.finalize()) != asset.digest {
        return Err(invalid_original());
    }
    Ok(())
}

fn mapped_asset(value: &str, assets: &BTreeMap<Uuid, String>) -> Option<String> {
    Uuid::parse_str(value)
        .ok()
        .and_then(|id| assets.get(&id))
        .cloned()
}

fn remap_transcript(transcript: &mut Value, assets: &BTreeMap<Uuid, String>) {
    if let Some(fields) = transcript.as_object_mut() {
        if let Some(target) = fields
            .remove("original_asset_id")
            .and_then(|id| id.as_str().and_then(|id| mapped_asset(id, assets)))
        {
            fields.insert("original_asset_id".into(), json!(target));
        }
        if let Some(ids) = fields.remove("original_asset_ids") {
            let mapped: Vec<_> = ids
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|id| id.as_str().and_then(|id| mapped_asset(id, assets)))
                .collect();
            if !mapped.is_empty() {
                fields.insert("original_asset_ids".into(), json!(mapped));
            }
        }
    }
}

fn destination_id(bundle: &Bundle, target: Uuid, original: Uuid) -> Uuid {
    if target == bundle.owner {
        return original;
    }
    let digest = Sha256::digest(format!(
        "tormie-import-v1\0{}\0{}\0{}\0{}",
        bundle.realm, bundle.owner, target, original
    ));
    let mut bytes = [0; 16];
    bytes.copy_from_slice(&digest[..16]);
    bytes[6] = (bytes[6] & 0x0f) | 0x80;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    Uuid::from_bytes(bytes)
}

pub(super) fn execute(
    path: &Path,
    apply: bool,
    text_only: bool,
    use_local: bool,
    connection: Connection,
) -> Result<Value, Failure> {
    let bundle = read_bundle(path)?;
    let text_only = text_only || !bundle.media_included;
    let mut ids = HashSet::new();
    let mut eligible = Vec::new();
    let mut files = BTreeMap::<PathBuf, Original>::new();
    let mut asset_metadata = BTreeMap::<Uuid, Original>::new();
    for record in &bundle.records {
        let id = uuid(&record["id"])?;
        if !ids.insert(id) || uuid(&record["user_id"])? != bundle.owner {
            return Err(invalid_bundle());
        }
        let text = record["text"]
            .as_str()
            .filter(|text| text.len() <= 1024 * 1024)
            .ok_or_else(invalid_bundle)?;
        if !matches!(
            record["kind"].as_str(),
            Some("text" | "audio" | "image" | "video" | "file")
        ) || !record["captured_at"]
            .as_str()
            .is_some_and(|date| DateTime::parse_from_rfc3339(date).is_ok())
            || !record["tags"].as_array().is_some_and(|tags| {
                tags.len() <= 200
                    && tags.iter().all(|tag| {
                        tag.as_str()
                            .is_some_and(|tag| tag.encode_utf16().count() <= 200)
                    })
            })
            || !record["meta"].is_object()
            || serde_json::to_vec(&record["meta"])
                .map_err(|_| invalid_bundle())?
                .len()
                > 1024 * 1024
        {
            return Err(invalid_bundle());
        }
        let media = if text_only {
            Vec::new()
        } else {
            originals(record)?
        };
        if text.trim().is_empty() && media.is_empty() {
            continue;
        }
        if media.len() > 100 {
            return Err(invalid_bundle());
        }
        for asset in media {
            if asset_metadata
                .entry(asset.id)
                .or_insert_with(|| asset.clone())
                != &asset
            {
                return Err(invalid_bundle());
            }
            let entry = files
                .entry(original_path(&bundle, &asset))
                .or_insert_with(|| asset.clone());
            if entry.size != asset.size || entry.digest != asset.digest {
                return Err(invalid_bundle());
            }
        }
        eligible.push((id, record));
    }
    if !files.is_empty() {
        if !fs::symlink_metadata(&bundle.assets).is_ok_and(|info| info.is_dir()) {
            return Err(invalid_original());
        }
        for (path, asset) in &files {
            verified_original(path, asset)?;
        }
    }
    let skipped = bundle.records.len() - eligible.len();
    if !apply {
        return Ok(
            json!({"dry_run":true,"notes":eligible.len(),"originals":files.len(),"skipped_without_original":skipped,"text_only":text_only}),
        );
    }
    let api = if use_local {
        local::connect(connection)?
    } else {
        connection.connect_for_write()?
    };
    api.check_scope("records:read")?;
    api.check_scope("records:write")?;
    let target = uuid(&api.session()["user"]["id"])?;
    let mut existing = HashSet::new();
    each_page(&api, "/records", &[], "records", |page| {
        for note in page {
            existing.insert(uuid(&note["id"]).map_err(|_| invalid_response())?);
        }
        Ok(())
    })?;
    let mut uploaded = BTreeMap::new();
    let mut imported = 0;
    for (id, record) in &eligible {
        let id = destination_id(&bundle, target, *id);
        if existing.contains(&id) {
            continue;
        }
        let media = if text_only {
            Vec::new()
        } else {
            originals(record)?
        };
        let mut asset_ids = Vec::new();
        let mut note_assets = BTreeMap::new();
        for asset in media {
            let stored = if let Some(id) = uploaded.get(&asset.id) {
                id
            } else {
                let id = upload(&api, original_path(&bundle, &asset), &asset)?;
                uploaded.entry(asset.id).or_insert(id)
            };
            asset_ids.push(stored.clone());
            note_assets.insert(asset.id, stored.clone());
        }
        let mut meta = record["meta"].clone();
        if let Some(values) = meta.as_object_mut() {
            let original_source = values.remove("source_id");
            values.remove("viewing_copy");
            // The original provenance remains available without colliding with existing flomo IDs.
            values.insert("tormie_import".into(), json!({"record_id":record["id"],"version":record["version"],"source_id":original_source}));
            if text_only {
                for key in ["transcript", "transcripts"] {
                    values.remove(key);
                }
            } else {
                if let Some(transcript) = values.get_mut("transcript") {
                    remap_transcript(transcript, &note_assets);
                }
                if let Some(Value::Object(transcripts)) = values.remove("transcripts") {
                    let mapped = transcripts
                        .into_iter()
                        .filter_map(|(source, mut transcript)| {
                            let target = mapped_asset(&source, &note_assets)?;
                            remap_transcript(&mut transcript, &note_assets);
                            Some((target, transcript))
                        })
                        .collect();
                    values.insert("transcripts".into(), Value::Object(mapped));
                }
            }
        }
        let body = json!({"id":id,"text":record["text"],"kind":record["kind"],"captured_at":record["captured_at"],"tags":record["tags"],"assets":asset_ids,"meta":meta});
        let receipt = api.post("/records", &body, Some(&format!("notes-import:{id}")))?;
        if receipt["record"]["id"] != id.to_string() {
            return Err(invalid_response());
        }
        imported += 1;
    }
    Ok(
        json!({"dry_run":false,"notes":eligible.len(),"imported":imported,"already_present":eligible.len()-imported,"originals_uploaded":uploaded.len(),"skipped_without_original":skipped,"text_only":text_only}),
    )
}

fn upload(api: &Api, path: PathBuf, asset: &Original) -> Result<String, Failure> {
    let filename = utf8_percent_encode(&asset.filename, FILENAME_ENCODING).to_string();
    let key = format!("notes-media:{}", asset.id);
    let result = api.upload(
        "/assets",
        regular_file(&path, asset.size)?,
        asset.size,
        &asset.mime,
        &filename,
        &asset.digest,
        &key,
    )?;
    if result["asset"]["sha256"] != asset.digest
        || result["asset"]["size_bytes"].as_u64() != Some(asset.size)
    {
        return Err(invalid_response());
    }
    Ok(uuid(&result["asset"]["id"])
        .map_err(|_| invalid_response())?
        .to_string())
}
