#!/usr/bin/env python3
"""Bounded, streaming flomo ZIP reader. CLI output defaults to counts only.

--records is a private JSONL pipeline for the import client; never log it.
Original HTML is inert provenance, never an HTML rendering instruction.
No network, model, ASR or external action is invoked by this reader.
"""
from __future__ import annotations

import argparse
import codecs
import collections
import datetime as dt
import hashlib
import html
from html.parser import HTMLParser
import json
import os
from pathlib import Path
import posixpath
import re
import stat
import sys
import tempfile
from urllib.parse import unquote, urlsplit
import zipfile
from zoneinfo import ZoneInfo

MAX_ENTRIES = 100_000
MAX_ENTRY = 200 * 1024 * 1024
MAX_TOTAL = 2 * 1024 * 1024 * 1024
MAX_HTML = 32 * 1024 * 1024
MAX_MEMO = 4 * 1024 * 1024
MAX_NODES = 500_000
MAX_DEPTH = 200
VOID = {'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr'}
BLOCK = {'div', 'p', 'li', 'ul', 'ol', 'blockquote', 'pre', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'table', 'tr'}
CHROME = {'script', 'style', 'template', 'noscript'}
MIME = {'png': 'image/png', 'jpg': 'image/jpeg', 'jpeg': 'image/jpeg', 'gif': 'image/gif', 'webp': 'image/webp', 'heic': 'image/heic', 'mov': 'video/quicktime', 'mp4': 'video/mp4', 'm4a': 'audio/mp4', 'aac': 'audio/aac', 'mp3': 'audio/mpeg', 'wav': 'audio/wav', 'pdf': 'application/pdf'}
TAG_END = set(' \t\r\n#.,;:!?，。、；：！？…()（）【】[]{}<>《》「」“”\"\'')


def source_tags(text, catalog):
    """Longest source-taxonomy match; never infer a parent from a child tag."""
    found = set()
    labels = sorted(catalog, key=lambda value: (-len(value), value))
    index = 0
    while index < len(text):
        if text[index] != '#' or (index and not text[index - 1].isspace() and text[index - 1] not in TAG_END):
            index += 1
            continue
        label = next((value for value in labels if text.startswith(value, index) and (index + len(value) == len(text) or text[index + len(value)] in TAG_END or text[index + len(value)].isspace())), None)
        if label:
            found.add(label)
            index += len(label)
            continue
        end = index + 1
        while end < len(text) and not text[end].isspace() and text[end] not in TAG_END:
            end += 1
        if end > index + 1:
            found.add(text[index:end])
        index = max(end, index + 1)
    return found


class ImportErrorSafe(Exception):
    """Deliberately content-free diagnostics, including malicious filenames."""


def fail(code):
    raise ImportErrorSafe(code)


def digest_file(path):
    digest = hashlib.sha256()
    with open(path, 'rb') as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b''):
            digest.update(chunk)
    return digest.hexdigest()


def safe_name(name):
    decoded = name
    for _ in range(8):
        next_value = unquote(decoded)
        if next_value == decoded:
            break
        decoded = next_value
    if (not decoded or '\\' in decoded or decoded.startswith('/') or ':' in decoded
            or any(ord(c) < 32 or ord(c) == 127 for c in decoded)
            or '..' in decoded.split('/') or '\x00' in decoded):
        fail('unsafe_archive_path')
    normalized = posixpath.normpath(name.rstrip('/'))
    if normalized in {'', '.'}:
        fail('unsafe_archive_path')
    return normalized


class Archive:
    def __init__(self, path, *, max_entry=MAX_ENTRY):
        self.zip = zipfile.ZipFile(path)
        self.entries = {}
        self.cache = {}
        self.referenced = set()
        self.total = 0
        entries = self.zip.infolist()
        if len(entries) > MAX_ENTRIES:
            fail('archive_entry_limit')
        for entry in entries:
            name = safe_name(entry.filename)
            mode = entry.external_attr >> 16
            kind = stat.S_IFMT(mode)
            if kind not in {0, stat.S_IFREG, stat.S_IFDIR} or entry.flag_bits & 1:
                fail('unsupported_archive_entry')
            if name in self.entries:
                fail('conflicting_archive_paths')
            if entry.file_size > max_entry or entry.file_size > max(1024 * 1024, entry.compress_size * 1000):
                fail('archive_expansion_limit')
            self.total += entry.file_size
            if self.total > MAX_TOTAL:
                fail('archive_expansion_limit')
            self.entries[name] = entry
        documents = [name for name, e in self.entries.items() if not e.is_dir() and name.lower().endswith('.html')]
        if len(documents) != 1:
            fail('expected_one_html_document')
        self.html_entry = documents[0]
        if self.entries[self.html_entry].file_size > MAX_HTML:
            fail('html_size_limit')
        self.root = posixpath.dirname(self.html_entry)

    def chunks(self, name):
        entry = self.entries[name]
        consumed = 0
        with self.zip.open(entry) as stream:
            for chunk in iter(lambda: stream.read(64 * 1024), b''):
                consumed += len(chunk)
                if consumed > entry.file_size or consumed > MAX_ENTRY:
                    fail('archive_expansion_limit')
                yield chunk
        if consumed != entry.file_size:
            fail('archive_size_mismatch')

    def media(self, reference):
        parsed = urlsplit(reference)
        if parsed.scheme or parsed.netloc or parsed.query or parsed.fragment:
            fail('external_or_ambiguous_media_reference')
        relative = unquote(parsed.path)
        safe_name(relative)
        name = safe_name(posixpath.join(self.root, relative))
        if name not in self.entries or self.entries[name].is_dir():
            fail('missing_media')
        if name == self.html_entry:
            fail('invalid_media_reference')
        self.referenced.add(name)
        if name not in self.cache:
            digest = hashlib.sha256()
            for chunk in self.chunks(name):
                digest.update(chunk)
            extension = name.rsplit('.', 1)[-1].lower() if '.' in name else ''
            mime = MIME.get(extension, 'application/octet-stream')
            kind = {'image': 'photo', 'audio': 'audio', 'video': 'video'}.get(mime.split('/')[0], 'file')
            self.cache[name] = {'sourceEntry': name, 'originalFilename': posixpath.basename(name), 'sha256': digest.hexdigest(), 'size': self.entries[name].file_size, 'mimeType': mime, 'kind': kind}
        return dict(self.cache[name])

    def stage_media(self, destination):
        # Hashed filenames only. Reject symlinks in every existing ancestor.
        destination = Path(destination).absolute()
        if '.private' not in destination.parts:
            fail('private_staging_directory_required')
        for ancestor in [destination, *destination.parents]:
            if ancestor.is_symlink():
                fail('unsafe_staging_directory')
        destination.mkdir(mode=0o700, parents=True, exist_ok=True)
        for name, media in self.cache.items():
            target = destination / media['sha256']
            if target.is_symlink():
                fail('unsafe_staging_file')
            if target.exists():
                if not target.is_file() or digest_file(target) != media['sha256']:
                    fail('staging_conflict')
                continue
            fd, temporary = tempfile.mkstemp(dir=destination, prefix='.import-')
            try:
                with os.fdopen(fd, 'wb') as stream:
                    for chunk in self.chunks(name):
                        stream.write(chunk)
                    stream.flush()
                    os.fsync(stream.fileno())
                os.replace(temporary, target)
            finally:
                if os.path.exists(temporary):
                    os.unlink(temporary)


class Reader(HTMLParser):
    def __init__(self, archive, timezone):
        super().__init__(convert_charrefs=False)
        self.archive = archive
        self.timezone = ZoneInfo(timezone)
        self.timezone_name = timezone
        self.stack = []
        self.buffer = ''
        self.buffer_start = 0
        self.received = 0
        self.lines = [0]
        self.memo = None
        self.ready = []
        self.nodes = 0
        self.catalog = set()
        self.occurrences = collections.Counter()
        self.record_count = 0
        self.tag_set = set()
        self.days = set()
        self.earliest = None
        self.latest = None
        self.media_references = 0

    def feed_chunk(self, value):
        self.buffer += value
        self.lines.extend(self.received + i + 1 for i, c in enumerate(value) if c == '\n')
        self.received += len(value)
        self.feed(value)
        if self.memo and self.received - self.memo['start'] > MAX_MEMO:
            fail('record_size_limit')
        # Only the open memo needs original source bytes. HTMLParser retains
        # unfinished lexical tokens separately, so retain its unparsed suffix.
        keep = self.memo['start'] if self.memo else self.received - len(self.rawdata)
        self.buffer = self.buffer[keep - self.buffer_start:]
        self.buffer_start = keep

    def position(self):
        line, column = self.getpos()
        return self.lines[line - 1] + column

    def inside(self, role):
        return any(frame[1] == role for frame in self.stack)

    def text(self, value):
        if not self.memo or any(tag in CHROME for tag, role in self.stack):
            return
        if self.inside('time'):
            self.memo['time'].append(value)
        if self.inside('content'):
            self.memo['text'].append(value)

    def handle_starttag(self, tag, attrs):
        self.nodes += 1
        if self.nodes > MAX_NODES or len(self.stack) >= MAX_DEPTH:
            fail('html_complexity_limit')
        attributes = dict(attrs)
        roles = set((attributes.get('class') or '').split())
        role = next((key for key in ('memo', 'time', 'content', 'files') if key in roles), None)
        if role == 'memo':
            if self.memo:
                fail('nested_record')
            self.memo = {'start': self.position(), 'time': [], 'text': [], 'media': [], 'content_start': None, 'html': None, 'original_id': attributes.get('data-id') or attributes.get('id')}
        if self.memo and role == 'content':
            if self.memo['content_start'] is not None:
                fail('duplicate_content_element')
            self.memo['content_start'] = self.position() + len(self.get_starttag_text())
        if self.memo and self.inside('content') and (tag in BLOCK or tag == 'br'):
            self.text('\n')
        if self.memo and (self.inside('files') or self.inside('content')):
            reference = attributes.get('src') if tag in {'img', 'audio', 'video', 'source', 'object', 'embed'} else None
            if tag == 'a' and self.inside('files'):
                reference = attributes.get('href')
            if reference:
                media = self.archive.media(reference)
                media['originalReference'] = reference
                if not any(m['sourceEntry'] == media['sourceEntry'] for m in self.memo['media']):
                    self.memo['media'].append(media)
        if tag == 'option':
            value = (attributes.get('value') or '').strip()
            if value and (value.startswith('#') or any('tag' in (v or '').lower() for t, v in self.stack if t == 'select')):
                self.catalog.add('#' + value.lstrip('#'))
        if tag not in VOID:
            self.stack.append((tag, role if tag != 'select' else ' '.join(str(attributes.get(k, '')) for k in ('id', 'name', 'class'))))

    def handle_startendtag(self, tag, attrs):
        self.handle_starttag(tag, attrs)
        if tag not in VOID:
            self.handle_endtag(tag)

    def handle_endtag(self, tag):
        if tag in VOID:
            return
        if not self.stack or self.stack[-1][0] != tag:
            fail('malformed_html_nesting')
        _, role = self.stack[-1]
        if self.memo and role == 'content':
            start = self.memo['content_start'] - self.buffer_start
            end = self.position() - self.buffer_start
            self.memo['html'] = self.buffer[start:end]
        if self.memo and self.inside('content') and tag in BLOCK:
            self.text('\n')
        self.stack.pop()
        if role == 'memo':
            self.finish_memo()

    def handle_data(self, data):
        self.text(data)

    def handle_entityref(self, name):
        self.text(html.unescape('&' + name + ';'))

    def handle_charref(self, name):
        self.text(html.unescape('&#' + name + ';'))

    def finish_memo(self):
        memo = self.memo
        raw_time = ''.join(memo['time']).strip()
        try:
            naive = dt.datetime.strptime(raw_time, '%Y-%m-%d %H:%M:%S')
            captured = naive.replace(tzinfo=self.timezone)
            if captured.astimezone(dt.timezone.utc).astimezone(self.timezone).replace(tzinfo=None) != naive:
                fail('nonexistent_local_timestamp')
        except ValueError:
            fail('invalid_record_timestamp')
        if memo['html'] is None:
            fail('missing_content_element')
        text = re.sub(r'\n[ \t]*\n+', '\n', ''.join(memo['text'])).strip()
        tags = source_tags(text, self.catalog)
        canonical = json.dumps({'timestamp': raw_time, 'html': memo['html'], 'media': [m['sha256'] for m in memo['media']]}, sort_keys=True, ensure_ascii=False, separators=(',', ':'))
        source_hash = hashlib.sha256(canonical.encode('utf-8')).hexdigest()
        self.occurrences[source_hash] += 1
        ordinal = self.occurrences[source_hash]
        identity = memo['original_id'] or source_hash
        source_id = 'flomo:' + hashlib.sha256(identity.encode('utf-8')).hexdigest() + ':' + str(ordinal)
        self.record_count += 1
        record = {'original': {'text': text, 'html': memo['html']}, 'createdAt': captured.isoformat(), 'tags': sorted(tags), 'attachments': memo['media'], 'source': {'provider': 'flomo', 'sourceId': source_id, 'sourceHash': source_hash, 'originalId': memo['original_id'], 'originalTimestamp': raw_time, 'timezone': self.timezone_name, 'timezoneInferred': True, 'sourceIndex': self.record_count - 1, 'duplicateOrdinal': ordinal}}
        self.ready.append(record)
        self.tag_set.update(tags)
        self.days.add(raw_time[:10])
        self.earliest = min(self.earliest or raw_time, raw_time)
        self.latest = max(self.latest or raw_time, raw_time)
        self.media_references += len(memo['media'])
        self.memo = None

    def records(self):
        decoder = codecs.getincrementaldecoder('utf-8')('strict')
        for chunk in self.archive.chunks(self.archive.html_entry):
            self.feed_chunk(decoder.decode(chunk))
            yield from self.ready
            self.ready.clear()
        self.feed_chunk(decoder.decode(b'', final=True))
        self.close()
        if self.memo or self.stack:
            fail('incomplete_html_document')
        yield from self.ready
        self.ready.clear()
        if not self.record_count:
            fail('empty_export')

    def summary(self, archive_hash):
        files = [e for e in self.archive.entries.values() if not e.is_dir()]
        return {'format': 'tormie-flomo-import-v1', 'archiveSha256': archive_hash, 'records': self.record_count, 'duplicateRecords': sum(n - 1 for n in self.occurrences.values()), 'days': len(self.days), 'uniqueTags': len(self.tag_set), 'mediaFiles': len(self.archive.cache), 'mediaReferences': self.media_references, 'unreferencedFiles': len(files) - 1 - len(self.archive.referenced), 'mediaKinds': dict(collections.Counter(m['kind'] for m in self.archive.cache.values())), 'mediaBytes': sum(m['size'] for m in self.archive.cache.values()), 'entryCount': len(self.archive.entries), 'expandedBytes': self.archive.total, 'timezone': self.timezone_name, 'timezoneInferred': True, 'earliest': self.earliest, 'latest': self.latest}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--input', required=True)
    parser.add_argument('--timezone', default='Asia/Shanghai')
    parser.add_argument('--records', action='store_true', help='private JSONL pipe; contains original records')
    parser.add_argument('--stage-media', help='hashed media files under an ignored .private directory')
    parser.add_argument('--max-entry-bytes', type=int, default=MAX_ENTRY, help=argparse.SUPPRESS)
    args = parser.parse_args()
    try:
        archive = Archive(args.input, max_entry=args.max_entry_bytes)
        try:
            reader = Reader(archive, args.timezone)
            for record in reader.records():
                if args.records:
                    print(json.dumps(record, ensure_ascii=False), flush=True)
            if args.stage_media:
                archive.stage_media(args.stage_media)
            if not args.records:
                print(json.dumps(reader.summary(digest_file(args.input)), ensure_ascii=True))
        finally:
            archive.zip.close()
    except (ImportErrorSafe, zipfile.BadZipFile, UnicodeError, OSError, ValueError, KeyError, RuntimeError) as error:
        code = str(error) if isinstance(error, ImportErrorSafe) else 'invalid_or_unreadable_export'
        print(json.dumps({'error': {'code': code}}), file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
