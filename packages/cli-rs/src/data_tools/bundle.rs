use super::{checked_array, flomo::FILENAME_ENCODING, invalid_response, local};
use crate::{
    api::{Api, Connection},
    error::Failure,
};
use chrono::DateTime;
use percent_encoding::utf8_percent_encode;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, BTreeSet, HashSet},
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

#[derive(Clone, PartialEq, Eq, serde::Serialize)]
struct Original {
    id: Uuid,
    #[serde(rename = "sha256")]
    digest: String,
    #[serde(rename = "size_bytes")]
    size: u64,
    filename: String,
    #[serde(rename = "mime_type")]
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
        let version = record["version"]
            .as_u64()
            .filter(|&version| (1..=(1u64 << 53) - 1).contains(&version))
            .ok_or_else(invalid_bundle)?;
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
        let media = originals(record)?;
        if text.trim().is_empty() && (text_only || media.is_empty()) {
            continue;
        }
        if media.len() > 100 {
            return Err(invalid_bundle());
        }
        for asset in &media {
            if asset_metadata
                .entry(asset.id)
                .or_insert_with(|| asset.clone())
                != asset
            {
                return Err(invalid_bundle());
            }
            if !text_only {
                let entry = files
                    .entry(original_path(&bundle, asset))
                    .or_insert_with(|| asset.clone());
                if entry.size != asset.size || entry.digest != asset.digest {
                    return Err(invalid_bundle());
                }
            }
        }
        eligible.push((id, version, record, media));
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
    let total = eligible.len();
    let mut importer = Importer {
        api: &api,
        bundle: &bundle,
        target,
        text_only,
        asset_metadata,
        uploaded: BTreeSet::new(),
        report: Report::default(),
    };
    let mut batch = Vec::new();
    let mut batch_bytes = 0;
    for (id, version, record, assets) in eligible {
        let value = json!({"source_record_id":id,"source_version":version,"text":record["text"],
            "kind":record["kind"],"captured_at":record["captured_at"],
            "tags":record["tags"],"assets":assets,"meta":record["meta"]});
        let bytes = serde_json::to_vec(&value)
            .map_err(|_| invalid_bundle())?
            .len()
            + 1;
        if !batch.is_empty() && (batch.len() == 100 || batch_bytes + bytes > 4 * 1024 * 1024) {
            importer.apply(std::mem::take(&mut batch))?;
            batch_bytes = 0;
        }
        batch.push(value);
        batch_bytes += bytes;
    }
    if !batch.is_empty() {
        importer.apply(batch)?;
    }
    let report = &importer.report;
    Ok(
        json!({"dry_run":false,"notes":total,"imported":report.imported,"updated":report.updated,
            "newer":report.newer,"originals_restored":report.originals_restored,
            "already_present":report.already_present,"older":report.older,"conflicts":report.conflicts.len(),
            "conflict_details":report.conflicts,"originals_uploaded":importer.uploaded.len(),
            "skipped_without_original":skipped,"text_only":text_only}),
    )
}

#[derive(Default)]
struct Report {
    imported: usize,
    updated: usize,
    newer: usize,
    originals_restored: usize,
    already_present: usize,
    older: usize,
    conflicts: Vec<Value>,
}

type MediaKey = (String, String, u64);

struct Importer<'a> {
    api: &'a Api,
    bundle: &'a Bundle,
    target: Uuid,
    text_only: bool,
    asset_metadata: BTreeMap<Uuid, Original>,
    uploaded: BTreeSet<MediaKey>,
    report: Report,
}

impl Importer<'_> {
    fn apply(&mut self, mut pending: Vec<Value>) -> Result<(), Failure> {
        for _ in 0..3 {
            let body = json!({
                "source":{"realm":self.bundle.realm,"user_id":self.bundle.owner},
                "text_only":self.text_only, "records":pending,
            });
            let response = self
                .api
                .post("/records/bundle-import", &body, None)
                .map_err(|error| {
                    if error.http_status == 404 {
                        Failure::operational(
                            "bundle_import_unavailable",
                            404,
                            "Use a Tormie service that supports version-aware bundle imports.",
                        )
                    } else {
                        error
                    }
                })?;
            let results = checked_array(&response, "results")?;
            if results.len() != pending.len() {
                return Err(invalid_response());
            }
            let mut retry = Vec::new();
            let mut files = BTreeMap::<MediaKey, Uuid>::new();
            for (record, result) in pending.into_iter().zip(results) {
                let id = uuid(&record["source_record_id"])?;
                if result["source_record_id"] != record["source_record_id"]
                    || result["source_version"] != record["source_version"]
                    || result["record_id"]
                        != destination_id(self.bundle, self.target, id).to_string()
                {
                    return Err(invalid_response());
                }
                if result["status"] == "originals_required" {
                    let required = checked_array(result, "original_ids")?;
                    let originals = checked_array(&record, "assets")?;
                    if self.text_only || required.is_empty() {
                        return Err(invalid_response());
                    }
                    for id in required {
                        if !originals.iter().any(|asset| &asset["id"] == id) {
                            return Err(invalid_response());
                        }
                        let id = uuid(id).map_err(|_| invalid_response())?;
                        let asset = self.asset_metadata.get(&id).ok_or_else(invalid_response)?;
                        files.insert(
                            (asset.digest.clone(), asset.filename.clone(), asset.size),
                            id,
                        );
                    }
                    retry.push(record);
                } else {
                    self.record_result(result)?;
                }
            }
            if retry.is_empty() {
                return Ok(());
            }
            for (key, id) in files {
                let asset = self.asset_metadata.get(&id).ok_or_else(invalid_response)?;
                upload(self.api, original_path(self.bundle, asset), asset)?;
                self.uploaded.insert(key);
            }
            pending = retry;
        }
        Err(Failure::operational(
            "originals_not_available",
            503,
            "Retry the import after the service can retain uploaded originals.",
        ))
    }

    fn record_result(&mut self, result: &Value) -> Result<(), Failure> {
        let source_version = result["source_version"]
            .as_u64()
            .ok_or_else(invalid_response)?;
        if result["previous_source_version"]
            .as_u64()
            .is_some_and(|version| source_version > version)
        {
            self.report.newer += 1;
        }
        match result["status"].as_str() {
            Some("imported") => self.report.imported += 1,
            Some("updated") => self.report.updated += 1,
            Some("originals_restored") => self.report.originals_restored += 1,
            Some("already_present") => self.report.already_present += 1,
            Some("older") => self.report.older += 1,
            Some("conflict") => self.report.conflicts.push(json!({
                "source_record_id":result["source_record_id"],"source_version":result["source_version"],
                "record_id":result["record_id"],"destination_version":result["destination_version"],
                "previous_source_version":result["previous_source_version"],
                "reason":result["reason"].as_str().ok_or_else(invalid_response)?,
            })),
            _ => return Err(invalid_response()),
        }
        Ok(())
    }
}

fn upload(api: &Api, path: PathBuf, asset: &Original) -> Result<(), Failure> {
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
    uuid(&result["asset"]["id"]).map_err(|_| invalid_response())?;
    Ok(())
}
