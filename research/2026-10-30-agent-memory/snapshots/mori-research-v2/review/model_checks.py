# Archived research evidence; writes adjacent result files. Inspect and run only in a disposable copy.
"""Synthetic design probes. Does not import or execute DayPage, access a DB, or validate production."""
from pathlib import Path
import json, unicodedata
from jsonschema import Draft202012Validator, FormatChecker
p=Path(__file__).parent
old=p.parents[1]/"architecture-v1"
schema=json.loads((old/'schema.json').read_text()); fixtures=json.loads((old/'examples.json').read_text())
def accepts(name,value):
 return not list(Draft202012Validator({'$defs':schema['$defs'],'$ref':'#/$defs/'+name},format_checker=FormatChecker()).iter_errors(value))
u=lambda n:f'00000000-0000-4000-8000-{n:012d}'
h='a'*64;t={'realm_id':u(1),'owner_id':u(2)}
source={'id':u(10),'tenant':t,'kind':'transcript','content':'test','content_hash':h,'author_role':'asr','status':'current'}
claim=fixtures['objects'][2]['value']
intent={'id':u(20),'tenant':t,'tool_version':'send@1','arguments':{'body':'synthetic private content'},'args_hash':h,'effect':'external_write','disclosure':'private_data_leaves_service','source_revision_ids':[],'state':'approved','provider_idempotency_key':'synthetic-intent-20'}
span={'source_revision_id':u(10),'source_hash':h,'coordinate':'utf8_bytes_nfc','start':3,'end':2,'quote_hash':h}
artifact={'id':u(30),'tenant':t,'logical_key':'summary','revision':'1','kind':'conversation_summary','status':'published','body':'synthetic','dependency_ids':[u(999)],'source_spans':[],'input_closure_hash':h,'compiler_version':'1','skill_checksum':h,'run_id':u(31),'policy_epoch':'1','deletion_epoch':'1'}
probes=[
 ('orphan transcript without asset/record parent','SourceRevision',source,True),
 ('approved external intent without grant/connection','ToolIntent',intent,True),
 ('inverted source span','SourceSpan',span,True),
 ('inverted claim validity interval','Claim',{**claim,'valid_from':'2026-10-31T00:00:00Z','valid_to':'2026-10-30T00:00:00Z'},True),
 ('published artifact without source leaves and dangling dependency UUID','Artifact',artifact,True),
 ('out-of-range confidence control','Claim',{**claim,'confidence':1.1},False)
]
results=[]
for label,name,obj,expected in probes:
 got=accepts(name,obj);assert got==expected
 results.append({'probe':label,'schema':name,'old_schema_accepts':got,'interpretation':'shape gap; owning service may still reject, not a production exploit proof' if got else 'negative control rejects as expected'})
# Allocating a sequence in one transaction does not make that transaction visible.
allocated=[('slow_A',1),('fast_B',2)]; committed={'fast_B'}
visible=[seq for tx,seq in allocated if tx in committed]; cursor=max(visible)
committed.add('slow_A'); later=[seq for tx,seq in allocated if tx in committed and seq>cursor]
assert cursor==2 and later==[]
results.append({'probe':'sequence commit inversion','schedule':['A allocates 1, pauses','B allocates 2, commits','pull sees 2 and advances','A commits 1','next pull >2 misses A'],'result':'counterexample reproduced in abstract model; no PostgreSQL executed'})
# A high watermark alone cannot reconstruct old versions from mutable heads.
heads={'a':20,'b':40};hwm=50
page1=[k for k,v in heads.items() if 0<v<=hwm][:1];heads['b']=60
page2=[k for k,v in heads.items() if 20<v<=hwm]
assert page1==['a'] and page2==[]
results.append({'probe':'mutable-head snapshot drift','result':'b is absent from the claimed snapshot; append-only versions/materialized snapshot required'})
raw='e\u0301'; norm=unicodedata.normalize('NFC',raw)
assert len(raw.encode())==3 and len(norm.encode())==2
results.append({'probe':'NFC byte offset mismatch','raw_utf8_bytes':len(raw.encode()),'nfc_utf8_bytes':len(norm.encode()),'result':'same visible glyph, different byte bounds; exact source representation must be explicit'})
# A lease protects DB commits only if all actors use its fencing token. It cannot undo a network send.
state={'approval':'approved','epoch':1};checked=state['epoch'];state.update(approval='revoked',epoch=2)
naive_send=True;strict_send=(checked==state['epoch'] and state['approval']=='approved')
assert naive_send and not strict_send
results.append({'probe':'check-then-revoke TOCTOU','result':'pre-send check alone leaves race; shared execution-start transaction/gateway needed'})
p.joinpath('model-check-results.json').write_text(json.dumps({'scope':'synthetic offline contract and counterexample checks only','probes':results,'count':len(results),'runtime_or_production_validated':False},ensure_ascii=False,indent=2))
print(json.dumps({'count':len(results),'status':'all design probes matched expected outcomes','runtime_or_production_validated':False},ensure_ascii=False))
