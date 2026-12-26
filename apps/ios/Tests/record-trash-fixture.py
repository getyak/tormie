"""Loopback-only synthetic Trash contract and lost-ack fixture; no credentials/providers."""
import hashlib
import json
import pathlib
import subprocess
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs

root = pathlib.Path(sys.argv[1])
root.mkdir(parents=True, exist_ok=True)
records = {
    'synthetic-a': dict(id='synthetic-a', text='SYNTHETIC original A', kind='text', captured_at='2026-11-11T00:00:00Z', version=3),
    'synthetic-b': dict(id='synthetic-b', text='SYNTHETIC original B', kind='text', captured_at='2026-11-11T00:00:01Z', version=1),
    'synthetic-delayed': dict(id='synthetic-delayed', text='SYNTHETIC delayed', kind='text', captured_at='2026-11-11T00:00:00Z', version=1),
    'synthetic-expired': dict(id='synthetic-expired', text='SYNTHETIC expired', kind='text', captured_at='2026-11-01T00:00:00Z', version=1),
}
for value in records.values(): value['tags'] = ['synthetic/trash']
deleted = {'synthetic-expired': '2026-11-01T00:00:00.000Z'}
receipts, restored, delete_keys, restore_keys, stale_delete_keys = {}, {}, [], [], []
sync_requests = {}
histories = {}
word_receipts = {}
voice_id = '6acb2936-01af-4d7c-af99-a38c724cf9fe'

def word_history(record_id):
    def snapshot(version, caption, speech):
        transcript = dict(derived=True, original_asset_id=voice_id, provider='whisper', text=speech)
        return dict(id=record_id, kind='audio', version=version, text=caption, captured_at='2026-11-10T15:00:00.000Z',
                    updated_at='2026-11-10T15:0%d:00.000Z' % version,
                    assets=[dict(id=voice_id, mime_type='audio/mp4'),dict(id='synthetic-photo', mime_type='image/jpeg')],
                    meta=dict(text_layer='original_text', transcript=transcript))
    return [snapshot(1,'Earlier words\n港口 ','Gate 12'),snapshot(2,'Current words','Gate 10')]
audit = dict(delete_retry_stable='false', restore_retry_stable='false', delete_cycle_new='false', expected_cycle_exact='false')

class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_): pass
    def answer(self, status, response):
        data = json.dumps(response).encode()
        self.send_response(status)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)
    def failure(self, status, code):
        self.answer(status, {'error': {'code': code, 'message': 'Synthetic ' + code}})
    def do_GET(self):
        path = urlparse(self.path).path
        if path.endswith('/config'):
            self.answer(200, {'auth': {'mode': 'email', 'providers': {}}, 'capabilities': {'ai': False, 'voice': False, 'sync': True, 'record_trash': True, 'record_layer_restoration': True}})
        elif path.endswith('/records'):
            if parse_qs(urlparse(self.path).query).get('cursor') == ['stale']:
                return self.answer(200, {'records': [records['synthetic-a']], 'next_cursor': None, 'total': 3})
            self.answer(200, {'records': [value for key, value in records.items() if key not in deleted], 'next_cursor': None, 'total': len(records) - len(deleted), 'tag_scope': '#synthetic/trash'})
        elif path.endswith('/records/trash'):
            if (root / 'fail-trash').exists(): return self.failure(503, 'trash_unavailable')
            values = [dict(**records[key], deleted_at=cycle, expires_at='2099-11-18T00:00:00.000Z' if key != 'synthetic-expired' else '2026-11-08T00:00:00.000Z') for key, cycle in deleted.items()]
            values.sort(key=lambda x: (x['deleted_at'], x['id']), reverse=True)
            cursor = parse_qs(urlparse(self.path).query).get('cursor', [None])[0]
            page = values[2:] if cursor else values[:2]
            if (root / 'hold-trash-once').exists() and not (root / 'trash-first-held').exists():
                (root / 'trash-first-held').write_text('ready')
                deadline = time.monotonic() + 15
                while not (root / 'trash-first-release').exists() and time.monotonic() < deadline: time.sleep(.01)
            self.answer(200, {'records': page, 'next_cursor': None if cursor or len(values) <= 2 else 'synthetic-next', 'total': len(values), 'retention_days': 7})
        elif path.endswith('/sync'):
            token = self.headers.get('Authorization', '').removeprefix('Bearer ')
            if token in ('synthetic-hold-voice-undo', 'synthetic-hold-voice-fresh', 'synthetic-hold-voice-split',
                         'synthetic-hold-voice-older', 'synthetic-hold-voice-live', 'synthetic-hold-voice-flight'):
                item = dict(id='synthetic-voice', text='Synthetic caption', kind='audio', version=1,
                    captured_at='2026-11-11T00:00:00Z', updated_at='2026-11-11T00:02:00.001Z',
                    assets=[{'id': 'test-wav', 'mime_type': 'audio/wav'}])
                changes = [
                    dict(seq=14, entity='record', id=item['id'], operation='delete'),
                    dict(seq=15, entity='record', id=item['id'], operation='upsert', data=item)]
                if token.endswith('-flight') and not (root / 'flight-held').exists():
                    (root / 'flight-held').touch()
                    deadline = time.monotonic() + 8
                    while not (root / 'flight-release').exists() and time.monotonic() < deadline: time.sleep(.01)
                    return self.answer(200, {'changes': changes[:1], 'cursor': '14', 'has_more': True})
                if token.endswith(('-split', '-older', '-live', '-flight')):
                    changes[0]['data'] = dict(id=item['id'], deleted_at='2026-11-11T00:02:00.000Z', restored_at=item['updated_at'])
                    cursor = parse_qs(urlparse(self.path).query).get('cursor', ['0'])[0]
                    if cursor == '0':
                        if token.endswith('-flight'): (root / 'flight-refetched').touch()
                        return self.answer(200, {'changes': changes[:1], 'cursor': '14', 'has_more': True})
                    if cursor != '14':
                        return self.answer(200, {'changes': [], 'cursor': cursor, 'has_more': False})
                    if token.endswith('-live'):
                        item['voice_processing'] = dict(id='def00000-0000-4000-8000-000000000222', record_id=item['id'],
                            asset_id='test-wav', expected_version=1, status='processing', attempt=1,
                            updated_at='2026-11-11T00:02:01.000Z')
                    return self.answer(200, {'changes': changes[1:], 'cursor': '15', 'has_more': False})
                return self.answer(200, {'changes': changes, 'cursor': '15', 'has_more': False})
            if token in ('synthetic-readback-active', 'synthetic-readback-missing'):
                action = token.removeprefix('synthetic-readback-')
                record_id = 'synthetic-readback-' + action
                if action == 'active':
                    deleted[record_id] = '2099-11-11T00:02:00.456Z'
                    change = {'seq': 12, 'entity': 'record', 'id': record_id, 'operation': 'delete'}
                else:
                    deleted.pop(record_id, None)
                    change = {'seq': 13, 'entity': 'record', 'id': record_id, 'operation': 'upsert', 'data': records[record_id]}
                return self.answer(200, {'changes': [change], 'cursor': str(change['seq']), 'has_more': False})
            if token in ('synthetic-ack-delete', 'synthetic-ack-restore'):
                action = token.removeprefix('synthetic-ack-')
                record_id = 'synthetic-ack-' + action
                if action == 'delete': change = {'seq': 11, 'entity': 'record', 'id': record_id, 'operation': 'upsert', 'data': records[record_id]}
                else: change = {'seq': 21, 'entity': 'record', 'id': record_id, 'operation': 'delete'}
                return self.answer(200, {'changes': [change], 'cursor': str(change['seq']), 'has_more': False})
            if token == 'synthetic-trash-load':
                data = dict(id='synthetic-unrelated-upsert', text='SYNTHETIC unrelated sync note', kind='text', captured_at='2026-11-11T00:00:00Z', version=1)
                return self.answer(200, {'changes': [{'seq': 1, 'entity': 'record', 'id': data['id'], 'operation': 'upsert', 'data': data}], 'cursor': '1', 'has_more': False})
            if token in ('synthetic-seq-delete', 'synthetic-seq-restore'):
                action = token.removeprefix('synthetic-seq-')
                record_id = 'synthetic-seq-' + action
                cursor = parse_qs(urlparse(self.path).query).get('cursor', ['0'])[0]
                if cursor == '0':
                    if action == 'delete':
                        other = dict(id='synthetic-seq-other', text='SYNTHETIC unrelated sequenced note', kind='text', captured_at='2026-11-11T00:00:00Z', version=1)
                        changes = [{'seq': 1, 'entity': 'record', 'id': record_id, 'operation': 'upsert', 'data': records[record_id]}, {'seq': 2, 'entity': 'record', 'id': other['id'], 'operation': 'upsert', 'data': other}]
                    else: changes = [{'seq': 10, 'entity': 'record', 'id': record_id, 'operation': 'delete'}]
                    return self.answer(200, {'changes': changes, 'cursor': str(changes[-1]['seq']), 'has_more': True})
                if action == 'delete': change = {'seq': 10, 'entity': 'record', 'id': record_id, 'operation': 'delete'}
                else: change = {'seq': 20, 'entity': 'record', 'id': record_id, 'operation': 'upsert', 'data': records[record_id]}
                (root / ('seq-' + action + '-second-started')).write_text('ready')
                deadline = time.monotonic() + 15
                while not (root / ('seq-' + action + '-second-release')).exists() and time.monotonic() < deadline: time.sleep(.01)
                return self.answer(200, {'changes': [change], 'cursor': str(change['seq']), 'has_more': False})
            if token in ('synthetic-hold-delete', 'synthetic-hold-restore'):
                action = token.removeprefix('synthetic-hold-')
                record_id = 'synthetic-race-' + action
                count = sync_requests.get(token, 0) + 1
                sync_requests[token] = count
                if action == 'delete':
                    change = {'seq': 1, 'entity': 'record', 'id': record_id, 'operation': 'upsert', 'data': dict(records[record_id])} if count == 1 else {'seq': 1, 'entity': 'record', 'id': record_id, 'operation': 'delete'}
                else:
                    change = {'seq': 1, 'entity': 'record', 'id': record_id, 'operation': 'delete'} if count == 1 else {'seq': 2, 'entity': 'record', 'id': record_id, 'operation': 'upsert', 'data': dict(records[record_id])}
                response = {'changes': [change], 'cursor': str(change['seq']), 'has_more': False}
                if count == 1:
                    (root / ('sync-' + action + '-started')).write_text('ready')
                    deadline = time.monotonic() + 15
                    while not (root / ('sync-' + action + '-release')).exists() and time.monotonic() < deadline: time.sleep(.01)
                return self.answer(200, response)
            cursor = parse_qs(urlparse(self.path).query).get('cursor', ['0'])[0]
            if cursor == '0':
                self.answer(200, {'changes': [{'seq': 1, 'entity': 'record', 'id': 'synthetic-a', 'operation': 'delete'}], 'cursor': '1', 'has_more': True})
            elif cursor == '1':
                self.answer(200, {'changes': [{'seq': 2, 'entity': 'record', 'id': 'synthetic-a', 'operation': 'upsert', 'data': records['synthetic-a']}], 'cursor': '2', 'has_more': False})
            else: self.answer(200, {'changes': [], 'cursor': cursor, 'has_more': False})
        elif path.endswith('/trash-scenario'):
            for name in ('race-delete', 'race-restore', 'replay-edit', 'seq-delete', 'seq-restore', 'ack-delete', 'ack-restore', 'readback-active', 'readback-missing'):
                record_id = 'synthetic-' + name
                records[record_id] = dict(id=record_id, text='SYNTHETIC ' + name, kind='text', captured_at='2026-11-11T00:00:00Z', version=1)
            records['synthetic-readback-active']['version'] = 2
            deleted['synthetic-readback-missing'] = '2099-11-11T00:01:00.123Z'
            records['synthetic-stale-delete'] = dict(id='synthetic-stale-delete', text='SYNTHETIC restored on another device', kind='text', captured_at='2026-11-11T00:00:00Z', version=1)
            records['synthetic-new-version'] = dict(id='synthetic-new-version', text='SYNTHETIC revised on another device', kind='text', captured_at='2026-11-11T00:00:00Z', version=2)
            self.answer(200, {'ok': True})
        elif '/records/' in path:
            record_id = path.rsplit('/', 1)[-1]
            if record_id.startswith('synthetic-history-'):
                history = histories.setdefault(record_id,word_history(record_id))
                return self.answer(200,dict(record=history[-1],versions=history))
            if record_id == 'synthetic-deferred-proxy': return self.answer(404, {})
            if record_id.startswith('synthetic-deferred-') and record_id not in records:
                item = dict(id=record_id, text='Synthetic original', kind='text', captured_at='2026-11-11T00:00:00Z',
                            version=1, updated_at='2026-11-11T00:01:00Z')
                if record_id == 'synthetic-deferred-changed':
                    item.update(text='Synthetic newer words', version=2, updated_at='2026-11-11T00:03:00Z')
                if record_id == 'synthetic-deferred-restored':
                    item.update(updated_at='2026-11-11T00:02:00Z')
                if record_id == 'synthetic-deferred-slow':
                    (root / 'preflight-started').write_text('ready')
                    deadline = time.monotonic() + 12
                    while not (root / 'preflight-release').exists() and time.monotonic() < deadline: time.sleep(.01)
                records[record_id] = item
            if record_id == 'synthetic-access-denied': return self.failure(403, 'forbidden')
            if record_id == 'synthetic-access-gone': return self.failure(410, 'gone')
            if record_id == 'synthetic-access-outage': return self.failure(503, 'unavailable')
            if record_id == 'synthetic-access-proxy': return self.answer(404, {})
            if record_id == 'synthetic-access-mismatch': return self.answer(200, {'record': records['synthetic-a']})
            if record_id.startswith('synthetic-access-ordered-'):
                started = root / (record_id + '-started')
                if not started.exists():
                    started.write_text('ready')
                    deadline = time.monotonic() + 15
                    while not (root / (record_id + '-release')).exists() and time.monotonic() < deadline: time.sleep(.01)
                    if record_id.endswith('-old'):
                        return self.answer(200, {'record': dict(records['synthetic-a'], id=record_id, version=1)})
                    return self.failure(403, 'forbidden')
                if record_id.endswith('-deny'): return self.failure(503, 'unavailable')
                return self.answer(200, {'record': dict(records['synthetic-a'], id=record_id, version=2)})
            if record_id == 'synthetic-access-delayed':
                (root / 'access-started').write_text('ready')
                deadline = time.monotonic() + 15
                while not (root / 'access-release').exists() and time.monotonic() < deadline: time.sleep(.01)
                return self.failure(403, 'forbidden')
            status = 404 if record_id not in records or record_id in deleted else 200
            response = {'error': {'code': 'not_found', 'message': 'Synthetic not_found'}} if status == 404 else {'record': dict(records[record_id])}
            if record_id.startswith('synthetic-readback-'):
                action = record_id.removeprefix('synthetic-readback-')
                (root / ('readback-' + action + '-started')).write_text('ready')
                deadline = time.monotonic() + 15
                while not (root / ('readback-' + action + '-release')).exists() and time.monotonic() < deadline: time.sleep(.01)
            self.answer(status, response)
        elif path.endswith('/trash-audit'): self.answer(200, audit)
        else: self.failure(404, 'not_found')
    def do_DELETE(self):
        record_id = urlparse(self.path).path.rsplit('/', 1)[-1]
        body = json.loads(self.rfile.read(int(self.headers.get('Content-Length', '0'))) or '{}')
        if record_id.startswith('synthetic-deferred-'):
            previous = root / (record_id + '-request')
            key = self.headers.get('Idempotency-Key', '')
            if previous.exists() and previous.read_text() != key:
                return self.failure(409, 'wrong_deletion_cycle')
            first = not previous.exists()
            previous.write_text(key)
            if body.get('expected_updated_at') != '2026-11-11T00:01:00Z':
                return self.failure(409, 'stale_deletion')
            if record_id == 'synthetic-deferred-lost' and first:
                return self.failure(503, 'lost_ack')
            if record_id == 'synthetic-deferred-committed' and not first:
                (root / 'receipt-retry').write_text('ready')
                deadline = time.monotonic() + 12
                while not (root / 'receipt-release').exists() and time.monotonic() < deadline: time.sleep(.01)
            if record_id == 'synthetic-deferred-late':
                records[record_id].update(text='Synthetic peer during submit', version=2, updated_at='2026-11-11T00:04:00Z')
        if record_id == 'synthetic-voice':
            if body != {'expected_version': 1, 'expected_updated_at': '2026-11-11T00:01:59.999Z',
                        'cancel_voice_job_id': 'def00000-0000-4000-8000-000000000111'}:
                return self.failure(409, 'record_busy')
            original = b'Synthetic imported recording'
            records[record_id] = dict(id=record_id, text='Synthetic caption', kind='audio', version=1,
                                      captured_at='2026-11-11T00:00:00Z', assets=[{'id': 'test-wav', 'mime_type': 'audio/wav',
                                      'sha256': hashlib.sha256(original).hexdigest(), 'size_bytes': len(original)}])
        key = self.headers.get('Idempotency-Key', '')
        if not key or not self.headers.get('X-Tormie-User-ID'): return self.failure(409, 'missing_owner')
        if record_id == 'synthetic-readback-missing': return self.failure(409, 'stale_deletion')
        if body.get('expected_version') != records[record_id]['version']: return self.failure(409, 'version_conflict')
        if record_id == 'synthetic-stale-delete':
            stale_delete_keys.append(key)
            audit['stale_delete_attempts'] = str(len(stale_delete_keys))
            if len(stale_delete_keys) == 3:
                audit['stale_delete_new'] = str(stale_delete_keys[0] == stale_delete_keys[1] and key != stale_delete_keys[0]).lower()
        if key in receipts and deleted.get(record_id) != receipts[key]['deleted_at']: return self.failure(409, 'stale_deletion')
        if record_id == 'synthetic-delayed':
            (root / 'delete-started').write_text('ready')
            deadline = time.monotonic() + 15
            while not (root / 'delete-release').exists() and time.monotonic() < deadline: time.sleep(.01)
        if record_id == 'synthetic-a':
            delete_keys.append(key)
            if len(delete_keys) == 2: audit['delete_retry_stable'] = str(delete_keys[0] == key).lower()
            if len(delete_keys) == 3: audit['delete_cycle_new'] = str(key != delete_keys[0]).lower()
        if key not in receipts:
            cycle = f'2099-11-11T00:00:{len(receipts):02d}.123Z'
            deleted[record_id] = cycle
            receipts[key] = {'deleted': True, 'record_id': record_id, 'version': records[record_id]['version'], 'deleted_at': cycle, 'expires_at': '2099-11-18T00:00:00.123Z'}
        if record_id.startswith('synthetic-seq-') or record_id.startswith('synthetic-ack-'): receipts[key]['sync_seq'] = 10
        if record_id == 'synthetic-deferred-committed' and first:
            return self.failure(503, 'lost_committed_ack')
        if record_id == 'synthetic-ack-delete':
            del deleted[record_id]
            (root / 'ack-delete-started').write_text('ready')
            deadline = time.monotonic() + 15
            while not (root / 'ack-delete-release').exists() and time.monotonic() < deadline: time.sleep(.01)
        if record_id == 'synthetic-stale-delete' and len(stale_delete_keys) == 1:
            # Deletion committed, acknowledgment lost, then another device restores it.
            del deleted[record_id]
            return self.failure(503, 'lost_delete_ack')
        if record_id == 'synthetic-a' and len(delete_keys) == 1:
            return self.failure(503, 'lost_delete_ack')
        self.answer(200, receipts[key])
    def do_POST(self):
        record_id = urlparse(self.path).path.split('/')[-2]
        body = json.loads(self.rfile.read(int(self.headers.get('Content-Length', '0'))) or '{}')
        key = self.headers.get('Idempotency-Key', '')
        cycle = body.get('expected_deleted_at')
        if not key or not self.headers.get('X-Tormie-User-ID'): return self.failure(409, 'missing_owner')
        if record_id.startswith('synthetic-history-'):
            layer = urlparse(self.path).path.split('/')[-1].split('-')[0]
            history = histories[record_id]
            if key in word_receipts:
                previous, response = word_receipts[key]
                if previous != body: return self.failure(409,'retry_changed')
                return self.answer(200, response)
            source, current = history[0],history[-1]
            expected = {'expected_version':current['version'],'expected_updated_at':current['updated_at'],
                        'restore_'+layer+'_from_version':1}
            if layer == 'transcript': expected['original_asset_id'] = voice_id
            if expected != body: return self.failure(409,'version_conflict')
            if record_id == 'synthetic-history-changed':
                history.append(dict(current,version=3,text='Other device',updated_at='2026-11-10T15:03:20.000Z'))
                return self.failure(409,'version_conflict')
            version = current['version'] + 1
            restored_snapshot = dict(current,version=version,updated_at='2026-11-10T15:0%d:00.000Z' % version,meta=dict(current['meta']))
            marker = dict(from_version=1,to_version=version)
            if layer == 'transcript':
                marker['original_asset_id'] = voice_id
                restored_snapshot['meta']['transcript'] = source['meta']['transcript']
            else: restored_snapshot['text'] = source['text']
            restored_snapshot['meta'][layer+'_restoration'] = marker
            if record_id == 'synthetic-history-forged':
                marker['from_version'] = 0
                return self.answer(200,dict(record=restored_snapshot))
            history.append(restored_snapshot)
            response = dict(record=restored_snapshot)
            word_receipts[key] = body,response
            if record_id == 'synthetic-history-lost' and version == 3: return self.failure(503,'lost_receipt')
            return self.answer(200,response)
        if record_id == 'synthetic-b':
            (root / 'restore-started').write_text('ready')
            deadline = time.monotonic() + 15
            while not (root / 'restore-release').exists() and time.monotonic() < deadline: time.sleep(.01)
        if record_id == 'synthetic-expired': return self.failure(410, 'trash_expired')
        if key in restored and deleted.get(record_id) not in (None, cycle): return self.failure(409, 'stale_deletion')
        if key not in restored:
            if deleted.get(record_id) != cycle: return self.failure(409, 'stale_deletion')
            audit['expected_cycle_exact'] = str(cycle.endswith('.123Z')).lower()
            del deleted[record_id]
            restored[key] = {'restored': True, 'record': records[record_id]}
        if record_id == 'synthetic-a':
            restore_keys.append(key)
            if len(restore_keys) == 1: return self.failure(503, 'lost_restore_ack')
            if len(restore_keys) == 2: audit['restore_retry_stable'] = str(restore_keys[0] == key).lower()
        if record_id == 'synthetic-replay-edit' and records[record_id]['version'] == 1:
            records[record_id] = dict(records[record_id], version=2, text='SYNTHETIC edited after lost restore acknowledgment')
            return self.failure(503, 'lost_restore_ack')
        response = dict(restored[key], record=records[record_id])
        if record_id.startswith('synthetic-seq-') or record_id.startswith('synthetic-ack-'): response['sync_seq'] = 20
        if record_id == 'synthetic-ack-restore':
            deleted[record_id] = '2099-11-11T00:01:00.456Z'
            (root / 'ack-restore-started').write_text('ready')
            deadline = time.monotonic() + 15
            while not (root / 'ack-restore-release').exists() and time.monotonic() < deadline: time.sleep(.01)
        self.answer(200, response)

server = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
thread = threading.Thread(target=server.serve_forever, daemon=True)
thread.start()
try:
    result = subprocess.run([str(pathlib.Path(sys.argv[2]).resolve()), 'http://127.0.0.1:' + str(server.server_address[1]), str(root.resolve())])
finally:
    server.shutdown(); server.server_close(); thread.join(timeout=5)
raise SystemExit(result.returncode)
