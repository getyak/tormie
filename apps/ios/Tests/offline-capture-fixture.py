"""Disposable, synthetic-only service for local-first delivery boundaries."""
import json
import hashlib
import sys
import threading
import uuid
from http.server import BaseHTTPRequestHandler
from urllib.parse import urlsplit
from fixture_server import LoopbackHTTPServer

release = threading.Event()
ack_release = threading.Event()
message_ack_release = threading.Event()
quote_patch_waiting = threading.Event()
quote_patch_release = threading.Event()
network_transition_release = threading.Event()
fast_note_connected = threading.Event()
long_upload_release = threading.Event()
background_upload_waiting = threading.Event()
background_upload_release = threading.Event()
voice_draft_release = threading.Event()
speech_requests = []
next_note_release = threading.Event()
second_reconnect = threading.Event()
offline_edit_release = threading.Event()
offline_handoff_release = threading.Event()
synced_offline = threading.Event()
hold_feed = threading.Event()
feed_waiting = threading.Event()
release_feed = threading.Event()
synced_patch_applied = threading.Event()
synced_patch_release = threading.Event()
synced_patch_keys = []
record_edits = {}
unavailable_records = set()
edit_receipts = {}
records = {}
messages = {}
attempts = []
capture_routes = []
library_enabled = threading.Event()
library_preferences = {'enabled': True, 'agent_read_enabled': False}
upload_attempts = []
upload_keys = []
interrupted_uploads = {}
resume_interrupted = threading.Event()
revision_uploads = {}
revision_attempts = {}
revision_continue = threading.Event()
config_entered = threading.Event()
config_release = threading.Event()
config_release.set()
feedback_record_ids = []
lock = threading.Lock()


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def reply(self, status, value):
        body = json.dumps(value).encode()
        self.send_response(status)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        try:
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def do_GET(self):
        route = urlsplit(self.path).path
        if route.startswith('/api/v1/messages/') and route.endswith('/inspection'):
            identity = self.headers.get('X-Tormie-User-ID')
            message_id = route.rsplit('/', 2)[1]
            with lock:
                response = next((result for (owner, _, key), (_, result) in messages.items()
                                 if owner == identity and key == message_id), None)
            if not response:
                return self.reply(404, {'error': {'code': 'not_found', 'message': 'Message not found.'}})
            return self.reply(200, {'message': response['message']})
        if route == '/qa/hold-feed':
            release_feed.clear()
            feed_waiting.clear()
            hold_feed.set()
            return self.reply(200, {})
        if route == '/qa/feed-status':
            return self.reply(200, {'waiting': feed_waiting.is_set(), 'released': release_feed.is_set()})
        if route == '/qa/release-feed':
            hold_feed.clear()
            release_feed.set()
            return self.reply(200, {})
        if route.endswith('/sync') and hold_feed.is_set():
            feed_waiting.set()
            if not release_feed.wait(20):
                feed_waiting.clear()
            return self.reply(503, {'error': {'message': 'Synthetic paused feed.'}})
        if route == '/qa/revision-config-hold':
            config_entered.clear()
            config_release.clear()
            return self.reply(200, {})
        if route == '/qa/revision-config-status':
            return self.reply(200, {'entered': config_entered.is_set()})
        if route == '/qa/revision-config-resume':
            config_release.set()
            return self.reply(200, {})
        if route == '/qa/revision-uploads':
            with lock:
                return self.reply(200, dict(revision_attempts))
        if route == '/qa/revision-continue':
            revision_continue.set()
            return self.reply(200, {})
        if route in ('/api/v1/qa-id-upper', '/api/v1/qa-id-lower'):
            record_id = 'af0aaf0a-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
            if route.endswith('upper'): record_id = record_id.upper()
            note = {'id': record_id, 'kind': 'text', 'version': 1, 'text': 'Synthetic ' + route[-5:],
                    'captured_at': '2026-11-18T00:00:00Z', 'assets': [], 'tags': ['#separate']}
            with lock:
                records[(self.headers.get('X-Tormie-User-ID'), '/api/v1/records', record_id)] = ({}, {'record': note})
            return self.reply(200, {'record': note})
        if route in ('/api/v1/qa-mixed-file', '/api/v1/qa-mixed-video'):
            kind = route.split('-')[-1]
            record_id = str(uuid.uuid4())
            mime = 'video/mp4' if kind == 'video' else 'application/pdf'
            note = {'id': record_id, 'kind': kind, 'version': 1, 'text': 'Synthetic mixed original',
                    'captured_at': '2026-11-18T00:00:00Z',
                    'assets': [{'id': str(uuid.uuid4()), 'mime_type': mime},
                               {'id': str(uuid.uuid4()), 'mime_type': 'image/png'}]}
            with lock:
                records[(self.headers.get('X-Tormie-User-ID'), '/api/v1/records', record_id)] = ({}, {'record': note})
            return self.reply(200, {'record': note})
        if route in ('/api/v1/qa-voice-body', '/api/v1/qa-voice-attached', '/api/v1/qa-voice-multiple',
                     '/api/v1/qa-voice-same-provider', '/api/v1/qa-voice-arrives',
                     '/api/v1/qa-voice-duplicate', '/api/v1/qa-voice-document', '/api/v1/qa-voice-limit'):
            separate = not route.endswith(('body', 'arrives'))
            record_id, asset_id = str(uuid.uuid4()), str(uuid.uuid4())
            words = 'Synthetic voice A'
            record = {'id': record_id, 'kind': 'audio', 'version': 1,
                      'text': 'Synthetic handwritten A' if separate else words,
                      'captured_at': '2026-11-18T00:00:00Z',
                      'assets': [{'id': asset_id, 'mime_type': 'audio/mp4'}],
                      'meta': {'source': 'ios', 'audio_duration_seconds': 445,
                               'text_layer': 'original_text' if separate else 'derived_transcript',
                               'transcript': {'original_asset_id': asset_id, 'provider': 'doubao',
                                              'derived': True, 'text': words}}}
            if route.endswith(('multiple', 'same-provider')):
                second = str(uuid.uuid4())
                record['assets'].append({'id': second, 'mime_type': 'audio/mp4'})
                provider = 'doubao' if route.endswith('same-provider') else 'multiple'
                record['meta']['transcript'] = {'original_asset_ids': [asset_id, second], 'provider': provider,
                                                'derived': True, 'text': words}
            if route.endswith('arrives'):
                # The phone still has the pre-ASR v1, while the server has
                # already attached the first machine transcript to v2.
                record_edits[(self.headers.get('X-Tormie-User-ID'), record_id)] = [dict(record, version=2)]
                record = dict(record, text='', meta={'source': 'ios', 'audio_duration_seconds': 445})
            if route.endswith(('duplicate', 'document', 'limit')):
                count = 1 if route.endswith('duplicate') else 9
                images = [{'id': str(uuid.uuid4()), 'mime_type': 'image/png', 'size_bytes': 5,
                           'sha256': hashlib.sha256(bytes([0x89, 0x50, 0x4e, 0x47, index + 6 if count == 1 else index + 20])).hexdigest()}
                          for index in range(count)]
                if route.endswith('document'):
                    pdf = b'%PDF-1.4 synthetic'
                    images = [{'id': str(uuid.uuid4()), 'mime_type': 'application/pdf', 'size_bytes': len(pdf),
                               'sha256': hashlib.sha256(pdf).hexdigest()}]
                peer = dict(record, version=2, text='Synthetic peer caption', assets=record['assets'] + images)
                record_edits[(self.headers.get('X-Tormie-User-ID'), record_id)] = [peer]
            result = {'record': record, 'versions': [record]}
            with lock:
                records[(self.headers.get('X-Tormie-User-ID'), '/api/v1/records', record_id)] = ({}, result)
            return self.reply(200, result)
        if route == '/qa/release':
            release.set()
            return self.reply(200, {})
        if route == '/qa/release-ack':
            ack_release.set()
            return self.reply(200, {})
        if route == '/qa/release-message-ack':
            message_ack_release.set()
            return self.reply(200, {})
        if route == '/qa/release-transition':
            network_transition_release.set()
            return self.reply(200, {})
        if route == '/qa/reconnect-text':
            fast_note_connected.set()
            return self.reply(200, {})
        if route == '/qa/release-voice-draft':
            voice_draft_release.set()
            return self.reply(200, {})
        if route == '/qa/voice-draft-requests':
            with lock:
                return self.reply(200, {'speech': list(speech_requests), 'uploads': list(upload_keys),
                                        'created': [item['id'] for item in capture_routes]})
        if route == '/qa/release-long-upload':
            long_upload_release.set()
            return self.reply(200, {})
        if route == '/qa/background-prepare':
            background_upload_waiting.clear()
            background_upload_release.clear()
            return self.reply(200, {})
        if route == '/qa/background-status':
            return self.reply(200, {'waiting': background_upload_waiting.is_set()})
        if route == '/qa/background-release':
            background_upload_release.set()
            return self.reply(200, {})
        if route == '/qa/release-next-note':
            next_note_release.set()
            return self.reply(200, {})
        if route == '/qa/release-next-retry':
            second_reconnect.set()
            return self.reply(200, {})
        if route == '/qa/release-offline-edit':
            offline_edit_release.set()
            return self.reply(200, {})
        if route == '/qa/release-offline-handoff':
            offline_handoff_release.set()
            return self.reply(200, {})
        if route == '/qa/synced-offline-on':
            synced_offline.set()
            return self.reply(200, {})
        if route == '/qa/synced-offline-off':
            synced_offline.clear()
            return self.reply(200, {})
        if route == '/qa/quote-patch-waiting':
            return self.reply(200, {'waiting': quote_patch_waiting.is_set()})
        if route == '/qa/quote-patch-release':
            quote_patch_release.set()
            return self.reply(200, {})
        if route == '/qa/synced-patch':
            return self.reply(200, {'applied': synced_patch_applied.is_set(), 'keys': list(synced_patch_keys)})
        if route.startswith('/qa/recover-same-version/'):
            record_id = route.rsplit('/', 1)[1]
            with lock:
                versions = next(items for (_, key), items in record_edits.items() if key == record_id)
                versions[-1] = dict(versions[-1], updated_at='2026-11-18T00:00:02.000Z')
                return self.reply(200, {})
        if route == '/qa/synced-patch-release':
            synced_patch_release.set()
            return self.reply(200, {})
        if route.startswith('/qa/withdraw-record/'):
            unavailable_records.add(route.rsplit('/', 1)[1])
            return self.reply(200, {})
        if route.startswith('/qa/restore-record/'):
            unavailable_records.discard(route.rsplit('/', 1)[1])
            return self.reply(200, {})
        if route == '/qa/pinned-versions':
            with lock:
                versions = [source.get('version') for _, receipt in messages.values()
                            if receipt['message'].get('text') == 'Synthetic question pinned to revision B'
                            for source in receipt['message'].get('sources', [])]
            return self.reply(200, {'versions': versions})
        if route == '/qa/status':
            with lock:
                return self.reply(200, {'attempts': list(attempts), 'capture_routes': list(capture_routes), 'upload_attempts': list(upload_attempts), 'upload_keys': list(upload_keys), 'feedback_record_ids': list(feedback_record_ids), 'records': len(records), 'messages': len(messages)})
        if route == '/qa/resume-interrupted':
            resume_interrupted.set()
            return self.reply(200, {'receipts': len(interrupted_uploads)})
        if route == '/qa/library-on':
            library_enabled.set()
            return self.reply(200, {})
        if route == '/qa/library-off':
            library_enabled.clear()
            return self.reply(200, {})
        if route.endswith('/sync') or route.endswith('/auth/session'):
            return self.reply(503, {'error': {'message': 'Synthetic pull unavailable; independent writes work.'}})
        if self.headers.get('Authorization') == 'Bearer synthetic-preview' and self.headers.get('X-Tormie-User-ID'):
            if route == '/api/v1/config':
                return self.reply(200, {'auth': {'mode': 'server', 'providers': {}}, 'capabilities': {
                    'ai': True, 'voice': True, 'sync': True, 'live_call_session': True, 'live_seeduplex': True}})
            if route == '/api/v1/conversation':
                return self.reply(200, {'conversation': {'id': 'synthetic-preview-primary'}})
        if route.endswith('/config'):
            if not config_release.is_set():
                config_entered.set()
                if not config_release.wait(10):
                    return self.reply(503, {})
            return self.reply(200, {'auth': {'mode': 'server', 'providers': {}}, 'capabilities': {
                'ai': False, 'voice': False, 'sync': True, 'note_attachment_edits': True, 'voice_caption_edits': True,
                'shared_library': library_enabled.is_set()}})
        if route == '/api/v1/library/settings':
            with lock:
                return self.reply(200, dict(library_preferences))
        if route == '/api/v1/records/8b29ec75-4651-4fd4-b9b3-ab158a3f3349':
            common = {'id': route.split('/')[-1], 'kind': 'text', 'captured_at': '2026-11-18T00:00:00Z', 'assets': []}
            original = dict(common, version=1, text='First synthetic original with a verified excerpt.')
            edited = dict(common, version=2, text='Later synthetic wording.')
            return self.reply(200, {'record': edited, 'versions': [original, edited]})
        if route.startswith('/api/v1/records/'):
            with lock:
                record_id = route.split('/')[-1]
                # A confirmed withdrawal uses the service's typed reply.
                # An unknown route still returns a bare 404 below.
                if record_id in unavailable_records:
                    return self.reply(404, {'error': {'code': 'not_found', 'message': 'Record not found.'}})
                versions = self.record_versions(record_id)
                if versions:
                    return self.reply(200, {'record': versions[-1], 'versions': versions})
        return self.reply(404, {})

    def record_versions(self, record_id):
        if record_id in unavailable_records:
            return []
        owner = self.headers.get('X-Tormie-User-ID')
        original = records.get((owner, '/api/v1/records', record_id))
        if not original:
            original = records.get((owner, '/api/v1/library/captures', record_id))
        return [original[1]['record'], *record_edits.get((owner, record_id), [])] if original else []

    def do_PATCH(self):
        route = urlsplit(self.path).path
        value = json.loads(self.rfile.read(int(self.headers.get('Content-Length', '0'))))
        if route.startswith('/api/v1/records/'):
            if synced_offline.is_set():
                return self.reply(503, {'error': {'message': 'Synthetic synced edit unavailable.'}})
            if value.get('text') == 'Synthetic rejected tag count':
                return self.reply(400, {'error': {'code': 'invalid_tags', 'message': 'Synthetic over limit.'}})
            if value.get('text') == 'Synthetic draft saved after reconnect' and not offline_handoff_release.is_set():
                return self.reply(503, {'error': {'message': 'Synthetic edit delivery unavailable.'}})
            record_id = route.split('/')[-1]
            owner = self.headers.get('X-Tormie-User-ID')
            request_id = self.headers.get('Idempotency-Key')
            if not request_id:
                return self.reply(400, {})
            with lock:
                key = (owner, record_id, request_id)
                if value.get('text') == 'Synthetic committed edit B':
                    synced_patch_keys.append(request_id.lower())
                if key in edit_receipts:
                    supplied, receipt = edit_receipts[key]
                    return self.reply(200, receipt) if supplied == value else self.reply(409, {})
                versions = self.record_versions(record_id)
                if not versions:
                    return self.reply(404, {'error': {'code': 'not_found', 'message': 'Record not found.'}})
                current = versions[-1]
                if value.get('expected_version') != current['version']:
                    return self.reply(409, {'error': {'code': 'version_conflict', 'message': 'Synthetic newer version.'}})
                if (current.get('updated_at') and current['updated_at'] != value.get('expected_updated_at')):
                    return self.reply(409, {'error': {'code': 'version_conflict', 'message': 'Synthetic Undo.'}})
                removed = set(value.get('remove_image_asset_ids', []))
                assets = current['assets']
                if removed:
                    images = {item['id'] for item in assets if item['mime_type'].startswith('image/')}
                    if not removed <= images:
                        return self.reply(400, {'error': {'code': 'invalid_assets', 'message': 'Choose an original photo.'}})
                    assets = [item for item in assets if item['id'] not in removed]
                    if not assets and not value.get('append_asset_ids') and not value['text'].strip():
                        return self.reply(400, {'error': {'message': 'A note needs text or an attachment.'}})
                if 'append_asset_ids' in value:
                    ids = value['append_asset_ids']
                    if any(key not in revision_uploads for key in ids):
                        return self.reply(422, {'error': {'message': 'Missing synthetic attachment.'}})
                    assets = [*assets, *(revision_uploads[key] for key in ids)]
                if 'text' in value and 'transcript_text' in value:
                    return self.reply(400, {'error': {'code': 'invalid_edit'}})
                edited = dict(current, text=value.get('text', current['text']), assets=assets, version=current['version'] + 1)
                if 'audio_caption' in value:
                    caption = value['audio_caption']
                    if ('text' in value or 'transcript_text' in value or
                            current['meta']['text_layer'] != 'derived_transcript' or
                            current['meta']['transcript'].get('original_asset_id') != caption['asset_id']):
                        return self.reply(409, {'error': {'code': 'version_conflict'}})
                    edited['text'] = caption['text']
                    edited['meta'] = dict(current['meta'], text_layer='original_text')
                if edited['text'] == 'Synthetic change before Undo':
                    edited['updated_at'] = '2026-11-18T00:00:01.000Z'
                if 'audio_caption' not in value and current['kind'] == 'audio' and current.get('meta', {}).get('transcript'):
                    if 'transcript_text' in value or (
                            current['meta']['text_layer'] == 'derived_transcript' and edited['text'] != current['text']):
                        words = value.get('transcript_text', edited['text'])
                        edited['meta'] = dict(current['meta'], transcript=dict(current['meta']['transcript'], text=words, edited=True))
                record_edits.setdefault((owner, record_id), []).append(edited)
                receipt = {'record': edited, 'versions': [*versions, edited]}
                edit_receipts[key] = (value, receipt)
                if edited['text'] == 'Synthetic incomplete photo acknowledgement':
                    return self.reply(200, {'record': dict(edited, assets=current['assets'])})
                if edited['text'] == 'Synthetic incomplete removal acknowledgement':
                    return self.reply(200, {'record': dict(edited, assets=[*current['assets'], assets[-1]])})
                if edited['text'] == 'Synthetic offline edit first revision':
                    return self.reply(503, {'error': {'message': 'Synthetic edit committed before response was lost.'}})
            if edited['text'] == 'Synthetic delayed B after withdrawal':
                quote_patch_waiting.set()
                quote_patch_release.wait(30)
            if edited['text'] == 'Synthetic committed edit B':
                # The server has already committed. Other requests (including
                # a retry after relaunch) must still be able to read the receipt.
                synced_patch_applied.set()
                synced_patch_release.wait(60)
                return self.reply(503, {'error': {'message': 'Synthetic lost edit response.'}})
            return self.reply(200, receipt)
        if route != '/api/v1/library/settings':
            return self.reply(404, {})
        if len(value) != 1 or any(field not in library_preferences or type(enabled) is not bool for field, enabled in value.items()):
            return self.reply(400, {'error': {'message': 'Synthetic preference updates must change exactly one field.'}})
        with lock:
            library_preferences.update(value)
            return self.reply(200, dict(library_preferences))

    def do_POST(self):
        route = urlsplit(self.path).path
        raw = self.rfile.read(int(self.headers.get('Content-Length', '0')))
        if route.endswith('/feedback'):
            with lock:
                feedback_record_ids.append(route.split('/')[-2].lower())
            # Count dispatch intent without a model, provider or asynchronous run.
            return self.reply(200, {'run': {'status': 'complete'}})
        if route.endswith('/assets'):
            name = self.headers.get('X-Filename', '')
            if name.startswith('synthetic-revision-'):
                key = self.headers.get('Idempotency-Key', '').lower()
                checksum = hashlib.sha256(raw).hexdigest()
                if not key or self.headers.get('X-Content-SHA256') != checksum:
                    return self.reply(422, {'error': {'message': 'Missing receipt or byte mismatch.'}})
                with lock:
                    revision_attempts[key] = revision_attempts.get(key, 0) + 1
                    if name == 'synthetic-revision-2.png' and not revision_continue.is_set():
                        return self.reply(503, {'error': {'message': 'Second attachment interrupted.'}})
                    identifier = str(uuid.uuid5(uuid.NAMESPACE_URL, 'synthetic-asset/' + key))
                    item = {'id': identifier, 'mime_type': self.headers.get('Content-Type'),
                            'sha256': checksum, 'size_bytes': len(raw), 'filename': name}
                    if revision_uploads.setdefault(identifier, item) != item:
                        return self.reply(409, {'error': {'message': 'Changed synthetic retry.'}})
                    return self.reply(201, {'asset': item})
            with lock:
                upload_attempts.append(self.headers.get('X-Filename', ''))
                upload_keys.append(self.headers.get('Idempotency-Key', '').lower())
            if 'outage' in self.headers.get('X-Filename', ''):
                return self.reply(503, {'error': {'message': 'Synthetic service outage.'}})
            name = self.headers.get('X-Filename', '')
            if name == 'synthetic-over-limit.m4a':
                return self.reply(413, {'error': {'code': 'too_large', 'message': 'Synthetic payload limit.'}})
            if name == 'synthetic-caption-in-flight.m4a':
                voice_draft_release.wait(30)
            if name == 'synthetic-interleaved-long.m4a':
                long_upload_release.wait(30)
            if name.startswith('synthetic-background-held-') and not background_upload_release.is_set():
                background_upload_waiting.set()
                background_upload_release.wait(15)
                if name == 'synthetic-background-held-reconnect.m4a':
                    return self.reply(503, {'error': {'message': 'Old upload failed after a path change.'}})
            if name.startswith(('synthetic-timeout-', 'synthetic-reappeared-', 'synthetic-interleaved-', 'synthetic-twin-', 'synthetic-caption-', 'synthetic-background-')):
                key = self.headers.get('Idempotency-Key', '').lower()
                digest = hashlib.sha256(raw).hexdigest()
                if not key or digest != self.headers.get('X-Content-SHA256'):
                    return self.reply(422, {'error': {'message': 'Missing upload identity.'}})
                asset = {'id': str(uuid.uuid5(uuid.NAMESPACE_URL, 'fixture/' + key)),
                         'mime_type': 'audio/mp4', 'sha256': digest, 'size_bytes': len(raw), 'filename': name}
                with lock:
                    if interrupted_uploads.setdefault(key, asset) != asset:
                        return self.reply(409, {'error': {'message': 'Changed retry bytes.'}})
                if name == 'synthetic-timeout-long.m4a' and not resume_interrupted.is_set():
                    return self.reply(504, {'error': {'message': 'Synthetic timeout after storing original.'}})
                return self.reply(201, {'asset': asset})
            return self.reply(422, {'error': {'message': 'Synthetic media rejected; independent items remain valid.'}})
        value = json.loads(raw)
        if route == '/api/v1/voice/transcribe':
            with lock:
                speech_requests.append(value.get('asset_id'))
                asset = next((a for a in interrupted_uploads.values()
                              if a['id'] == value.get('asset_id') and a['filename'].startswith('synthetic-caption-')), None)
            if not asset:
                return self.reply(404, {})
            return self.reply(200, {'asset': asset, 'transcript': {
                'text': 'Synthetic spoken words', 'derived': True, 'provider': 'doubao'}})
        is_capture = route in ('/api/v1/records', '/api/v1/library/captures')
        wait_for_path_change = None
        if value.get('text') == 'Synthetic second short note' and not second_reconnect.is_set():
            wait_for_path_change = second_reconnect if next_note_release.is_set() else next_note_release
        with lock:
            attempts.append(value.get('text', ''))
            if is_capture:
                capture_routes.append({'path': route, 'id': value['id'], 'key': self.headers.get('Idempotency-Key', '').lower(),
                                       'save_only': self.headers.get('X-Tormie-Save-Only', '')})
        if value.get('text') == 'Synthetic removed context' and route.endswith('/messages'):
            return self.reply(409, {'error': {'code': 'source_excluded', 'message': 'Synthetic source removed.'}})
        if value.get('text') == 'Synthetic excluded source' and route.endswith('/messages'):
            return self.reply(404, {'error': {'code': 'source_unavailable', 'message': 'Synthetic source unavailable.'}})
        if value.get('text') == 'Synthetic missing version' and route.endswith('/messages'):
            return self.reply(409, {'error': {'code': 'source_version_missing', 'message': 'Synthetic missing version.'}})
        if value.get('text') == 'Synthetic rejected first message' and route.endswith('/messages'):
            return self.reply(422, {'error': {'message': 'Synthetic first chat message rejected.'}})
        if value.get('text') == 'Synthetic offline edit original' and not offline_edit_release.is_set():
            return self.reply(503, {'error': {'message': 'Synthetic record delivery unavailable.'}})
        if value.get('text') == 'Synthetic held original':
            release.wait(10)
        if value.get('text') == 'Synthetic short note between recordings' and not fast_note_connected.is_set():
            return self.reply(503, {'error': {'message': 'Synthetic path interrupted before text delivery.'}})
        if wait_for_path_change:
            wait_for_path_change.wait(12)
            return self.reply(503, {'error': {'message': 'Synthetic second request lost after the next reconnect.'}})
        if value.get('text') == 'Synthetic old connection' and not network_transition_release.is_set():
            network_transition_release.wait(10)
            return self.reply(503, {'error': {'message': 'Synthetic old path returned after reconnect.'}})
        if value.get('text') == 'Synthetic ack checkpoint original':
            ack_release.wait(10)
        if value.get('text') == 'Synthetic ack checkpoint message':
            message_ack_release.wait(10)
        key = (self.headers.get('X-Tormie-User-ID'), route, value['id'])
        with lock:
            store = records if is_capture else messages
            prior = store.get(key)
            if prior and prior[0] != raw:
                return self.reply(409, {'error': {'message': 'Synthetic frozen request changed.'}})
            if prior:
                return self.reply(200, prior[1])
            if is_capture:
                result = {'record': dict(value, version=1, assets=value.get('assets', []))}
                if route == '/api/v1/library/captures':
                    result['organization'] = {'status': 'queued'}
            elif route.endswith('/messages'):
                result = {'message': dict(value, role='user', created_at='2026-11-06T00:00:00Z', status='complete'), 'run': {'status': 'not_requested'}}
            else:
                return self.reply(404, {})
            store[key] = (raw, result)
        if value.get('text') == 'Synthetic question committed before withdrawal':
            return self.reply(503, {'error': {'message': 'Synthetic question response lost.'}})
        if value.get('text') in ('Synthetic checkpoint original', 'Synthetic Library lost acknowledgement'):
            return self.reply(503, {'error': {'message': 'Synthetic lost acknowledgement after remote commit.'}})
        return self.reply(200, result)


server = LoopbackHTTPServer(('127.0.0.1', 0), Handler)
with open(sys.argv[1], 'w') as output:
    output.write(str(server.server_port))
server.serve_forever()
