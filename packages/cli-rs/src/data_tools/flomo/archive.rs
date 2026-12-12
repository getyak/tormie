use super::{digest, invalid_archive};
use crate::data_tools::private_output::{create_file, ensure_directory, private_path};
use crate::error::Failure;
use percent_encoding::percent_decode_str;
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::fs::{self, File};
use std::io::{self, BufReader, Read, Seek, Write};
use std::path::{Path, PathBuf};
use uuid::Uuid;
use zip::ZipArchive;

const MAX_ENTRIES: usize = 100_000;
const MAX_ENTRY: u64 = 200 * 1024 * 1024;
const MAX_TOTAL: u64 = 2 * 1024 * 1024 * 1024;
const MAX_HTML: u64 = 32 * 1024 * 1024;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Media {
    pub source_entry: String,
    pub original_filename: String,
    pub sha256: String,
    pub size: u64,
    pub mime_type: &'static str,
    pub kind: &'static str,
    pub original_reference: String,
}

struct Entry {
    index: usize,
    size: u64,
    directory: bool,
}

pub(super) struct Archive {
    zip: ZipArchive<BufReader<File>>,
    entries: BTreeMap<String, Entry>,
    pub html_entry: String,
    pub total: u64,
    pub files: usize,
    pub media: BTreeMap<String, Media>,
}

impl Archive {
    pub fn open(input: &Path) -> Result<Self, Failure> {
        let input = open_archive(input)?;
        if !input.metadata().map_err(|_| invalid_archive())?.is_file() {
            return Err(invalid_archive());
        }
        let mut zip = ZipArchive::new(BufReader::new(input)).map_err(|_| invalid_archive())?;
        if zip.len() > MAX_ENTRIES || zip.has_duplicate_names() {
            return Err(invalid_archive());
        }
        zip.validate_header_consistency()
            .map_err(|_| invalid_archive())?;
        let mut entries = BTreeMap::new();
        let mut files = 0;
        let mut total = 0;
        let mut html_entry = None;
        for index in 0..zip.len() {
            let entry = zip.by_index_data(index).map_err(|_| invalid_archive())?;
            let name = safe_name(&entry.name().map_err(|_| invalid_archive())?)?;
            let size = entry.size();
            let directory = entry.is_dir();
            if entry.encrypted()
                || !matches!(
                    (entry.external_attributes() >> 16) & 0o170_000,
                    0 | 0o100_000 | 0o040_000
                )
                || size > MAX_ENTRY
                || size
                    > entry
                        .compressed_size()
                        .saturating_mul(1000)
                        .max(1024 * 1024)
                || entries
                    .insert(
                        name.clone(),
                        Entry {
                            index,
                            size,
                            directory,
                        },
                    )
                    .is_some()
            {
                return Err(invalid_archive());
            }
            total += size;
            if total > MAX_TOTAL {
                return Err(invalid_archive());
            }
            if !directory {
                files += 1;
                if name.to_ascii_lowercase().ends_with(".html")
                    && (size > MAX_HTML || html_entry.replace(name).is_some())
                {
                    return Err(invalid_archive());
                }
            }
        }
        Ok(Self {
            zip,
            entries,
            html_entry: html_entry.ok_or_else(invalid_archive)?,
            total,
            files,
            media: BTreeMap::new(),
        })
    }

    pub fn entry_count(&self) -> usize {
        self.entries.len()
    }

    pub fn html(&mut self) -> Result<String, Failure> {
        let entry = &self.entries[&self.html_entry];
        let mut bytes = Vec::with_capacity(entry.size as usize);
        stream_entry(&mut self.zip, entry, &mut bytes)?;
        String::from_utf8(bytes).map_err(|_| invalid_archive())
    }

    pub fn media(&mut self, reference: &str) -> Result<Media, Failure> {
        if reference.chars().any(char::is_control) {
            return Err(invalid_archive());
        }
        let path = match reference.split_once('#') {
            None => reference,
            Some((path, "")) => path,
            _ => return Err(invalid_archive()),
        };
        let path = match path.split_once('?') {
            None => path,
            Some((path, "")) => path,
            _ => return Err(invalid_archive()),
        };
        let relative = percent_decode_str(path.trim_start_matches(' ')).decode_utf8_lossy();
        safe_name(&relative)?;
        let name = match self.html_entry.rsplit_once('/') {
            Some((root, _)) => safe_name(&format!("{root}/{relative}"))?,
            None => safe_name(&relative)?,
        };
        let entry = self
            .entries
            .get(&name)
            .filter(|entry| !entry.directory && name != self.html_entry)
            .ok_or_else(invalid_archive)?;
        if !self.media.contains_key(&name) {
            let mut hash = Sha256::new();
            stream_entry(&mut self.zip, entry, &mut hash)?;
            let (mime_type, kind) = media_type(&name);
            let original_filename = name
                .rsplit('/')
                .next()
                .ok_or_else(invalid_archive)?
                .to_owned();
            self.media.insert(
                name.clone(),
                Media {
                    source_entry: name.clone(),
                    original_filename,
                    sha256: format!("{:x}", hash.finalize()),
                    size: entry.size,
                    mime_type,
                    kind,
                    original_reference: String::new(),
                },
            );
        }
        let mut media = self.media[&name].clone();
        media.original_reference = reference.to_owned();
        Ok(media)
    }

    pub fn stage(&mut self, hash: &str) -> Result<PathBuf, Failure> {
        let root = std::env::var_os("DEV_ARTIFACT_DIR")
            .map(PathBuf::from)
            .unwrap_or_default();
        let directory = private_path(&root.join(".private/imports").join(hash).join("assets"))
            .map_err(|_| staging_failed())?;
        if self.media.is_empty() {
            return Ok(directory);
        }
        ensure_directory(&directory).map_err(|_| staging_failed())?;
        for (name, media) in &self.media {
            let target = directory.join(&media.sha256);
            match fs::symlink_metadata(&target) {
                Ok(info) if info.is_file() => {
                    verified_file(&target, media)?;
                    continue;
                }
                Ok(_) => return Err(staging_failed()),
                Err(error) if error.kind() == io::ErrorKind::NotFound => {}
                Err(_) => return Err(staging_failed()),
            }
            let temporary = directory.join(format!(".import-{}", Uuid::new_v4()));
            let mut output = create_file(&temporary).map_err(|_| staging_failed())?;
            let result = (|| {
                stream_entry(&mut self.zip, &self.entries[name], &mut output)?;
                output.sync_all().map_err(|_| staging_failed())?;
                drop(output);
                verified_file(&temporary, media)?;
                // Concurrent imports stage the same verified bytes under this checksum.
                fs::rename(&temporary, &target).map_err(|_| staging_failed())
            })();
            if result.is_err() {
                let _ = fs::remove_file(temporary);
            }
            result?;
        }
        Ok(directory)
    }
}

pub(super) fn verified_file(path: &Path, media: &Media) -> Result<File, Failure> {
    let info = fs::symlink_metadata(path).map_err(|_| staging_failed())?;
    if !info.is_file() || info.len() != media.size {
        return Err(staging_failed());
    }
    let mut file = File::open(path).map_err(|_| staging_failed())?;
    let mut hasher = Sha256::new();
    let count = io::copy(&mut (&mut file).take(media.size + 1), &mut hasher)
        .map_err(|_| staging_failed())?;
    if count != media.size || format!("{:x}", hasher.finalize()) != media.sha256 {
        return Err(staging_failed());
    }
    file.rewind().map_err(|_| staging_failed())?;
    Ok(file)
}

pub(super) fn archive_digest(path: &Path) -> Result<String, Failure> {
    let file = open_archive(path)?;
    if !file.metadata().map_err(|_| invalid_archive())?.is_file() {
        return Err(invalid_archive());
    }
    digest(BufReader::new(file)).map_err(|_| invalid_archive())
}

fn open_archive(path: &Path) -> Result<File, Failure> {
    if !fs::metadata(path).map_err(|_| invalid_archive())?.is_file() {
        return Err(invalid_archive());
    }
    File::open(path).map_err(|_| invalid_archive())
}

fn stream_entry(
    zip: &mut ZipArchive<BufReader<File>>,
    entry: &Entry,
    mut output: impl Write,
) -> Result<(), Failure> {
    let input = zip.by_index(entry.index).map_err(|_| invalid_archive())?;
    let size =
        io::copy(&mut input.take(entry.size + 1), &mut output).map_err(|_| invalid_archive())?;
    if size != entry.size {
        return Err(invalid_archive());
    }
    Ok(())
}

fn safe_name(name: &str) -> Result<String, Failure> {
    let unsafe_path = |path: &str| {
        path.is_empty()
            || path.starts_with('/')
            || path.contains(['\\', ':'])
            || path.chars().any(|ch| ch.is_ascii_control())
            || path.split('/').any(|part| part == "..")
    };
    let mut decoded = name.to_owned();
    for _ in 0..8 {
        if unsafe_path(&decoded) {
            return Err(invalid_archive());
        }
        let next = percent_decode_str(&decoded).decode_utf8_lossy();
        if next == decoded {
            break;
        }
        decoded = next.into_owned();
    }
    if unsafe_path(&decoded) {
        return Err(invalid_archive());
    }
    let normalized = name
        .split('/')
        .filter(|component| !matches!(*component, "" | "."))
        .collect::<Vec<_>>()
        .join("/");
    if normalized.is_empty() {
        return Err(invalid_archive());
    }
    Ok(normalized)
}

fn media_type(name: &str) -> (&'static str, &'static str) {
    let mime = match name
        .rsplit_once('.')
        .map(|(_, ext)| ext.to_ascii_lowercase())
        .as_deref()
    {
        Some("png") => "image/png",
        Some("jpg" | "jpeg") => "image/jpeg",
        Some("gif") => "image/gif",
        Some("webp") => "image/webp",
        Some("heic") => "image/heic",
        Some("mov") => "video/quicktime",
        Some("mp4") => "video/mp4",
        Some("m4a") => "audio/mp4",
        Some("aac") => "audio/aac",
        Some("mp3") => "audio/mpeg",
        Some("wav") => "audio/wav",
        Some("pdf") => "application/pdf",
        _ => "application/octet-stream",
    };
    let kind = match mime.split('/').next() {
        Some("image") => "photo",
        Some("audio") => "audio",
        Some("video") => "video",
        _ => "file",
    };
    (mime, kind)
}

fn staging_failed() -> Failure {
    Failure::operational(
        "flomo_staging_failed",
        409,
        "Check the private staging directory and existing media checksums.",
    )
}
