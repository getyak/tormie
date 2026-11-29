use super::private_output::{create_file, ensure_directory, make_directory, private_path};
use super::{checked_array, identifier, invalid_response};
use crate::api::Api;
use crate::error::Failure;
use chrono::{DateTime, SecondsFormat, Utc};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, HashSet};
use std::fs::{self, File};
use std::io::{BufWriter, Read, Write};
use std::path::Path;
use std::time::SystemTime;
use uuid::Uuid;

pub(super) fn execute(
    api: &Api,
    output: &Path,
    notes: bool,
    text_only: bool,
) -> Result<Value, Failure> {
    api.check_scope("records:read")?;
    if !notes {
        api.check_scope("messages:read")?;
    }
    let user = identifier(&api.session()["user"]["id"])?;
    let destination = private_path(output).map_err(|_| output_unavailable())?;
    let output = destination.to_str().ok_or_else(output_unavailable)?;
    let parent = destination.parent().ok_or_else(output_unavailable)?;
    ensure_directory(parent).map_err(|_| output_unavailable())?;
    make_directory(&destination).map_err(|_| output_unavailable())?;
    if notes {
        return export_notes(api, &destination, user, text_only);
    }

    let mut asset_info = BTreeMap::new();
    let mut records = 0;
    let mut versions = 0;
    let mut record_file = output_file(&destination, "records.jsonl")?;
    each_page(api, "/records", &[], "records", |page| {
        for record in page {
            let id = identifier(&record["id"])?;
            let detail = api.get(&format!("/records/{id}"), &[])?;
            if detail["record"]["id"] != id {
                return Err(invalid_response());
            }
            let history = if detail["versions"].is_null() {
                &[]
            } else {
                checked_array(&detail, "versions")?
            };
            for value in std::iter::once(&detail["record"]).chain(history) {
                if value["assets"].is_null() {
                    continue;
                }
                for candidate in checked_array(value, "assets")? {
                    collect_asset(&mut asset_info, candidate)?;
                }
            }
            write_line(&mut record_file, &detail)?;
            records += 1;
            versions += history.len();
        }
        Ok(())
    })?;
    record_file.flush().map_err(|_| write_failed())?;

    let listing = api.get("/conversations", &[])?;
    let conversations = checked_array(&listing, "conversations")?;
    write_json(
        &destination,
        "conversations.json",
        &listing["conversations"],
        false,
    )?;
    let mut messages = 0;
    let mut message_file = output_file(&destination, "messages.jsonl")?;
    for conversation in conversations {
        let id = identifier(&conversation["id"])?;
        each_page(
            api,
            "/messages",
            &[("conversation_id", id)],
            "messages",
            |page| {
                for message in page {
                    write_line(&mut message_file, message)?;
                    messages += 1;
                }
                Ok(())
            },
        )?;
    }
    message_file.flush().map_err(|_| write_failed())?;

    let mut unattached = Vec::new();
    each_page(
        api,
        "/assets",
        &[("unattached", "true")],
        "assets",
        |page| {
            for candidate in page {
                collect_asset(&mut asset_info, candidate)?;
                unattached.push(candidate.clone());
            }
            Ok(())
        },
    )?;
    let unattached_count = unattached.len();
    write_json(
        &destination,
        "unattached-assets.json",
        &Value::Array(unattached),
        false,
    )?;
    let assets = destination.join("assets");
    make_directory(&assets).map_err(|_| write_failed())?;
    for (id, asset) in &asset_info {
        save_asset(api, &assets, id, asset)?;
    }

    let mut manifest = json!({
        "format": "tormie-workspace-export-v1",
        "created_at": DateTime::<Utc>::from(SystemTime::now()).to_rfc3339_opts(SecondsFormat::Millis, true),
        "realm": api.origin(),
        "user_id": user,
        "records": records,
        "versions": versions,
        "conversations": conversations.len(),
        "messages": messages,
        "assets": asset_info.len(),
        "unattached_assets": unattached_count,
    });
    publish_manifest(&destination, &manifest)?;
    manifest["exported"] = json!(true);
    manifest["output"] = json!(output);
    Ok(manifest)
}

fn export_notes(
    api: &Api,
    destination: &Path,
    user: &str,
    text_only: bool,
) -> Result<Value, Failure> {
    let mut asset_info = BTreeMap::new();
    let mut ids = HashSet::new();
    let mut record_file = output_file(destination, "records.jsonl")?;
    each_page(api, "/records", &[], "records", |page| {
        for record in page {
            let id = identifier(&record["id"])?;
            if !ids.insert(id.to_owned()) || record["user_id"] != user {
                return Err(invalid_response());
            }
            for asset in checked_array(record, "assets")? {
                collect_asset(&mut asset_info, asset)?;
            }
            write_line(&mut record_file, &json!({"record": record}))?;
        }
        Ok(())
    })?;
    record_file.flush().map_err(|_| write_failed())?;
    if !text_only {
        let assets = destination.join("assets");
        make_directory(&assets).map_err(|_| write_failed())?;
        for (id, asset) in &asset_info {
            save_asset(api, &assets, id, asset)?;
        }
    }
    let mut manifest = json!({
        "format": "tormie-notes-export-v1", "realm": api.origin(), "user_id": user,
        "created_at": DateTime::<Utc>::from(SystemTime::now()).to_rfc3339_opts(SecondsFormat::Millis, true),
        "records": ids.len(), "assets": asset_info.len(), "media_included": !text_only,
    });
    publish_manifest(destination, &manifest)?;
    manifest["exported"] = json!(true);
    manifest["output"] = json!(destination);
    Ok(manifest)
}

pub(super) fn each_page(
    api: &Api,
    path: &str,
    filters: &[(&str, &str)],
    field: &str,
    mut visit: impl FnMut(&[Value]) -> Result<(), Failure>,
) -> Result<(), Failure> {
    let mut cursor = None::<String>;
    let mut seen = HashSet::new();
    loop {
        let mut query = filters.to_vec();
        query.push(("limit", "100"));
        if let Some(cursor) = &cursor {
            query.push(("cursor", cursor));
        }
        let page = api.get(path, &query)?;
        visit(checked_array(&page, field)?)?;
        cursor = match &page["next_cursor"] {
            Value::Null => break,
            Value::String(next) if next.is_empty() => break,
            Value::String(next) if seen.insert(next.clone()) => Some(next.clone()),
            _ => return Err(invalid_response()),
        };
    }
    Ok(())
}

struct Asset {
    sha256: String,
    size: u64,
}

fn collect_asset(assets: &mut BTreeMap<String, Asset>, value: &Value) -> Result<(), Failure> {
    let id = identifier(&value["id"]).map_err(|_| missing_metadata())?;
    let sha256 = value["sha256"]
        .as_str()
        .filter(|hash| hash.len() == 64 && hash.bytes().all(|ch| ch.is_ascii_hexdigit()))
        .ok_or_else(missing_metadata)?;
    let size = value["size_bytes"]
        .as_u64()
        .filter(|size| *size < (1_u64 << 53))
        .ok_or_else(missing_metadata)?;
    if !value["filename"].is_string() || !value["mime_type"].is_string() {
        return Err(missing_metadata());
    }
    if let Some(existing) = assets.get(id) {
        if !existing.sha256.eq_ignore_ascii_case(sha256) || existing.size != size {
            return Err(missing_metadata());
        }
    } else {
        assets.insert(
            id.to_owned(),
            Asset {
                sha256: sha256.to_ascii_lowercase(),
                size,
            },
        );
    }
    Ok(())
}

fn save_asset(api: &Api, directory: &Path, id: &str, asset: &Asset) -> Result<(), Failure> {
    let path = directory.join(id);
    let mut response = api.download(&format!("/assets/{id}"))?;
    let mut file = create_file(&path).map_err(|_| write_failed())?;
    let mut hash = Sha256::new();
    let mut total = 0_u64;
    let mut buffer = [0_u8; 64 * 1024];
    loop {
        let size = response
            .read(&mut buffer)
            .map_err(|_| media_verification_failed())?;
        if size == 0 {
            break;
        }
        total += size as u64;
        if total > asset.size {
            return Err(media_verification_failed());
        }
        hash.update(&buffer[..size]);
        file.write_all(&buffer[..size])
            .map_err(|_| write_failed())?;
    }
    if total != asset.size || format!("{:x}", hash.finalize()) != asset.sha256 {
        return Err(media_verification_failed());
    }
    Ok(())
}

fn output_file(directory: &Path, name: &str) -> Result<BufWriter<File>, Failure> {
    create_file(&directory.join(name))
        .map(BufWriter::new)
        .map_err(|_| write_failed())
}

fn write_line(writer: &mut impl Write, value: &Value) -> Result<(), Failure> {
    serde_json::to_writer(&mut *writer, value).map_err(|_| write_failed())?;
    writer.write_all(b"\n").map_err(|_| write_failed())
}

fn write_json(directory: &Path, name: &str, value: &Value, pretty: bool) -> Result<(), Failure> {
    let mut file = output_file(directory, name)?;
    if pretty {
        serde_json::to_writer_pretty(&mut file, value)
    } else {
        serde_json::to_writer(&mut file, value)
    }
    .map_err(|_| write_failed())?;
    file.flush().map_err(|_| write_failed())
}

fn publish_manifest(destination: &Path, manifest: &Value) -> Result<(), Failure> {
    let name = format!(".manifest-{}.tmp", Uuid::new_v4());
    let pending = destination.join(&name);
    let result = write_json(destination, &name, manifest, true).and_then(|()| {
        fs::rename(&pending, destination.join("manifest.json")).map_err(|_| write_failed())
    });
    if result.is_err() {
        let _ = fs::remove_file(&pending);
    }
    result
}

fn output_unavailable() -> Failure {
    Failure::operational(
        "export_output_unavailable",
        409,
        "Choose a new directory under an ignored .private directory with no symbolic links.",
    )
}

fn write_failed() -> Failure {
    Failure::operational(
        "export_write_failed",
        0,
        "Check the private destination and disk space. Retry with a new output directory.",
    )
}

fn missing_metadata() -> Failure {
    Failure::operational(
        "export_asset_metadata_invalid",
        422,
        "Resolve legacy, conflicting or incomplete original asset references before exporting.",
    )
}

fn media_verification_failed() -> Failure {
    Failure::operational(
        "export_media_verification_failed",
        422,
        "Check that the service can return the verified original bytes. Retry with a new output directory.",
    )
}
