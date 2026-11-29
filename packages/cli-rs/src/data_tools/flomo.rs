use super::{connected, identifier, invalid_response};
use crate::api::{Api, Connection};
use crate::error::Failure;
use archive::{Archive, archive_digest, verified_file};
use chrono_tz::Tz;
use document::Record;
use percent_encoding::{AsciiSet, NON_ALPHANUMERIC, utf8_percent_encode};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, HashMap};
use std::io::{self, Read};
use std::path::Path;
use std::time::Duration;
use uuid::Uuid;

mod archive;
mod document;

// Match encodeURIComponent for original attachment filenames sent in the upload headers.
pub(super) const FILENAME_ENCODING: &AsciiSet = &NON_ALPHANUMERIC
    .remove(b'-')
    .remove(b'_')
    .remove(b'.')
    .remove(b'!')
    .remove(b'~')
    .remove(b'*')
    .remove(b'\'')
    .remove(b'(')
    .remove(b')');

pub(super) fn execute(
    input: &Path,
    timezone: &str,
    apply: bool,
    batch_size: usize,
    connection: Connection,
) -> Result<Value, Failure> {
    let zone = timezone.parse::<Tz>().map_err(|_| invalid_archive())?;
    let archive_sha = archive_digest(input)?;
    let mut archive = Archive::open(input)?;
    let html = archive.html()?;
    let summary = document::read(&html, zone, |path| archive.media(path), |_| Ok(()))?;
    let mut media_kinds = BTreeMap::new();
    for media in archive.media.values() {
        *media_kinds.entry(media.kind).or_insert(0) += 1;
    }
    let inventory = json!({
        "format": "tormie-flomo-import-v1",
        "archiveSha256": archive_sha,
        "records": summary.records,
        "duplicateRecords": summary.duplicates,
        "days": summary.days.len(),
        "uniqueTags": summary.unique_tags.len(),
        "mediaFiles": archive.media.len(),
        "mediaReferences": summary.media_references,
        "unreferencedFiles": archive.files - 1 - archive.media.len(),
        "mediaKinds": media_kinds,
        "mediaBytes": archive.media.values().map(|media| media.size).sum::<u64>(),
        "entryCount": archive.entry_count(),
        "expandedBytes": archive.total,
        "timezone": timezone,
        "timezoneInferred": true,
        "earliest": summary.earliest,
        "latest": summary.latest,
    });
    if !apply {
        ensure_unchanged(input, &archive_sha)?;
        return Ok(json!({"dryRun": true, "inventory": inventory}));
    }
    let api = connected(connection)?;
    api.check_scope("records:write")?;
    let user = identifier(&api.session()["user"]["id"])?;
    let stage = archive.stage(&archive_sha)?;
    ensure_unchanged(input, &archive_sha)?;

    let mut importer = Importer {
        api: &api,
        staging: &stage,
        timezone,
        archive_sha: &archive_sha,
        invocation: Uuid::new_v4(),
        uploaded: HashMap::new(),
        batch: Vec::with_capacity(batch_size),
        batch_size,
        imported: 0,
        duplicates: 0,
        batches: 0,
    };
    let applied = document::read(
        &html,
        zone,
        |path| archive.media(path),
        |record| importer.add(record),
    )?;
    importer.flush()?;
    if applied.records != summary.records
        || importer.imported + importer.duplicates != summary.records as u64
    {
        return Err(invalid_response());
    }
    Ok(json!({
        "dryRun": false,
        "inventory": inventory,
        "imported": importer.imported,
        "duplicates": importer.duplicates,
        "batches": importer.batches,
        "uploadedMedia": importer.uploaded.len(),
        "workspaceUserId": user,
    }))
}

struct Importer<'a> {
    api: &'a Api,
    staging: &'a Path,
    timezone: &'a str,
    archive_sha: &'a str,
    invocation: Uuid,
    uploaded: HashMap<String, Value>,
    batch: Vec<Value>,
    batch_size: usize,
    imported: u64,
    duplicates: u64,
    batches: usize,
}

impl Importer<'_> {
    fn add(&mut self, record: Record<'_>) -> Result<(), Failure> {
        let mut assets = Vec::with_capacity(record.media.len());
        for media in &record.media {
            let identity = stable_key("media", &json!([media.sha256, media.original_filename]));
            if !self.uploaded.contains_key(&identity) {
                let path = self.staging.join(&media.sha256);
                let filename =
                    utf8_percent_encode(&media.original_filename, FILENAME_ENCODING).to_string();
                let result = retry(|| {
                    let file = verified_file(&path, media)?;
                    self.api.upload(
                        "/assets",
                        file,
                        media.size,
                        media.mime_type,
                        &filename,
                        &media.sha256,
                        &identity,
                    )
                })?;
                let asset = &result["asset"];
                if asset["sha256"] != media.sha256
                    || asset["size_bytes"] != media.size
                    || identifier(&asset["id"]).is_err()
                {
                    return Err(Failure::operational(
                        "flomo_upload_verification_failed",
                        422,
                        "Check that the service stored the original attachment checksum and byte size.",
                    ));
                }
                self.uploaded.insert(identity.clone(), asset.clone());
            }
            assets.push(self.uploaded[&identity].clone());
        }
        let mut kind = "text";
        if let Some(first) = record.media.first()
            && record.text.is_empty()
            && record.media.iter().all(|media| media.kind == first.kind)
        {
            kind = if first.kind == "photo" {
                "image"
            } else {
                first.kind
            };
        }
        self.batch.push(json!({
            "text": record.text,
            "kind": kind,
            "captured_at": record.captured_at,
            "tags": record.tags,
            "assets": assets,
            "meta": {
                "schema_version": 1,
                "source": "flomo",
                "source_id": record.source_id,
                "source_hash": record.source_hash,
                "timezone": self.timezone,
                "timezone_inferred": true,
                "original_timestamp": record.timestamp,
                "original_id": record.original_id,
                "original_html": record.html,
                "original_media": record.media,
                "source_index": record.index,
                "duplicate_ordinal": record.ordinal,
                "import_archive_sha256": self.archive_sha,
            },
        }));
        if self.batch.len() == self.batch_size {
            self.flush()?;
        }
        Ok(())
    }

    fn flush(&mut self) -> Result<(), Failure> {
        if self.batch.is_empty() {
            return Ok(());
        }
        let source_keys = self
            .batch
            .iter()
            .map(|record| json!([record["meta"]["source_id"], record["meta"]["source_hash"]]))
            .collect();
        let batch_id = stable_key("flomo", &Value::Array(source_keys));
        // A retry shares this exact receipt. A fresh run gets an inventory of source duplicates from the service.
        let key = format!("{}:{batch_id}", self.invocation);
        let body = json!({"records": self.batch, "batch_id": batch_id});
        let result = retry(|| self.api.post("/records/import", &body, Some(&key)))?;
        let imported = result["imported"].as_u64().ok_or_else(invalid_response)?;
        let duplicates = result["duplicates"].as_u64().ok_or_else(invalid_response)?;
        if imported.checked_add(duplicates) != Some(self.batch.len() as u64) {
            return Err(invalid_response());
        }
        self.imported += imported;
        self.duplicates += duplicates;
        self.batches += 1;
        self.batch.clear();
        Ok(())
    }
}

fn retry<T>(mut operation: impl FnMut() -> Result<T, Failure>) -> Result<T, Failure> {
    for delay in [250, 500] {
        match operation() {
            Err(error)
                if matches!(
                    error.http_status,
                    0 | 408 | 425 | 429 | 500 | 502 | 503 | 504
                ) =>
            {
                std::thread::sleep(Duration::from_millis(delay));
            }
            result => return result,
        }
    }
    operation()
}

fn ensure_unchanged(input: &Path, digest: &str) -> Result<(), Failure> {
    if archive_digest(input)? != digest {
        return Err(Failure::operational(
            "flomo_archive_changed",
            409,
            "Retry with an unchanged flomo ZIP.",
        ));
    }
    Ok(())
}

fn stable_key(namespace: &str, value: &Value) -> String {
    format!("{namespace}:{}", sha256(value.to_string().as_bytes()))
}

fn sha256(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

fn digest(mut input: impl Read) -> io::Result<String> {
    let mut hash = Sha256::new();
    io::copy(&mut input, &mut hash)?;
    Ok(format!("{:x}", hash.finalize()))
}

fn invalid_archive() -> Failure {
    Failure::operational(
        "flomo_validation_failed",
        422,
        "Check ZIP safety, UTF-8, timestamps, media and the selected timezone.",
    )
}
