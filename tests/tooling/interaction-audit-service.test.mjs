import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {randomUUID} from 'node:crypto';

test('native interaction fixture is ready for an explicitly authorized synthetic reply', {timeout:30000}, async t=>{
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
 for(let n=0;n<300;n++){
  assert.equal(child.exitCode,null,'The synthetic fixture must remain running before readiness.');
  try{config=JSON.parse(await readFile(join(root,'synthetic-config.json'),'utf8'));break;}catch(error){if(error.code!=='ENOENT')throw error;}
  await delay(20);
 }
 assert.ok(config,'The synthetic fixture must publish readiness.');
 const auth=JSON.parse(await readFile(join(root,'synthetic-auth.json'),'utf8'));
 const request=async(path,body)=>{
  const response=await fetch(config.origin+'/api/v1'+path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+auth.access_token,'Content-Type':'application/json','Idempotency-Key':randomUUID()},...(body?{body:JSON.stringify(body)}:{})});
  assert.ok(response.ok,'The prepared synthetic fixture must admit '+path+' (HTTP '+response.status+').');
  return response.json();
 };
 const privacy=await request('/privacy');
 assert.equal(privacy.ai_processing,true,'Synthetic processing consent must match the final loopback provider disclosure.');
 assert.equal(privacy.voice_transcription,true);
 const sent=await request('/messages',{text:'SYNTHETIC fixture readiness reply.',request_ai:true});
 const runID=sent.run?.id||sent.runs?.[0]?.id;assert.ok(runID);
 let run;
 for(let n=0;n<600;n++){
  run=(await request('/runs/'+runID)).run;
  if(['complete','failed'].includes(run.status))break;
  await delay(20);
 }
 assert.equal(run.status,'complete');
 assert.match(run.partial_text,/^# Synthetic reply/);
});
