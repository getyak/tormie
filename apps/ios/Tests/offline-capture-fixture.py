"""Disposable, synthetic-only service for local-first delivery boundaries."""
import json
import hashlib
import uuid
import sys
import threading
from http.server import BaseHTTPRequestHandler
from urllib.parse import urlsplit
from fixture_server import LoopbackHTTPServer

release = threading.Event()
ack_release = threading.Event()
message_ack_release = threading.Event()
network_transition_release = threading.Event()
offline_edit_release = threading.Event()
offline_handoff_release = threading.Event()
synced_offline = threading.Event()
record_edits = {}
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
        if route.endswith('/config'):
            return self.reply(200, {'auth': {'mode': 'server', 'providers': {}}, 'capabilities': {'ai': False, 'voice': False, 'sync': True, 'shared_library': library_enabled.is_set()}})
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
                versions = self.record_versions(route.split('/')[-1])
                if versions:
                    return self.reply(200, {'record': versions[-1], 'versions': versions})
        return self.reply(404, {})

    def record_versions(self, record_id):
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
            if value.get('text') == 'Synthetic draft saved after reconnect' and not offline_handoff_release.is_set():
                return self.reply(503, {'error': {'message': 'Synthetic edit delivery unavailable.'}})
            record_id = route.split('/')[-1]
            owner = self.headers.get('X-Tormie-User-ID')
            request_id = self.headers.get('Idempotency-Key')
            if not request_id:
                return self.reply(400, {})
            with lock:
                key = (owner, record_id, request_id)
                if key in edit_receipts:
                    supplied, receipt = edit_receipts[key]
                    return self.reply(200, receipt) if supplied == value else self.reply(409, {})
                versions = self.record_versions(record_id)
                if not versions:
                    return self.reply(404, {})
                current = versions[-1]
                if value.get('expected_version') != current['version']:
                    return self.reply(409, {'error': {'code': 'version_conflict', 'message': 'Synthetic newer version.'}})
                removed = set(value.get('remove_image_asset_ids', []))
                assets = current['assets']
                if removed:
                    images = {item['id'] for item in assets if item['mime_type'].startswith('image/')}
                    if not removed <= images:
                        return self.reply(400, {'error': {'code': 'invalid_assets', 'message': 'Choose an original photo.'}})
                    assets = [item for item in assets if item['id'] not in removed]
                    if not assets and not value['text'].strip():
                        return self.reply(400, {'error': {'message': 'A note needs text or an attachment.'}})
                edited = dict(current, text=value['text'], assets=assets, version=current['version'] + 1)
                record_edits.setdefault((owner, record_id), []).append(edited)
                receipt = {'record': edited, 'versions': [*versions, edited]}
                edit_receipts[key] = (value, receipt)
                if edited['text'] == 'Synthetic offline edit first revision':
                    return self.reply(503, {'error': {'message': 'Synthetic edit committed before response was lost.'}})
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
            with lock:
                upload_attempts.append(self.headers.get('X-Filename', ''))
                upload_keys.append(self.headers.get('Idempotency-Key', '').lower())
            if 'outage' in self.headers.get('X-Filename', ''):
                return self.reply(503, {'error': {'message': 'Synthetic service outage.'}})
            name = self.headers.get('X-Filename', '')
            if name.startswith('synthetic-timeout-'):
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
        is_capture = route in ('/api/v1/records', '/api/v1/library/captures')
        with lock:
            attempts.append(value.get('text', ''))
            if is_capture:
                capture_routes.append({'path': route, 'id': value['id'], 'key': self.headers.get('Idempotency-Key', '').lower()})
        if value.get('text') == 'Synthetic rejected first message' and route.endswith('/messages'):
            return self.reply(422, {'error': {'message': 'Synthetic first chat message rejected.'}})
        if value.get('text') == 'Synthetic offline edit original' and not offline_edit_release.is_set():
            return self.reply(503, {'error': {'message': 'Synthetic record delivery unavailable.'}})
        if value.get('text') == 'Synthetic held original':
            release.wait(10)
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
        if value.get('text') in ('Synthetic checkpoint original', 'Synthetic Library lost acknowledgement'):
            return self.reply(503, {'error': {'message': 'Synthetic lost acknowledgement after remote commit.'}})
        return self.reply(200, result)


server = LoopbackHTTPServer(('127.0.0.1', 0), Handler)
with open(sys.argv[1], 'w') as output:
    output.write(str(server.server_port))
server.serve_forever()
