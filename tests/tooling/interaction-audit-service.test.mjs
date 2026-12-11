import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {randomUUID} from 'node:crypto';

test('native interaction fixture is ready for an explicitly authorized synthetic reply', {timeout:60000}, async t=>{
 const repo=fileURLToPath(new URL('../../',import.meta.url));
 const root=await mkdtemp(join(tmpdir(),'tormie-interaction-fixture-'));
 const child=spawn(process.execPath,[join(repo,'apps/ios/Tests/InteractionAudit/service.mjs'),repo,root],{stdio:['ignore','ignore','ignore']});
 t.after(async()=>{
  if(child.exitCode===null&&child.signalCode===null){
   child.kill('SIGTERM');
   for(let n=0;n<100&&child.exitCode===null&&child.signalCode===null;n++)await delay(20);
   if(child.exitCode===null&&child.signalCode===null){child.kill('SIGKILL');await new Promise(resolve=>child.once('exit',resolve));}
  }
  await rm(root,{recursive:true,force:true});
 });
 let config;
 // The service seeds the full 5,000-note library before publishing readiness.
 const readinessDeadline=performance.now()+20000;
 while(performance.now()<readinessDeadline){
  assert.equal(child.exitCode,null,'The synthetic fixture must remain running before readiness.');
  try{config=JSON.parse(await readFile(join(root,'synthetic-config.json'),'utf8'));break;}catch(error){if(error.code!=='ENOENT')throw error;}
  await delay(20);
 }
 assert.ok(config,'The synthetic fixture must publish readiness.');
 const auth=JSON.parse(await readFile(join(root,'synthetic-auth.json'),'utf8'));
 const request=async(path,body)=>{
  const response=await fetch(config.origin+'/api/v1'+path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+auth.access_token,'X-Tormie-Chat-Tools':'1','Content-Type':'application/json','Idempotency-Key':randomUUID()},...(body?{body:JSON.stringify(body)}:{})});
  assert.ok(response.ok,'The prepared synthetic fixture must admit '+path+' (HTTP '+response.status+').');
  return response.json();
 };
 const privacy=await request('/privacy');
 assert.equal(privacy.ai_processing,true,'Synthetic processing consent must match the final loopback provider disclosure.');
 assert.equal(privacy.voice_transcription,true);
 const shared=(await request('/conversation')).conversation;
 assert.equal(shared.id,config.conversation_id);
 const waitForReply=async sent=>{
  const runID=sent.run?.id||sent.runs?.[0]?.id;
  assert.ok(runID);
  let run;
  for(let n=0;n<600;n++){
   run=(await request('/runs/'+runID)).run;
   if(['complete','failed'].includes(run.status))break;
   await delay(20);
  }
  assert.equal(run.status,'complete');
  return run;
 };
 const sent=await request('/messages',{conversation_id:shared.id,text:'SYNTHETIC fixture readiness reply.',request_ai:true});
 const run=await waitForReply(sent);
 assert.match(run.partial_text,/^# Synthetic reply/);
 assert.equal(run.grounding.state,'verified_sources');
 assert.equal(sent.message.sources.length,1);
 assert.equal(sent.message.sources[0].record_id,config.grounding_source.record_id);
 assert.equal(sent.message.sources[0].version,config.grounding_source.version);
 const saved=(await request('/messages?conversation_id='+shared.id)).messages.find(message=>message.id===run.message_id);
 assert.ok(saved);
 assert.equal(saved.sources.length,1);
 for(const key of ['record_id','version','source_hash'])assert.equal(saved.sources[0][key],config.grounding_source[key]);

 const card=config.fixtures.find(fixture=>fixture.index===0);
 assert.ok(card);
 const source={record_id:card.id,version:1,coordinate:'original_text'};
 const cardOnly=await request('/messages',{conversation_id:shared.id,text:'',sources:[source],request_ai:true});
 assert.equal(cardOnly.message.text,'');
 assert.ok(cardOnly.message.sources.some(candidate=>candidate.record_id===source.record_id &&
  candidate.version===source.version && candidate.coordinate===source.coordinate));
 const cardReply=await waitForReply(cardOnly);
 assert.match(cardReply.partial_text,/^SYNTHETIC reply to your card\./);
 assert.ok(cardReply.partial_text.includes(`#tormie-source/${source.record_id}/${source.version}/${source.coordinate}`));

 const setup=async()=>{
  const response=await fetch(config.origin+'/qa/setup-status');
  assert.ok(response.ok);
  return (await response.json()).agent;
 };
 const isolate=async value=>{
  const response=await fetch(config.origin+'/qa/setup-baseline',{method:'POST',
   headers:{'Content-Type':'application/json'},body:JSON.stringify({isolate:value})});
  assert.ok(response.ok);
 };
 const originalSetup=await setup();
 await isolate(true);
 const disabledSetup=await setup();
 assert.equal(disabledSetup.mode,'none');
 assert.deepEqual(disabledSetup.setup.connections,[]);
 await isolate(false);
 const restoredSetup=await setup();
 assert.equal(restoredSetup.mode,originalSetup.mode);
 assert.deepEqual(restoredSetup.setup,originalSetup.setup);

 const shortNote=config.fixtures.find(fixture=>fixture.index===2);
 const keyword='SYNTHETIC GET-366 SHORT';
 const topic=(await request('/conversations',{kind:'topic',agent_id:'tormie',title:'Notes research'})).conversation;
 const research=await request('/messages',{conversation_id:topic.id,text:'What do my notes say about “'+keyword+'”?',
  request_ai:true,note_research:true,note_research_session:true,note_research_scope:{q:keyword,match:'literal',sort:'newest'}});
 const answer=await waitForReply(research);
 assert.match(answer.partial_text,/^Synthetic reply about the short note\./);
 assert.equal(answer.grounding.state,'verified_sources');
 assert.equal(answer.analysis_coverage.matched_records,1);
 const savedResearch=(await request('/messages?conversation_id='+topic.id)).messages.find(message=>message.id===answer.message_id);
 assert.ok(savedResearch.sources.some(ref=>ref.record_id===shortNote.id && ref.version===1));
});
