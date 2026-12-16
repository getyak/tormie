import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {LocalStore} from '../local-store.mjs';
import {readLocalConversationTool} from '../local-conversation-reader.mjs';

test('opening a format-1 account example preserves its record, profile, session, CID and frozen receipt',t=>{
 const dir=mkdtempSync(join(tmpdir(),'legacy-discussions-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const owner={id:randomUUID(),origin:'http://localhost:4321',email:'example@example.invalid'};
 const record={id:randomUUID(),version:2,createdAt:'2026-01-02',text:'Synthetic revision',versions:[{version:1,text:'Synthetic original'}],synthetic:true,cloud:true,syncState:'synced'};
 const pi={id:randomUUID(),kind:'pi',revision:1,name:'Synthetic Pi',exampleRecordId:record.id};
 const accountAgent={id:'tormie',kind:'tormie',revision:1,name:'Tormie',exampleRecordId:record.id};
 const sessionFile=join(dir,'synthetic-session.jsonl');writeFileSync(sessionFile,'{"synthetic":true}\n');
 const local={id:randomUUID(),recordId:record.id,recordVersion:1,originalText:'Synthetic original',agentId:pi.id,agentRevision:1,profile:{...pi},sessionFile,messages:[{role:'user',text:'Synthetic local question'}]};
 const remote={...local,id:randomUUID(),agentId:'tormie',profile:{...accountAgent},remoteConversationId:randomUUID(),messages:[{role:'user',text:'Earlier account question'}]};delete remote.sessionFile;
 const request={id:randomUUID(),agent_id:'tormie',conversation_id:remote.remoteConversationId,text:remote.messages[0].text,sources:[{record_id:record.id,version:1,quote:record.versions[0].text}],request_ai:true};
 const run={id:randomUUID(),recordId:record.id,agentId:'tormie',threadId:remote.id,remoteRequest:request,status:'running',text:'Older partial reply'};
 const receipts={['mac-tormie-message-'+run.id]:request.id};
 writeFileSync(join(dir,'workspace.json'),JSON.stringify({format:1,owner,records:[record],threads:[local,remote],agents:[pi,accountAgent],runs:[run],receipts}));
 const store=new LocalStore(dir,{owner});
 assert.deepEqual(store.data.owner,owner);assert.deepEqual(store.data.records,[record]);assert.deepEqual(store.data.threads,[local,remote]);
 assert.deepEqual(store.data.agents.map(agent=>agent.exampleRecordId),[record.id,record.id]);
 assert.deepEqual(store.data.receipts,receipts);
 assert.deepEqual(store.data.runs,[{...run,status:'interrupted',error:'The app closed before this run was confirmed. Review the result before asking again.'}]);
 const before=readFileSync(store.path);readLocalConversationTool(store,'tormie_conversations_list',{});
 assert.deepEqual(readFileSync(store.path),before);assert.equal(readFileSync(sessionFile,'utf8'),'{"synthetic":true}\n');
});

test('retiring a bundled method preserves user edits, receipts and frozen history', t => {
  const dir=mkdtempSync(join(tmpdir(),'local-method-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const store=new LocalStore(dir);
  const method={id:'quiet-planning',kind:'instruction',versions:[{
    version:1,name:'Quiet planning',instructions:'Help turn an intention into a useful next step. Keep plans easy to begin, preserve the person’s stated constraints, and leave room to change their mind. Use files only when they help. Mention a result file only after it was actually created. Do not change the original record.'
  }]};
  const binding={id:method.id,version:1,enabled:true};
  const agent={id:'fixture',revision:1,capabilities:{skills:[binding],connections:[]}};
  store.data.capabilityLibrary.skills.push(method);
  store.data.agents.push(agent);
  store.data.threads.push({id:'previous',profile:structuredClone(agent),messages:[]});
  store.data.receipts.test='historical';
  store.save();
  const reopened=new LocalStore(dir);
  assert.deepEqual(reopened.data.capabilityLibrary.skills,[]);
  assert.deepEqual(reopened.data.agents[0].capabilities.skills,[]);
  assert.deepEqual(reopened.data.threads[0].profile,agent);
  assert.equal(reopened.data.receipts.test,'historical');
  assert.equal(new LocalStore(dir).data.agents[0].revision,2);
  method.versions.push({version:2,name:'My method',instructions:'Synthetic custom instruction'});
  reopened.data.capabilityLibrary.skills.push(method);
  reopened.data.agents[0].capabilities.skills.push(binding);
  reopened.save();
  const edited=new LocalStore(dir);
  assert.deepEqual(edited.data.capabilityLibrary.skills,[method]);
  assert.deepEqual(edited.data.agents[0].capabilities.skills,[binding]);
});

test('archive recovery never creates a desk or opens an account as local', t => {
  const dir=mkdtempSync(join(tmpdir(),'local-archive-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  assert.throws(()=>new LocalStore(dir,{archive:true}));
  const file=join(dir,'workspace.json');
  const bytes=JSON.stringify({owner:{id:randomUUID()},records:[],threads:[],agents:[],runs:[]});
  writeFileSync(file,bytes);
  assert.throws(()=>new LocalStore(dir,{archive:true}),/verified account/);
  assert.equal(readFileSync(file,'utf8'),bytes);
});
