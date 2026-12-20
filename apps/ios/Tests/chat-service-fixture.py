import faulthandler,sys
faulthandler.enable()
faulthandler.dump_traceback_later(10)
print('Chat send HTTP fixture: importing modules.',file=sys.stderr,flush=True)
import hashlib,json,uuid,time,threading
citing=threading.Event();chat_release=threading.Event()
held=threading.Event();release=threading.Event();early_reference=threading.Event()
from http.server import BaseHTTPRequestHandler
from fixture_server import LoopbackHTTPServer
print('Chat send HTTP fixture: imports ready.',file=sys.stderr,flush=True)
USER='12345678-1234-4234-8234-123456789012'
EDIT_RECORD='55555555-5555-4555-8555-555555555555'
edit_record={'id':EDIT_RECORD,'kind':'text','version':3,'text':'Synthetic current wording\n',
                  'captured_at':'2026-10-31T01:00:00Z','assets':[],'meta':{}}
assets={};asset_bytes={};records={};messages={};receipts={};counts={'uploads':0,'records':0,'messages':0,'record_attempts':0,'message_attempts':0,'message_only_attempts':0,'message_only_messages':0,'feedback':0,'transcriptions':0}
class Handler(BaseHTTPRequestHandler):
 def log_message(self,*args):pass
 def reply(self,status,value):
  b=json.dumps(value).encode();self.send_response(status);self.send_header('Content-Type','application/json');self.send_header('Content-Length',str(len(b)));self.end_headers();self.wfile.write(b)
 def do_GET(self):
  if self.path=='/qa-citing':return self.reply(200,citing.is_set())
  if self.path=='/qa-release-chat':chat_release.set();return self.reply(200,True)
  if self.path=='/qa-held':return self.reply(200,held.is_set())
  if self.path=='/qa-release':release.set();return self.reply(200,early_reference.is_set())
  if self.path==f'/api/v1/records/{EDIT_RECORD}':return self.reply(200,{'record':edit_record})
  if self.path.endswith('/qa-counts'):return self.reply(200,counts)
  if '/assets/' in self.path:
   value=asset_bytes[self.path.rsplit('/',1)[-1]];self.send_response(200);self.send_header('Content-Length',str(len(value)));self.end_headers();self.wfile.write(value);return
  return self.reply(200,{'changes':[],'cursor':'0','has_more':False})
 def do_POST(self):
  raw=self.rfile.read(int(self.headers.get('Content-Length','0')));route=self.path;key=self.headers.get('Idempotency-Key','')
  if route.endswith('/assets'):
   counts['uploads']+=1;sha=hashlib.sha256(raw).hexdigest()
   if sha!=self.headers.get('X-Content-SHA256'):return self.reply(422,{'error':{'message':'Synthetic checksum mismatch'}})
   existing=next((a for a in assets.values() if a['sha256']==sha),None)
   a=existing or {'id':str(uuid.uuid4()),'user_id':USER,'sha256':sha,'filename':self.headers.get('X-Filename','file'),'mime_type':self.headers['Content-Type'],'size_bytes':len(raw)}
   a['url']='/api/v1/assets/'+a['id'];assets[a['id']]=a;asset_bytes[a['id']]=raw;return self.reply(200,{'asset':a})
  if route.endswith('/feedback'):counts['feedback']+=1;return self.reply(422,{'error':{'message':'Attachment feedback must not run'}})
  value=json.loads(raw)
  if route.endswith('/records') and value.get('text')=='Synthetic held note' and not held.is_set():
   held.set();release.wait(15);return self.reply(503,{'error':{'message':'Synthetic note unavailable'}})
  if value.get('text')=='Synthetic dependent chat' and not release.is_set():
   early_reference.set();return self.reply(422,{'error':{'message':'Premature citation'}})
  if value.get('text')=='Synthetic dependent chat':
   citing.set();chat_release.wait(15)
  if route.endswith('/voice/transcribe'):
   counts['transcriptions']+=1;time.sleep(0.4);a=assets[value['asset_id']]
   if 'fail' in a['filename']:return self.reply(502,{'error':{'message':'Explicit synthetic provider failure'}})
   return self.reply(200,{'asset':a,'transcript':{'text':'今天下雨，记得带伞。','provider':'doubao','derived':True}})
  if route.endswith('/messages') and value.get('note_edit_target',{}).get('record_id')==EDIT_RECORD:
   if value['note_edit_target']['version']!=edit_record['version']:
    return self.reply(409,{'error':{'code':'note_edit_target_changed','message':'Review the newest version before requesting a suggested update.'}})
   if value['sources'][0]['quote']!=edit_record['text'] or value.get('note_create_review') is not None:
    return self.reply(400,{'error':{'code':'invalid_note_edit','message':'An exact reviewed source is required.'}})
   message=dict(value,role='user',created_at='2026-10-31T01:00:00Z',status='complete')
   return self.reply(200,{'message':message,'run':{'status':'not_requested'}})
  prior=receipts.get((route,key))
  if route.endswith('/records'):counts['record_attempts']+=1
  elif route.endswith('/messages'):counts['message_attempts']+=1
  elif route.endswith('/messages/message-only'):
   counts['message_only_attempts']+=1
   if counts['message_only_attempts'] in (1,3):return self.reply(404,{'error':{'message':'This route is temporarily unavailable'}})
   if self.headers.get('X-Tormie-Chat-Tools') is not None or set(value)!={'id','text','conversation_id','agent_id','accept_while_replying'}:
    return self.reply(422,{'error':{'message':'Unexpected context for a synthetic one-message send'}})
  if prior:
   if prior[0]!=raw:return self.reply(409,{'error':{'message':'Frozen request changed'}})
   if route.endswith('/messages/message-only') and counts['message_only_attempts']==4:
    return self.reply(200,dict(prior[1],run={k:v for k,v in prior[1]['run'].items() if k!='context_mode'}))
   return self.reply(200,prior[1])
  if route.endswith('/records'):
   counts['records']+=1;r=dict(value,version=1,user_id=USER,assets=[assets[a['id']] for a in value.get('assets',[])]);records[r['id']]=r;result={'record':r}
  elif route.endswith('/messages'):
   counts['messages']+=1;refs=[]
   for source in value['sources']:
    r=records[source['record_id']];ref=dict(source,assets=r['assets'],kind=r['kind'],coordinate='derived_transcript' if r.get('meta',{}).get('transcript') else 'original_text')
    if r.get('meta',{}).get('viewing_copy'):ref['viewing_asset']=assets[r['meta']['viewing_copy']['asset_id']]
    refs.append(ref)
   m=dict(value,role='user',created_at='2026-10-31T01:00:00Z',sources=refs,status='complete');messages[m['id']]=m;result={'message':m,'run':{'status':'not_requested'}}
  elif route.endswith('/messages/message-only'):
   counts['message_only_messages']+=1
   m=dict(value,role='user',created_at='2026-10-31T01:00:00Z',sources=[],status='complete');messages[m['id']]=m
   run=dict(id=str(uuid.uuid4()),status='complete',kind='conversation',context_mode='message_only',trigger_message_id=m['id'],conversation_id=m['conversation_id'])
   result={'message':m,'run':run}
  else:return self.reply(404,{'error':{'message':'Unknown synthetic route'}})
  receipts[(route,key)]=(raw,result)
  if value.get('text') in ('Synthetic independent chat','Synthetic dependent chat','Synthetic held note','Synthetic later note'):
   return self.reply(200,result)
  # Simulate a lost acknowledgement after committing each durable step once.
  return self.reply(503,{'error':{'message':'Synthetic acknowledgement lost'}})
server=LoopbackHTTPServer(('127.0.0.1',0),Handler)
print('Chat send HTTP fixture: bound.',file=sys.stderr,flush=True)
with open(sys.argv[1],'w') as port_file:
 port_file.write(str(server.server_port))
faulthandler.cancel_dump_traceback_later()
print('Chat send HTTP fixture: ready.',file=sys.stderr,flush=True)
server.serve_forever()
