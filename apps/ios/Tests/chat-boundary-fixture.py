from http.server import BaseHTTPRequestHandler
from fixture_server import LoopbackHTTPServer
from pathlib import Path
import json, time, uuid, sys
root=Path(sys.argv[1])
class H(BaseHTTPRequestHandler):
 def log_message(self,*args): pass
 def do_POST(self):
  raw=self.rfile.read(int(self.headers.get('Content-Length','0')))
  if self.path=='/api/v1/assets':
   body={'asset':{'id':str(uuid.uuid4()),'filename':'synthetic.txt','mime_type':'text/plain','user_id':'12345678-1234-4234-8234-123456789012'}}
  elif self.path=='/api/v1/records':
   inp=json.loads(raw);body={'record':dict(inp,version=1,created_at='2026-10-31T00:00:00Z')}
  elif self.path=='/api/v1/messages':
   inp=json.loads(raw)
   with (root/'sent.jsonl').open('a') as f: f.write(json.dumps({'authorization':self.headers.get('Authorization'),'text':inp['text']})+'\n')
   if inp['text']=='Account A message':
    (root/'first-message-ready').write_text('ready')
    while not (root/'release-http').exists(): time.sleep(.01)
   body={'message':dict(inp,role='user',created_at='2026-10-31T00:00:00Z')}
  elif self.path=='/api/v1/auth/logout': body={'ok':True}
  else: body={}
  encoded=json.dumps(body).encode(); self.send_response(200);self.send_header('Content-Type','application/json');self.send_header('Content-Length',str(len(encoded)));self.end_headers();self.wfile.write(encoded)
print('Chat account-boundary HTTP fixture: imports ready; binding loopback.',file=sys.stderr,flush=True)
s=LoopbackHTTPServer(('127.0.0.1',0),H)
(root/'port').write_text(str(s.server_port))
print('Chat account-boundary HTTP fixture: ready.',file=sys.stderr,flush=True)
s.serve_forever()
