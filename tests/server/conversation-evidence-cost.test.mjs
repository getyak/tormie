import {withHistoryReads} from '../../server/history-reads.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {Store} from '../../server/store.mjs';
import {RunService} from '../../server/runs.mjs';
import {messageReference} from '../../server/conversation-evidence.mjs';

// A resumed conversation can carry the whole transitive list on every reply.
// Assert work counts, not wall time, so slow CI hosts give the same result.
test('a dense history is checked once per message and original per validation, never across reads', t=>{
  const dir=mkdtempSync(join(tmpdir(),'tormie-evidence-cost-'));
  const store=new Store(dir);
  t.after(()=>{store.close();rmSync(dir,{recursive:true,force:true});});
  const user=store.createUser('graph@example.invalid','synthetic-password').id;
  const service=new RunService({store,config:{ai:{}}});
  const conversation_id=service.agents.sharedConversation(user).id;
  const evidence=service.conversationTools.evidence;
  const original=store.createRecord(user,{text:'Synthetic original'},randomUUID());
  const [source]=store.validateSources(user,[{record_id:original.id,version:1,quote:''}]);
  const refs=[];
  const now=new Date().toISOString();
  const insert=store.db.prepare("INSERT INTO runs(id,user_id,conversation_id,kind,input,status,message_id,created_at,updated_at) VALUES(?,?,?,'conversation',?,'complete',?,?,?)");
  for(let n=0;n<32;n++){
    const message=store.insertMessage(user,{text:'Synthetic turn '+n,conversation_id},'assistant');
    insert.run(randomUUID(),user,conversation_id,JSON.stringify({context_sources:[source],memory_manifest:[],
      capability_provenance_version:1,capability_evidence:{sources:refs}}),message.id,now,now);
    refs.push(messageReference(message));
  }
  const inspect=t.mock.method(evidence,'inspectOwned');
  const validate=t.mock.method(store,'validateSources');
  const messages=t.mock.method(evidence,'message');
  const parsed=new Map();
  const check=(items=refs,context={})=>evidence.validateCapabilitySources(user,items,undefined,context,undefined,parsed);
  assert.equal(check(),true);
  assert.equal(inspect.mock.callCount(),32);
  assert.equal(validate.mock.callCount(),1);
  assert.equal(messages.mock.callCount(),32);
  const decoded=parsed.get(refs[0].message_id).decoded;
  assert.equal(check(),true);
  assert.equal(parsed.get(refs[0].message_id).decoded,decoded);
  assert.equal(inspect.mock.callCount(),64);
  assert.equal(validate.mock.callCount(),2);
  assert.throws(()=>check([...refs,{...refs[0],message_hash:'changed'}]),{code:'conversation_evidence_changed'});
  assert.throws(()=>check(refs,{excluded_sources:[source]}),{code:'conversation_evidence_changed'});
  const first={id:refs[0].message_id,role:'assistant'};
  const read=()=>evidence.historyInput(user,first);
  const firstPage=withHistoryReads(store,user,()=>{
    const original=read();
    assert.equal(read(),original);
    assert.throws(()=>evidence.historyInput(randomUUID(),first),{code:'not_found'});
    store.db.prepare("UPDATE runs SET input=json_set(input,'$.synthetic',1) WHERE user_id=? AND message_id=?").run(user,first.id);
    const changed=read();
    assert.notEqual(changed,original);
    assert.equal(changed.run.synthetic,1);
    return changed;
  });
  assert.notEqual(withHistoryReads(store,user,read),firstPage);
  const active=randomUUID();
  store.db.prepare("INSERT INTO runs(id,user_id,conversation_id,kind,input,status,partial_text,created_at,updated_at) VALUES(?,?,?,'conversation',?,'running','draft',?,?)")
    .run(active,user,conversation_id,JSON.stringify({sources:[],capability_evidence:{sources:refs}}),now,now);
  assert.equal(service.get(user,active).partial_text,'draft');
  store.db.prepare("UPDATE records SET deleted_at=? WHERE user_id=? AND id=?").run(now,user,original.id);
  assert.throws(()=>check(),{code:'conversation_evidence_changed'});
  const withheld=service.get(user,active);
  assert.equal(withheld.evidence_withheld,true);
  assert.equal(withheld.partial_text,'');
  assert.throws(()=>check(),{code:'conversation_evidence_changed'});
  store.db.prepare("UPDATE records SET deleted_at=NULL WHERE user_id=? AND id=?").run(user,original.id);
  store.db.prepare("UPDATE runs SET input=json_set(input,'$.capability_evidence.sources',json(?)) WHERE message_id=?")
    .run(JSON.stringify([refs.at(-1)]),refs[0].message_id);
  assert.throws(()=>check(),{code:'conversation_evidence_changed'});
});
