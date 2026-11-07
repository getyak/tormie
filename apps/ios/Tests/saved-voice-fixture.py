"""Loopback-only synthetic saved-ASR fixture; no provider or private data."""
import json
import pathlib
import sys
import time
import subprocess
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

root = pathlib.Path(sys.argv[1])
root.mkdir(parents=True, exist_ok=True)
count = 0

class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def do_POST(self):
        global count
        body = json.loads(self.rfile.read(int(self.headers.get('Content-Length', '0'))) or '{}')
        count += 1
        number = count
        # Publish readiness only after the complete request identity is written.
        marker = root / f'request-{number}'
        temporary = marker.with_suffix('.tmp')
        temporary.write_text(self.headers.get('Idempotency-Key', ''))
        temporary.replace(marker)
        deadline = time.monotonic() + 15
        while not (root / f'release-{number}').exists() and time.monotonic() < deadline:
            time.sleep(.01)
        if number in (1, 3):
            status, response = 503, {'error': 'synthetic_unavailable'}
        else:
            record_id = self.path.split('/')[4]
            text = 'SYNTHETIC revised words 中文' if number == 4 else 'SYNTHETIC recognized words 中文'
            status, response = 200, {'record': {'id': record_id, 'text': text, 'kind': 'audio', 'captured_at': '2026-11-04T00:00:00Z', 'version': body['expected_version'] + 1,
                'assets': [{'id': 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'filename': 'synthetic.m4a', 'mime_type': 'audio/mp4'}],
                'meta': {'text_layer': 'derived_transcript', 'transcript': {'provider': 'doubao', 'derived': True, 'original_asset_id': 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'}}}}
        data = json.dumps(response).encode()
        self.send_response(status)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)

server = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
(root / 'port').write_text(str(server.server_address[1]))
if len(sys.argv) > 2:
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        result = subprocess.run([str(pathlib.Path(sys.argv[2]).resolve()), 'http://127.0.0.1:' + str(server.server_address[1]), str(root.resolve())])
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=5)
    raise SystemExit(result.returncode)
else:
    server.serve_forever()
