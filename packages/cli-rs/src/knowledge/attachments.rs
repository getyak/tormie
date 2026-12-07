use std::fs::{self, DirBuilder, File, Metadata, OpenOptions};
use std::io::{self, Read, Write};
use std::path::{Component, Path, PathBuf};

use percent_encoding::percent_decode_str;
use reqwest::{StatusCode, blocking::Response, header};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use uuid::Uuid;

use super::{SAFE_INTEGER, is_uuid};
use crate::{api::Api, error::Failure};

pub(super) fn execute(api: &Api, args: &Value) -> Result<Value, Failure> {
    let record_id = args["record_id"].as_str().unwrap();
    let version = args["version"].as_u64().unwrap();
    let saved = api.get(&format!("/records/{record_id}"), &[])?;
    let revision = if saved["record"]["version"] == version {
        Some(&saved["record"])
    } else {
        saved["versions"]
            .as_array()
            .and_then(|versions| versions.iter().find(|item| item["version"] == version))
    }
    .ok_or_else(|| {
        Failure::operational(
            "record_version_not_found",
            404,
            "Choose the exact saved note version.",
        )
    })?;
    let originals = revision["assets"]
        .as_array()
        .ok_or_else(metadata_unavailable)?;
    if let Some(asset_id) = args["asset_id"].as_str() {
        let original = originals
            .iter()
            .find(|value| identifier(value) == Some(asset_id))
            .ok_or_else(|| {
                Failure::operational(
                    "attachment_not_in_revision",
                    404,
                    "Choose an attachment returned for the requested note version.",
                )
            })?;
        let asset = read_metadata(api, original)?;
        let output = download(api, &asset, Path::new(args["output"].as_str().unwrap()))?;
        let mut receipt = asset;
        receipt["record_id"] = json!(record_id);
        receipt["version"] = json!(version);
        receipt["output"] = json!(output);
        return Ok(receipt);
    }
    let attachments = originals
        .iter()
        .map(|original| read_metadata(api, original))
        .collect::<Result<Vec<_>, _>>()?;
    Ok(json!({"record_id": record_id, "version": version, "attachments": attachments}))
}

fn identifier(value: &Value) -> Option<&str> {
    value.as_str().or_else(|| value["id"].as_str())
}

fn read_metadata(api: &Api, original: &Value) -> Result<Value, Failure> {
    let id = identifier(original)
        .filter(|id| is_uuid(id))
        .ok_or_else(|| {
            Failure::operational(
                "invalid_attachment_reference",
                502,
                "Check the saved note revision before retrieving attachments.",
            )
        })?;
    let mut hash = original["sha256"]
        .as_str()
        .map(str::to_ascii_lowercase)
        .filter(|value| is_hash(value));
    let mut size = original["size_bytes"]
        .as_u64()
        .filter(|size| *size <= SAFE_INTEGER);
    let mut filename = original["filename"].as_str().map(str::to_owned);
    let mut mime = original["mime_type"].as_str().map(str::to_owned);
    if hash.is_none() || size.is_none() {
        // Historical snapshots can retain an asset ID alone. Obtain missing
        // metadata from the authenticated original without downloading it.
        let response = asset_response(api.head(&format!("/assets/{id}")))?;
        let headers = response.headers();
        let served_hash = headers
            .get(header::ETAG)
            .and_then(|header| header.to_str().ok())
            .and_then(|etag| etag.strip_prefix('"')?.strip_suffix('"'))
            .filter(|value| is_hash(value));
        let served_size = headers
            .get(header::CONTENT_LENGTH)
            .and_then(|header| header.to_str().ok())
            .and_then(|length| length.parse::<u64>().ok())
            .filter(|size| *size <= SAFE_INTEGER);
        if hash
            .as_deref()
            .zip(served_hash)
            .is_some_and(|(saved, served)| saved != served)
            || size
                .zip(served_size)
                .is_some_and(|(saved, served)| saved != served)
        {
            return Err(integrity_failed());
        }
        hash = hash.or_else(|| served_hash.map(str::to_owned));
        size = size.or(served_size);
        if filename.is_none() {
            filename = headers
                .get(header::CONTENT_DISPOSITION)
                .and_then(|header| header.to_str().ok())
                .and_then(decode_filename);
        }
        if mime.is_none() {
            mime = headers
                .get(header::CONTENT_TYPE)
                .and_then(|header| header.to_str().ok())
                .map(str::to_owned);
        }
    }
    Ok(json!({
        "id": id,
        "filename": filename,
        "mime_type": mime,
        "sha256": hash.ok_or_else(metadata_unavailable)?,
        "size_bytes": size.ok_or_else(metadata_unavailable)?
    }))
}

fn decode_filename(disposition: &str) -> Option<String> {
    let name = disposition.rsplit_once(';')?.1.trim_start();
    let (key, encoded) = name.split_once('=')?;
    if !key.eq_ignore_ascii_case("filename*") {
        return None;
    }
    let (encoding, encoded) = encoded.split_once("''")?;
    if !encoding.eq_ignore_ascii_case("utf-8") {
        return None;
    }
    percent_decode_str(encoded)
        .decode_utf8()
        .ok()
        .map(|name| name.into_owned())
}

fn is_hash(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
}

fn asset_response(response: Result<Response, Failure>) -> Result<Response, Failure> {
    let error = |status| {
        Failure::operational(
            "attachment_unavailable",
            status,
            "Verify the original is still available for this exact note version.",
        )
    };
    match response {
        Ok(response) if response.status() == StatusCode::OK => Ok(response),
        Ok(response) => Err(error(response.status().as_u16())),
        Err(failure) if failure.http_status != 0 && failure.code != "redirect_rejected" => {
            Err(error(failure.http_status))
        }
        Err(failure) => Err(failure),
    }
}

fn download(api: &Api, asset: &Value, requested: &Path) -> Result<PathBuf, Failure> {
    let requested = absolute(requested).map_err(|_| output_error())?;
    let filename = requested.file_name().ok_or_else(output_error)?;
    let requested_parent = requested.parent().ok_or_else(output_error)?;
    let parent = requested_parent
        .canonicalize()
        .map_err(|_| output_error())?;
    let directory = fs::metadata(&parent).map_err(|_| output_error())?;
    if !directory.is_dir() {
        return Err(output_error());
    }
    let output = parent.join(filename);
    let staging = Staging::new(&parent)?;
    let mut stream =
        asset_response(api.download(&format!("/assets/{}", asset["id"].as_str().unwrap())))?;
    let mut file = staging.open()?;
    verify_original(
        &mut stream,
        &mut file,
        asset["size_bytes"].as_u64().unwrap(),
        asset["sha256"].as_str().unwrap(),
    )?;
    file.sync_all().map_err(|_| output_error())?;
    drop(file);

    let current_parent = fs::metadata(&parent).ok();
    if current_parent
        .as_ref()
        .is_none_or(|current| !same_directory(&directory, current))
        || requested_parent.canonicalize().ok().as_ref() != Some(&parent)
    {
        return Err(Failure::operational(
            "attachment_output_changed",
            409,
            "Choose a stable local output directory and try again.",
        ));
    }
    fs::hard_link(&staging.file, &output).map_err(|error| {
        if error.kind() == io::ErrorKind::AlreadyExists {
            Failure::operational("attachment_output_exists", 409, "Choose a new output path.")
        } else {
            output_error()
        }
    })?;
    Ok(output)
}

fn absolute(path: &Path) -> io::Result<PathBuf> {
    let input = if path.is_absolute() {
        path.to_owned()
    } else {
        std::env::current_dir()?.join(path)
    };
    let mut normalized = PathBuf::new();
    for component in input.components() {
        match component {
            Component::ParentDir => {
                normalized.pop();
            }
            Component::CurDir => {}
            _ => normalized.push(component),
        }
    }
    Ok(normalized)
}

#[cfg(unix)]
fn same_directory(left: &Metadata, right: &Metadata) -> bool {
    use std::os::unix::fs::MetadataExt;
    right.is_dir() && left.dev() == right.dev() && left.ino() == right.ino()
}

#[cfg(not(unix))]
fn same_directory(left: &Metadata, right: &Metadata) -> bool {
    right.is_dir() && left.created().ok() == right.created().ok()
}

struct Staging {
    directory: PathBuf,
    file: PathBuf,
}

impl Staging {
    fn new(parent: &Path) -> Result<Self, Failure> {
        let directory = parent.join(format!(".tormie-attachment-{}", Uuid::new_v4()));
        let mut builder = DirBuilder::new();
        #[cfg(unix)]
        {
            use std::os::unix::fs::DirBuilderExt;
            builder.mode(0o700);
        }
        builder.create(&directory).map_err(|_| output_error())?;
        let file = directory.join("original");
        Ok(Self { directory, file })
    }

    fn open(&self) -> Result<File, Failure> {
        let mut options = OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        options.open(&self.file).map_err(|_| output_error())
    }
}

impl Drop for Staging {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.file);
        let _ = fs::remove_dir(&self.directory);
    }
}

fn verify_original(
    input: &mut impl Read,
    file: &mut impl Write,
    size: u64,
    hash: &str,
) -> Result<(), Failure> {
    let mut digest = Sha256::new();
    let mut bytes = 0_u64;
    let mut buffer = [0; 64 * 1024];
    loop {
        let available = input.read(&mut buffer).map_err(|_| integrity_failed())?;
        if available == 0 {
            break;
        }
        bytes += available as u64;
        if bytes > size {
            return Err(integrity_failed());
        }
        let chunk = &buffer[..available];
        digest.update(chunk);
        file.write_all(chunk).map_err(|_| output_error())?;
    }
    if bytes != size || format!("{:x}", digest.finalize()) != hash {
        return Err(integrity_failed());
    }
    Ok(())
}

fn metadata_unavailable() -> Failure {
    Failure::operational(
        "attachment_metadata_unavailable",
        502,
        "Inspect the note and its saved attachments before retrying.",
    )
}

fn integrity_failed() -> Failure {
    Failure::operational(
        "attachment_integrity_failed",
        502,
        "The original bytes differ from the saved size or digest. Verify the service before retrying.",
    )
}

fn output_error() -> Failure {
    Failure::operational(
        "attachment_output_unavailable",
        409,
        "Choose a writable, stable local directory for the original.",
    )
}
