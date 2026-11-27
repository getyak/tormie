"""Run a pinned DSH with an offline synthetic Messages provider and an MCP read tool."""

import argparse
import http.server
import json
import os
from pathlib import Path
import queue
import subprocess
from tempfile import mkdtemp
import threading
import time
from uuid import uuid4

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--node', type=Path, required=True)
parser.add_argument('--dsh', type=Path, required=True, help='Path to the published @deepseek-ai/dsh lib/bin.js')
parser.add_argument('--artifact', type=Path, required=True, help='Existing task-owned external artifact directory')
parser.add_argument('--expect-version', required=True)
args = parser.parse_args()
node = args.node.resolve(strict=True)
dsh = args.dsh.resolve(strict=True)
package = json.loads((dsh.parent.parent / 'package.json').read_text())
if package['name'] != '@deepseek-ai/dsh' or package['version'] != args.expect_version:
    parser.error('Installed DSH does not match the requested package and version.')
if not os.path.isfile('/usr/bin/sandbox-exec'):
    parser.error('This probe requires the macOS seatbelt launcher.')
root = Path(mkdtemp(prefix='dsh-eval-', dir=args.artifact.resolve(strict=True)))
home = root / 'home'
home.mkdir()
(root / 'tmp').mkdir()
runtime = dsh.parents[3]
host_home = Path.home().resolve()
session_id = str(uuid4())
requests = []
tool_calls = []

class Provider(http.server.BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        if self.path == '/mcp':
            return self.mcp(body)
        requests.append((self.path, body))
        events = [
            ('message_start', {'message': {'id': 'msg_fixture', 'type': 'message', 'role': 'assistant', 'model': 'deepseek-v4-flash', 'content': [], 'stop_reason': None, 'usage': {'input_tokens': 12, 'output_tokens': 0}}}),
            ('content_block_start', {'index': 0, 'content_block': {'type': 'text', 'text': ''}}),
            ('content_block_delta', {'index': 0, 'delta': {'type': 'text_delta', 'text': 'SYNTHETIC_DSH_RESPONSE'}}),
            ('content_block_stop', {'index': 0}),
            ('message_delta', {'delta': {'stop_reason': 'end_turn', 'stop_sequence': None}, 'usage': {'output_tokens': 5}}),
            ('message_stop', {})
        ]
        if len(requests) == 1:
            tools = body.get('tools') or []
            assert len(tools) == 1, tools
            events[1:5] = [
                ('content_block_start', {'index':0,'content_block':{'type':'tool_use','id':'fixture_tool_1','name':tools[0]['name'],'input':{}}}),
                ('content_block_delta', {'index':0,'delta':{'type':'input_json_delta','partial_json':'{"id":"fixture-note"}'}}),
                ('content_block_stop', {'index':0}),
                ('message_delta', {'delta':{'stop_reason':'tool_use','stop_sequence':None},'usage':{'output_tokens':5}})
            ]
        else:
            assert 'FIXTURE_NOTE_EVIDENCE' in json.dumps(body)
        data = ''.join('event: '+name+'\ndata: '+json.dumps({'type': name, **payload})+'\n\n' for name, payload in events).encode()
        self.send_response(200)
        self.send_header('Content-Type', 'text/event-stream')
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        self.send_response(405)
        self.end_headers()

    def mcp(self, body):
        method = body['method']
        params = body.get('params', {})
        if method.startswith('notifications/'):
            self.send_response(202)
            self.end_headers()
            return
        if method == 'initialize':
            result = {'protocolVersion':params['protocolVersion'],'capabilities':{'tools':{}},'serverInfo':{'name':'synthetic-tormie','version':'1'}}
        elif method == 'tools/list':
            result = {'tools':[{'name':'read_note','description':'Read one synthetic note by ID','inputSchema':{'type':'object','required':['id'],'properties':{'id':{'type':'string'}},'additionalProperties':False},'annotations':{'readOnlyHint':True}}]}
        elif method == 'tools/call':
            tool_calls.append(params)
            assert params == {'name':'read_note','arguments':{'id':'fixture-note'}}, params
            result = {'content':[{'type':'text','text':'FIXTURE_NOTE_EVIDENCE'}]}
        else:
            response = {'jsonrpc':'2.0','id':body['id'],'error':{'code':-32601,'message':'Method not found'}}
            self.send_json(response)
            return
        self.send_json({'jsonrpc':'2.0','id':body['id'],'result':result})

    def send_json(self, response):
        data = json.dumps(response).encode()
        self.send_response(200)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length',str(len(data)))
        self.end_headers()
        self.wfile.write(data)

server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), Provider)
threading.Thread(target=server.serve_forever, daemon=True).start()
port = server.server_port
patch = root / 'dsh-probe-patch.json'
disabled = [
    'session-log-deepseek', 'plugin-package-inventory-deepseek', 'deepseek-llm-api-extensions',
    'tool-fs', 'tool-working-directory', 'persistent-bash', 'persistent-pwsh', 'compaction-basic',
    'image-offload', 'mcp-resources'
]
patch.write_text(json.dumps([*({'id': row, 'disabled': True} for row in disabled), {
    'id': 'llm-deepseek', 'config': {'baseURL': f'http://127.0.0.1:{port}', 'apiKeyEnv': 'DEEPSEEK_API_KEY'}
}, {'insert':[{'id':'mcp-tormie','name':'@deepseek-ai/dsh-mcp-client','config':{
    'serverName':'tormie','transport':'streamable-http','url':f'http://127.0.0.1:{port}/mcp',
    'failOnStartupError':True,'reconnect':{'enabled':False}
}}]}]))
path = lambda p: json.dumps(str(p))
sandbox = f"""
(version 1)
(allow default)
(deny network*)
(allow network-outbound (remote ip "localhost:{port}"))
(deny file-read-data (subpath {path(host_home)}) (subpath "/Volumes"))
(allow file-read-data (subpath {path(node.parent.parent)}) (subpath {path(runtime)}) (subpath {path(root)}))
(deny file-write*)
(allow file-write* (subpath {path(root)}) (literal "/dev/null"))
"""
frames = queue.Queue()
with (root / 'dsh-probe.stderr').open('w') as err:
    child = subprocess.Popen([
        '/usr/bin/sandbox-exec', '-p', sandbox, str(node), str(dsh),
        '--profile', 'sdk-minimal', '--patch', str(patch)
    ], env={'PATH': '/usr/bin:/bin', 'HOME': str(home), 'DSH_HOME': str(home),
            'DEEPSEEK_API_KEY':'synthetic-only', 'TMPDIR':str(root/'tmp')},
        cwd=home, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=err, text=True)

    def reader():
        for line in child.stdout:
            try:
                frames.put(json.loads(line))
            except ValueError:
                frames.put({'invalid': True})
        frames.put(None)

    threading.Thread(target=reader,daemon=True).start()
    sequence = 0
    notices = []
    def rpc(method, params=None):
        global sequence
        sequence += 1
        request = {'jsonrpc':'2.0','id':sequence,'method':method}
        if params is not None:
            request['params'] = params
        child.stdin.write(json.dumps(request)+'\n')
        child.stdin.flush()
        deadline = time.monotonic() + 8
        while True:
            frame = frames.get(timeout=max(0, deadline - time.monotonic()))
            if frame is None:
                raise RuntimeError(f'DSH socket closed: exit={child.wait(timeout=2)}; diagnostic={root / "dsh-probe.stderr"}')
            if frame.get('id') == sequence:
                if 'error' in frame:
                    raise RuntimeError(frame['error'])
                return frame.get('result')
            notices.append(frame)

    try:
        started = rpc('initialize',{'cwd':str(home),'provider':'deepseek-official','model':'deepseek-v4-flash','maxTokens':64})
        assert started['serverInfo']['name'] == 'deepseek-harness-sdk-runtime'
        rpc('session/prompt',{'sessionId':session_id,'contentBlocks':[{'type':'text','text':'Reply with the synthetic fixture.'}]})
        rpc('session/wait',{'sessionId':session_id})
        rpc('shutdown')
        assert child.wait(timeout=8) == 0
        assert len(requests) == 2, [path for path, _ in requests]
        assert len(requests[0][1].get('tools') or []) == 1
        assert len(tool_calls) == 1
        assert all('dsh_session_log' not in body for _,body in requests)
        assert 'SYNTHETIC_DSH_RESPONSE' in json.dumps(notices)
        print(json.dumps({'dsh_version':package['version'],'provider_http_requests':len(requests),'tools':len(requests[0][1].get('tools') or []),'tool_calls':len(tool_calls),'session_log_uploaded':False,'final_result_delivered':True}))
    finally:
        if child.poll() is None:
            child.kill()
            child.wait(timeout=8)
        server.shutdown()
