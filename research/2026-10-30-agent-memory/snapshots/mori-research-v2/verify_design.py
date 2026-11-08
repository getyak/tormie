# Archived research evidence; writes adjacent result files. Inspect and run only in a disposable copy.
"""Offline design probes: JSON shapes and small abstract models, not product tests."""
from pathlib import Path
import json,copy,hashlib,itertools,unicodedata
from jsonschema import Draft202012Validator,FormatChecker
P=Path(__file__).parent
S=json.loads((P/'schema-v2.json').read_text());Draft202012Validator.check_schema(S)
results=[]
def check(name,cond,kind='shape'):
 if not cond:raise AssertionError(name)
 results.append({'name':name,'status':'passed','kind':kind})
def valid(kind,v):return not list(Draft202012Validator({'$defs':S['$defs'],'$ref':'#/$defs/'+kind},format_checker=FormatChecker()).iter_errors(v))
u=lambda n:f'00000000-0000-4000-8000-{n:012d}'; H=lambda s:hashlib.sha256(s.encode()).hexdigest()
tenant={'realm_id':u(1),'owner_id':u(2)};time='2026-10-30T08:00:00+08:00'
source={'id':u(3),'tenant':tenant,'parent':{'kind':'record_revision','id':u(4)},'source_kind':'raw_text','content':'e\u0301与🙂','content_hash':H('e\u0301与🙂'),'encoding':'utf8_original','author_kind':'user','status':'current','created_at':time}
check('Draft 2020-12 schema structurally valid',True)
check('non-NFC raw source accepted without normalization',valid('SourceRevision',source))
bad=copy.deepcopy(source);bad.pop('parent');check('orphan source rejected',not valid('SourceRevision',bad))
bad=copy.deepcopy(source);bad['source_kind']='transcript';check('transcript cannot point to record physical parent',not valid('SourceRevision',bad))
asr=copy.deepcopy(source);asr.update(source_kind='transcript',parent={'kind':'asset','id':u(5)},author_kind='asr');check('machine transcript without processor version rejected',not valid('SourceRevision',asr));asr['processor_version']='asr-fixture-1';check('versioned ASR accepted',valid('SourceRevision',asr))
human=copy.deepcopy(asr);human.update(author_kind='user',supersedes_source_revision_id=u(3),correction_id=u(6));human.pop('processor_version');check('human corrected transcript keeps asset parent and author identity',valid('SourceRevision',human))
norm=copy.deepcopy(source);norm.update(source_kind='normalized_text',author_kind='normalizer',parent={'kind':'source_revision','id':u(3)},processor_version='nfc-uax15');check('normalized source with raw encoding rejected',not valid('SourceRevision',norm));norm['encoding']='utf8_nfc';check('normalized source has explicit parent and encoding',valid('SourceRevision',norm))
span={'source_revision_id':u(3),'source_hash':source['content_hash'],'coordinate':'raw_utf8','start':0,'end':3,'quote_hash':H('e\u0301')};check('raw UTF8 span shape accepted',valid('SourceSpan',span))
data=source['content'].encode();chunk=data[span['start']:span['end']];check('raw span resolves original NFD bytes',hashlib.sha256(chunk).hexdigest()==span['quote_hash'],'business_fixture')
check('NFC conversion changes byte identity',H(source['content'])!=H(unicodedata.normalize('NFC',source['content'])),'business_fixture')
bad=copy.deepcopy(span);bad.update(coordinate='time_ms');check('mixed text/time coordinates rejected',not valid('SourceSpan',bad))
check('UTF8 split codepoint detected by decode',data[1:2].decode('utf8',errors='ignore')=='','business_fixture')
confirm={'claim_id':u(7),'claim_version':'2','claim_revision_id':u(8),'source_set_hash':H('scope'),'content_hash':H('claim'),'expected_policy_epoch':'1'};check('exact claim confirmation accepted',valid('ClaimConfirmation',confirm));bad=copy.deepcopy(confirm);bad.pop('content_hash');check('confirmation without content binding rejected',not valid('ClaimConfirmation',bad))
tool={'id':u(9),'tenant':tenant,'tool_version':'email.send@1','arguments':{'to':'synthetic@example.invalid'},'args_hash':H('args'),'effect':'external_write','disclosure':'private_data_leaves_service','source_revision_ids':[u(3)],'state':'approved','provider_idempotency_key':'intent-fixture'}
check('approved external action without grant rejected',not valid('ToolIntent',tool));tool['grant_id']=u(10);check('approved external action with grant shape accepted',valid('ToolIntent',tool));tool['state']='dispatching';check('dispatch without fence/start rejected',not valid('ToolIntent',tool));tool.update(lease_fence='2',dispatch_started_at=time);check('fenced dispatch shape accepted',valid('ToolIntent',tool));tool['state']='succeeded';check('success without verification state rejected',not valid('ToolIntent',tool))
# Known unsafe design witness, contrasted with serialized per-tenant commit order.
committed=[42]; cursor=max(committed); committed.append(41); next_page=[v for v in committed if v>cursor]
check('sequence allocation inversion witness: late committed 41 absent after cursor 42',41 not in next_page,'abstract_counterexample')
serialized_log=[41,42]; page1=serialized_log[:1]; cursor=page1[-1]; page2=[v for v in serialized_log if v>cursor]
check('serialized committed log returns both writes across page boundary',page1+page2==serialized_log,'abstract_model')
# All allowed load/publish/correct orders. Atomic publish + eligibility never serves old after correction.
orders=[v for v in itertools.permutations(['load','publish','correct']) if v.index('load')<v.index('publish')]
for order in orders:
 current=1;loaded=None;published=None
 for op in order:
  if op=='load':loaded=current
  elif op=='correct':current+=1
  elif loaded==current:published=loaded
 eligible=(published==current)
 assert not(eligible and published==1 and current==2)
check('all three load/publish/correct interleavings obey publication eligibility',True,'abstract_model')
# A lookup followed by install can race invalidation; install uses generation and read rechecks it.
unsafe_witnesses=[]
for order in orders:
 generation=1;captured=None;cache=None;unsafe_cache=None
 for op in order:
  if op=='load':captured=generation
  elif op=='correct':generation+=1
  else:
   unsafe_cache=captured
   if captured==generation:cache=captured
 served=cache if cache==generation else None
 assert served is None or served==generation
 if unsafe_cache is not None and unsafe_cache!=generation:unsafe_witnesses.append(order)
assert unsafe_witnesses
check('cache stale fill/read rejected by current generation in all three orders',True,'abstract_model')
allowed={u(3)};derived_leaves={u(3),u(20)};check('mixed private source closure is outside single-source grant',not derived_leaves.issubset(allowed),'business_fixture')
for actual,expected in [('old','replay'),('new','ack'),('foreign','conflict')]:
 decision='replay' if actual=='old' else 'ack' if actual=='new' else 'conflict';assert decision==expected
check('journal recovery retains foreign after-image as conflict',True,'abstract_model')
contracts=json.loads((P/'contracts-v2.json').read_text());check('16 API draft endpoints present',len(contracts['endpoints'])==16)
result={'status':'passed','scope':'offline schema and abstract model probes only','checks':results,'counts':{'checks':len(results),'interleavings_per_model':len(orders)},'not_tested':['Postgres execution/locking/RLS','real Swift/TS coordinate conversion','browser/device crash recovery','actual cache authorization and egress broker','media pipeline','third-party product behavior','SQL draft execution']}
(P/'model-checks.json').write_text(json.dumps(result,ensure_ascii=False,indent=2));print(json.dumps(result,ensure_ascii=False,indent=2))
