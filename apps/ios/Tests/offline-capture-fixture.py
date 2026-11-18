"""Disposable, synthetic-only service for local-first delivery boundaries."""
import json
import sys
import threading
from http.server import BaseHTTPRequestHandler
from urllib.parse import urlsplit
from fixture_server import LoopbackHTTPServer

release = threading.Event()
ack_release = threading.Event()
message_ack_release = threading.Event()
records = {}
messages = {}
attempts = []
capture_routes = []
library_enabled = threading.Event()
library_preferences = {'enabled': True, 'agent_read_enabled': False}
upload_attempts = []
upload_keys = []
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
        if route == '/qa/status':
            with lock:
                return self.reply(200, {'attempts': list(attempts), 'capture_routes': list(capture_routes), 'upload_attempts': list(upload_attempts), 'upload_keys': list(upload_keys), 'feedback_record_ids': list(feedback_record_ids), 'records': len(records), 'messages': len(messages)})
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
        return self.reply(404, {})

    def do_PATCH(self):
        if urlsplit(self.path).path != '/api/v1/library/settings':
            return self.reply(404, {})
        value = json.loads(self.rfile.read(int(self.headers.get('Content-Length', '0'))))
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
            return self.reply(422, {'error': {'message': 'Synthetic media rejected; independent items remain valid.'}})
        value = json.loads(raw)
        is_capture = route in ('/api/v1/records', '/api/v1/library/captures')
        with lock:
            attempts.append(value.get('text', ''))
            if is_capture:
                capture_routes.append({'path': route, 'id': value['id'], 'key': self.headers.get('Idempotency-Key', '').lower()})
        if value.get('text') == 'Synthetic rejected first message' and route.endswith('/messages'):
            return self.reply(422, {'error': {'message': 'Synthetic first chat message rejected.'}})
        if value.get('text') == 'Synthetic held original':
            release.wait(10)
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
                result = {'record': dict(value, version=1, assets=[])}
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
