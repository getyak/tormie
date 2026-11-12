import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'node:http';
import {createApplication} from '../../server/http.mjs';
import {configuration} from '../../server/config.mjs';

async function fixture(t) {
  const directory=mkdtempSync(join(tmpdir(),'tormie-record-replies-'));
  const app=createApplication({config:configuration({TORMIE_DATA_DIR:directory,TORMIE_AI_PROVIDER:'none'})});
  const server=createServer(app.handle);
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await app.close();rmSync(directory,{recursive:true,force:true});});
  const user=app.store.createUser('synthetic-replies@example.invalid','synthetic-pass');
  const token=app.store.issueSession(user.id).token;
  const record=app.store.createRecord(user.id,{text:'Synthetic original, version one.'},'record');
  const source={record_id:record.id,version:1};
  const conversation=app.store.primaryConversation(user.id);
  const read=async(path,credential=token)=>{
    const response=await fetch(`http://127.0.0.1:${server.address().port}/api/v1${path}`,{headers:{Authorization:'Bearer '+credential}});
    return {status:response.status,body:await response.json()};
  };
  const reply=(text,sources=[source],conversation_id=conversation.id)=>app.store.insertMessage(user.id,{text,sources,conversation_id},'assistant');
  return {app,user,token,record,source,conversation,read,reply};
}

test('record pages summarize saved explicit replies outside recent chat history without counting duplicates, partials or other Agents',async t=>{
  const {app,user,record,source,read,reply}=await fixture(t);
  const first=reply('First saved reply.',[source,source]);
  const second=reply('Second saved reply.');
  const partial=reply('An unfinished reply.');
  app.store.db.prepare("UPDATE messages SET status='partial' WHERE id=?").run(partial.id);
  app.store.insertMessage(user.id,{text:'A human reference is not an Agent reply.',sources:[source]});
  const other=app.agents.create(user.id,{name:'Synthetic other Agent'},'other-agent');
  reply('Other Agent reply.',[source],app.agents.conversation(user.id,other.id).id);
  for(let i=0;i<65;i++)app.store.insertMessage(user.id,{text:'Synthetic later conversation '+i});
  const normal=await read('/records');
  assert.equal(normal.body.reply_summaries,undefined);
  const result=await read('/records?include_replies=true');
  assert.equal(result.status,200);
  assert.equal(result.body.reply_summaries.length,1);
  assert.equal(result.body.reply_summaries[0].record_id,record.id);
  assert.equal(result.body.reply_summaries[0].count,2);
  const expectedLatest=[first,second].sort((a,b)=>b.created_at.localeCompare(a.created_at)||b.id.localeCompare(a.id))[0];
  assert.equal(result.body.reply_summaries[0].latest_message_id,expectedLatest.id);
  assert.equal(app.store.getRecord(user.id,record.id).record.text,'Synthetic original, version one.');
});

test('reply paging retains equal-timestamp identities and immutable original versions after edits',async t=>{
  const {app,user,record,source,conversation,read,reply}=await fixture(t);
  const messages=[reply('One.'),reply('Two.'),reply('Three.')];
  for(const message of messages)app.store.db.prepare('UPDATE messages SET created_at=? WHERE id=?').run('2026-11-11T00:00:00.000Z',message.id);
  app.store.updateRecord(user.id,record.id,{text:'Synthetic original, version two.',expected_version:1},'edit');
  const found=[];let cursor=null;
  do {
    const result=await read(`/records/${record.id}/replies?limit=1${cursor?'&cursor='+encodeURIComponent(cursor):''}`);
    assert.equal(result.status,200);
    assert.equal(result.body.conversation_id,conversation.id);
    assert.equal(result.body.messages.length,1);
    assert.equal(result.body.messages[0].sources[0].version,1);
    found.push(result.body.messages[0].id);cursor=result.body.next_cursor;
  }while(cursor);
  assert.deepEqual(found,messages.map(m=>m.id).sort().reverse());
  assert.equal(new Set(found).size,3);
  assert.equal((await read(`/records/${record.id}/replies?cursor=invalid`)).status,400);
});

test('reply content and summaries require both read scopes and the original owner',async t=>{
  const {app,user,record,read,reply}=await fixture(t);reply('Private synthetic reply.');
  for(const scopes of [['records:read'],['messages:read']]) {
    const credential=app.store.issueSession(user.id,{kind:'api',scopes}).token;
    assert.equal((await read('/records?include_replies=true',credential)).status,403);
    assert.equal((await read(`/records/${record.id}/replies`,credential)).status,403);
  }
  const other=app.store.createUser('synthetic-other@example.invalid','synthetic-pass');
  const otherToken=app.store.issueSession(other.id).token;
  assert.equal((await read(`/records/${record.id}/replies`,otherToken)).status,404);
  assert.deepEqual((await read('/records?include_replies=true',otherToken)).body.reply_summaries,[]);
  app.store.db.prepare('UPDATE records SET deleted_at=? WHERE id=?').run(new Date().toISOString(),record.id);
  assert.equal((await read(`/records/${record.id}/replies`)).status,404);
});

test('a deleted original cannot poison a batch that refreshes another record reply indicator',async t=>{
  const {app,user,record,read,reply}=await fixture(t);
  reply('Reply to the soon-deleted original.');
  const retained=app.store.createRecord(user.id,{text:'Synthetic retained original.'},'retained');
  reply('A new reply to the retained original.',[{record_id:retained.id,version:1}]);
  app.store.db.prepare('UPDATE records SET deleted_at=? WHERE id=?').run(new Date().toISOString(),record.id);
  const result=await read(`/record-replies?record_ids=${record.id},${retained.id}`);
  assert.equal(result.status,200);
  assert.deepEqual(result.body.reply_summaries.map(x=>[x.record_id,x.count]),[[retained.id,1]]);
});
