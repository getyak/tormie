"""Disposable synthetic-only job admission boundary; no provider, microphone or credentials."""
import hashlib
import json
import pathlib
import select
import socket
import subprocess
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

state = {'legacy': 0, 'creates': 0, 'admissions': 0, 'keys': [], 'selected_assets': [], 'saved_before_admission': True, 'feedback': 0, 'feedback_includes': []}
records = {}
jobs = {}
latest_mode = ''
uncertain_records = set()
result_reads = {}
stream_state = {'mode': '', 'requests': 0, 'waiting': '', 'closed': 0}
stream_release = threading.Event()
privacy_started = threading.Event()
privacy_release = threading.Event()
manual_release = threading.Event()
filtered_started = threading.Event()
filtered_release = threading.Event()
receipt_started = threading.Event()
receipt_release = threading.Event()
chat_result_started = threading.Event()
chat_result_release = threading.Event()
state['chat_posts'] = 0
receipt_requests = {}
upload_release = threading.Event()
filtered_record = {}

class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_): pass
    def wait_for_stream_release(self):
        deadline = time.monotonic() + 5
        while not stream_release.wait(.01) and time.monotonic() < deadline:
            ready, _, _ = select.select([self.connection], [], [], 0)
            try:
                closed = ready and not self.connection.recv(1, socket.MSG_PEEK)
            except ConnectionResetError:
                closed = True
            if closed:
                stream_state['closed'] += 1
                return False
        return True
    def stream_asset(self):
        kind, phase = stream_state['mode'].split(':')
        stream_state['requests'] += 1
        if phase == 'headers':
            stream_state['waiting'] = phase
            if not self.wait_for_stream_release(): return
        value = b'0123456789'
        self.send_response(206 if kind == 'audio' else 200)
        self.send_header('Content-Type', 'audio/wav' if kind == 'audio' else 'image/png')
        if kind == 'audio': self.send_header('Content-Range', 'bytes 0-9/10')
        self.send_header('Content-Length', '10'); self.end_headers()
        try:
            if phase == 'body':
                self.wfile.write(value[:1]); self.wfile.flush()
                stream_state['waiting'] = phase
                if not self.wait_for_stream_release(): return
                value = value[1:]
            self.wfile.write(value)
        except (BrokenPipeError, ConnectionResetError):
            stream_state['closed'] += 1
    def reply(self, status, value, retry=None):
        data = json.dumps(value).encode()
        self.send_response(status)
        if retry is not None: self.send_header('Retry-After', str(retry))
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(data)))
        self.end_headers(); self.wfile.write(data)
    def do_GET(self):
        if self.path.endswith('/qa-filtered-barrier'):
            return self.reply(200, {'ok': filtered_started.wait(5)})
        if '/sync?' in self.path and latest_mode == 'filtered-restore':
            record_id = filtered_record['id']
            data = {'id': record_id, 'deleted_at': '2026-11-11T00:01:00.000Z',
                    'restored_at': filtered_record['updated_at']}
            return self.reply(200, {'changes': [{'seq': 1, 'entity': 'record', 'operation': 'delete',
                'id': record_id, 'data': data}], 'cursor': '1', 'has_more': False})
        if self.path.endswith('/qa-privacy-barrier'):
            return self.reply(200, {'ok': privacy_started.wait(5)})
        if self.path.endswith('/privacy') and (latest_mode.startswith('legacy-') or latest_mode == 'privacy-held'):
            state['privacy_reads'] = state.get('privacy_reads', 0) + 1
            if latest_mode == 'privacy-held':
                privacy_started.set()
                privacy_release.wait(12)
            if latest_mode == 'legacy-unavailable':
                return self.reply(503, {'error': 'synthetic_privacy_unavailable'})
            provider = {'provider': 'Synthetic', 'model': 'synthetic', 'description': 'Synthetic fixture only'}
            owner = '12345678-1234-4234-8234-123456789012'
            if latest_mode == 'legacy-other-owner':
                owner = '22222222-2222-4222-8222-222222222222'
            return self.reply(200, {'user_id': owner, 'ai_processing': False,
                'voice_transcription': latest_mode != 'legacy-revoked',
                'disclosure': {'version': 'synthetic-v1', 'ai': provider, 'voice': provider,
                    'terms': 'Synthetic permission', 'policy_url': 'https://example.invalid/privacy'}})
        if self.path.endswith('/config'):
            state['configuration_reads'] = state.get('configuration_reads', 0) + 1
            if latest_mode == 'configuration-hold-upload': return self.reply(503, {'error': {'message': 'Synthetic limits'}}, retry=3)
            if latest_mode == 'config-throttled': return self.reply(503, {'error': {'message': 'Temporary limit'}}, retry=30)
            if latest_mode in ('config-unavailable', 'offline-capture'): return self.reply(503, {'error': 'synthetic_config_unavailable'})
            return self.reply(200, {'auth': {'mode': 'server', 'providers': {}}, 'capabilities': {'ai': True, 'voice': True, 'sync': True, 'voice_jobs': latest_mode != 'replay-without-jobs', **({'voice_attachment_transcripts': True} if latest_mode == 'writer-supported' else {}), 'voice_waveforms': True}, 'voice': {'provider': 'doubao', 'record_transcript': True}})
        if self.path.endswith('/qa-counts'): return self.reply(200, state)
        if self.path.endswith('/qa-receipt-ready'):
            return self.reply(200, {'ok': receipt_started.wait(6)})
        if self.path.endswith('/qa-chat-result-ready'):
            return self.reply(200, {'ok': chat_result_started.wait(6)})
        if self.path.endswith('/qa-result-reads'): return self.reply(200, result_reads)
        if self.path.endswith('/qa-stream-status'): return self.reply(200, stream_state)
        if self.path.endswith('/transcription'):
            if latest_mode == 'original-unavailable': return self.reply(404, {'error': {'code': 'not_found', 'message': 'SYNTHETIC original removed'}})
            record_id = self.path.split('/')[4]
            result_reads[record_id] = result_reads.get(record_id, 0) + 1
            if latest_mode == 'hold-chat-result':
                chat_result_started.set()
                chat_result_release.wait(12)
            if latest_mode == 'result-pending':
                time.sleep(0.15)
                return self.reply(200, {'job': jobs[record_id], 'record': dict(records[record_id], voice_processing=jobs[record_id])})
            if latest_mode == 'restored-without-job':
                record = dict(records[record_id], updated_at='2026-11-11T00:00:15.000Z')
                record.pop('voice_processing', None)
                return self.reply(200, {'job': None, 'record': record})
            if latest_mode == 'result-throttled':
                return self.reply(429, {'error': {'message': 'Synthetic result cooldown'}}, retry=2)
            record = dict(records[record_id]); job = dict(jobs[record_id]); job['status'] = 'complete'; job['updated_at'] = '2026-11-11T00:00:05Z'
            record.update({'version': 2, 'text': 'SYNTHETIC shared chat recognized words', 'meta': {'text_layer': 'derived_transcript', 'transcript': {'provider': 'synthetic', 'derived': True, 'original_asset_id': 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'}}, 'voice_processing': job})
            if latest_mode in ('other-job', 'human-edit'):
                record['version'] = 3; record['text'] = 'SYNTHETIC newer words from another action'
                if latest_mode == 'other-job': job['id'] = 'synthetic-other-job'; job['expected_version'] = 2
            return self.reply(200, {'job': job, 'record': record})
        if '/assets/' in self.path:
            if self.headers.get('Authorization') != 'Bearer synthetic-only' or self.headers.get('X-Tormie-User-ID') != '12345678-1234-4234-8234-123456789012': return self.reply(401, {})
            if stream_state['mode']: return self.stream_asset()
            value = b'0123456789'
            start, end = map(int, self.headers['Range'].removeprefix('bytes=').split('-'))
            end = min(end, len(value) - 1); part = value[start:end + 1]
            self.send_response(206); self.send_header('Content-Type', 'audio/wav')
            self.send_header('Content-Range', f'bytes {start}-{end}/{len(value)}')
            self.send_header('Content-Length', str(len(part))); self.end_headers(); self.wfile.write(part); return
        return self.reply(404, {'error': 'synthetic_missing'})
    def do_PUT(self):
        raw = self.rfile.read(int(self.headers.get('Content-Length', '0')))
        body = json.loads(raw or '{}')
        if (not self.path.endswith('/privacy') or latest_mode != 'settings-held' or
                body.get('previous_voice_transcription') is not True or
                body.get('previous_ai_processing') is not True or body.get('ai_only') is not True or
                body.get('ai_processing') is not False or body.get('voice_transcription') is not True):
            return self.reply(400, {'error': 'synthetic_expected_scoped_settings'})
        privacy_started.set()
        privacy_release.wait(12)
        provider = {'provider': 'Synthetic', 'model': 'synthetic', 'description': 'Synthetic fixture only'}
        return self.reply(200, {'user_id': '12345678-1234-4234-8234-123456789012',
            'ai_processing': False, 'voice_transcription': True,
            'disclosure': {'version': 'synthetic-v1', 'ai': provider, 'voice': provider,
                'terms': 'Synthetic permission', 'policy_url': 'https://example.invalid/privacy'}})
    def do_POST(self):
        global latest_mode
        raw = self.rfile.read(int(self.headers.get('Content-Length', '0')))
        if self.path.endswith('/assets'):
            state['attempts'] = state.get('attempts', 0) + 1
            if latest_mode == 'configuration-hold-upload':
                upload_release.wait(15)
                return self.reply(503, {'error': 'synthetic_hold_finished'})
            if latest_mode == 'portal':
                page = b'<html><title>Synthetic guest access</title></html>'
                self.send_response(200)
                self.send_header('Content-Type', 'text/html; charset=utf-8')
                self.send_header('Content-Length', str(len(page)))
                self.end_headers()
                self.wfile.write(page)
                return
            if latest_mode == 'maintenance':
                return self.reply(503, {'error': {'message': 'Synthetic maintenance'}}, retry=2)
            if latest_mode == 'offline-capture': return self.reply(503, {'error': 'synthetic_transport_unavailable'})
            state['uploads'] = state.get('uploads', 0) + 1
            state['last_upload_digest'] = hashlib.sha256(raw).hexdigest()
            return self.reply(201, {'asset': {'id': 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'mime_type': 'audio/wav'}})
        body = json.loads(raw or '{}')
        if self.path.endswith('/qa-stream-mode'):
            mode = body.get('mode', '')
            if mode not in ['', 'audio:headers', 'audio:body', 'preview:headers', 'preview:body']: return self.reply(400, {})
            stream_release.clear()
            stream_state.update(mode=mode, requests=0, waiting='', closed=0)
            return self.reply(200, {'ok': True})
        if self.path.endswith('/qa-stream-release'):
            stream_release.set()
            return self.reply(200, {'ok': True})
        if self.path.endswith('/qa-release-upload'):
            upload_release.set()
            return self.reply(200, {'ok': True})
        if self.path.endswith('/qa-release-privacy'):
            privacy_release.set()
            return self.reply(200, {'ok': True})
        if self.path.endswith('/qa-release-manual'):
            manual_release.set()
            return self.reply(200, {'ok': True})
        if self.path.endswith('/qa-release-filtered'):
            filtered_release.set()
            return self.reply(200, {'ok': True})
        if self.path.endswith('/qa-release-receipt'):
            receipt_release.set()
            return self.reply(200, {'ok': True})
        if self.path.endswith('/qa-release-chat-result'):
            chat_result_release.set()
            return self.reply(200, {'ok': True})
        if self.path.endswith('/qa-mode'):
            latest_mode = body.get('mode', '')
            if latest_mode == 'hold-chat-result':
                chat_result_started.clear()
                chat_result_release.clear()
            if latest_mode == 'hold-original-receipt':
                receipt_started.clear()
                receipt_release.clear()
            if latest_mode in ('privacy-held', 'settings-held'):
                privacy_started.clear()
                privacy_release.clear()
            return self.reply(200, {'ok': True})
        if self.path.endswith('/voice/transcribe') and latest_mode == 'legacy-approved':
            state['legacy'] += 1
            return self.reply(200, {'asset': {'id': body['asset_id'], 'mime_type': 'audio/wav'},
                'transcript': {'text': 'SYNTHETIC approved transcript', 'provider': 'doubao', 'derived': True}})
        if self.path.endswith('/records'):
            if latest_mode in ('hold-original-receipt', 'replay-without-jobs'):
                key = self.headers.get('Idempotency-Key', '').lower()
                digest = hashlib.sha256(raw).hexdigest()
                if not key or key != body['id'].lower() or receipt_requests.setdefault(key, digest) != digest:
                    return self.reply(409, {'error': {'message': 'Synthetic replay did not match original.'}})
                if key in records:
                    state['receipt_replays'] = state.get('receipt_replays', 0) + 1
                    return self.reply(200, {'record': records[key]})
            state['creates'] += 1
            assets = body.get('assets') or [{'id': 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'mime_type': 'audio/wav'}]
            assets = [{'id': value, 'mime_type': 'audio/wav'} if isinstance(value, str) else value for value in assets]
            record = {'id': body['id'], 'text': body.get('text', ''), 'kind': 'audio', 'captured_at': '2026-11-11T00:00:00Z', 'version': 1, 'assets': assets}
            if latest_mode == 'legacy-approved' and body.get('meta', {}).get('transcript_placement') == 'attachment':
                record['meta'] = body['meta']
            if latest_mode == 'restored-without-job':
                record['updated_at'] = '2026-11-11T00:00:00.010Z'
            records[record['id']] = record
            if latest_mode == 'hold-original-receipt':
                receipt_started.set()
                receipt_release.wait(12)
            return self.reply(201, {'record': record})
        attachment = self.path.endswith('/attachment-transcription')
        if attachment:
            state.setdefault('attachment_keys', []).append(self.headers.get('Idempotency-Key', '').lower())
            if latest_mode != 'writer-supported':
                return self.reply(404, {'error': {'code': 'not_found', 'message': 'Synthetic old endpoint'}})
        if self.path.endswith('/transcription') or attachment:
            record_id = self.path.split('/')[4]
            state['admissions'] += 1; state['keys'].append(self.headers.get('Idempotency-Key', ''))
            state['selected_assets'].append(body.get('asset_id'))
            if latest_mode == 'filtered-restore':
                filtered_record.update(id=record_id, updated_at='2026-11-11T00:01:00.001Z')
                if body.get('expected_updated_at') != filtered_record['updated_at']:
                    return self.reply(409, {'error': {'code': 'voice_source_changed', 'message': 'Wrong restored edition'}})
                records[record_id].update(filtered_record)
                filtered_started.set()
                filtered_release.wait(10)
            if latest_mode == 'restored-without-job' and body.get('expected_updated_at') != records[record_id]['updated_at']:
                return self.reply(400, {'error': {'code': 'invalid_updated_at', 'message': 'Missing original revision'}})
            if latest_mode == 'speech-wait':
                return self.reply(429, {'error': {'message': 'Synthetic speech throttling'}}, retry=2)
            if latest_mode == 'voice-consent-denied':
                return self.reply(403, {'error': {'code': 'voice_consent_required', 'message': 'SYNTHETIC voice permission revoked'}})
            if latest_mode == 'admission-conflict': return self.reply(409, {'error': {'code': 'version_conflict', 'message': 'SYNTHETIC source changed before admission'}})
            if latest_mode == 'admission-retired': return self.reply(409, {'error': {'code': 'voice_source_changed', 'message': 'Synthetic restore before transcription'}})
            if latest_mode == 'admission-uncertain' and record_id not in uncertain_records:
                uncertain_records.add(record_id)
                return self.reply(503, {'error': 'synthetic_uncertain_ack'})
            if self.headers.get('Idempotency-Key', '').lower() == 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb':
                manual_release.wait(12)
            state['saved_before_admission'] &= record_id in records
            if state['admissions'] == 1: return self.reply(503, {'error': 'synthetic_lost_admission_ack'})
            record = dict(records[record_id])
            selected = body.get('asset_id') or record['assets'][0]['id']
            job = {'id': 'synthetic-job', 'record_id': record_id, 'asset_id': selected, 'asset_ids': [selected], 'expected_version': body['expected_version'], 'status': 'processing', 'attempt': 1, 'updated_at': '2026-11-11T00:00:01Z'}
            if latest_mode == 'receipt-failed':
                job.update(status='failed', error={'message': 'Synthetic failed recognition', 'retryable': True})
            if latest_mode == 'receipt-review':
                job.update(status='needs_review', result_text='Synthetic words for review')
            jobs[record_id] = job
            record['voice_processing'] = job
            return self.reply(202, {'job': job, 'record': record})
        if self.path.endswith('/messages'):
            state['chat_posts'] += 1
            if latest_mode == 'restored-before-send' and self.headers.get('X-Tormie-Voice-Jobs') == 'synthetic-job':
                return self.reply(409, {'error': {'code': 'voice_source_changed', 'message': 'Synthetic restore before delivery'}})
            return self.reply(201, {'message': {'id': body['id'], 'role': 'user', 'text': body.get('text', ''), 'sources': body.get('sources', []), 'conversation_id': 'synthetic-conversation', 'created_at': '2026-11-11T00:00:00Z'}})
        if self.path.endswith('/feedback'):
            state['feedback_includes'].append(body.get('include_transcript'))
            if latest_mode == 'feedback-unavailable': return self.reply(503, {'error': 'synthetic_feedback_unavailable'})
            if latest_mode == 'feedback-conflict': return self.reply(409, {'error': {'code': 'version_conflict', 'message': 'SYNTHETIC edit between feedback read and admission'}})
            state['feedback'] += 1
            return self.reply(202, {'run': {'status': 'completed'}})
        state['legacy'] += 1
        return self.reply(500, {'error': 'legacy_asr_must_not_be_called'})

server = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
thread = threading.Thread(target=server.serve_forever, daemon=True); thread.start()
try:
    result = subprocess.run([str(pathlib.Path(sys.argv[1]).resolve()), 'http://127.0.0.1:' + str(server.server_address[1])])
finally:
    server.shutdown(); server.server_close(); thread.join(timeout=5)
raise SystemExit(result.returncode)
