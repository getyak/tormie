import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApplication } from '../../server/http.mjs';
import { configuration } from '../../server/config.mjs';

async function fixture(t, values = {}) {
 const directory=mkdtempSync(join(tmpdir(),'tormie-product-feedback-'));
 const app=createApplication({config:configuration({TORMIE_DATA_DIR:directory,...values})});
 const server=createServer(app.handle); await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const origin=`http://127.0.0.1:${server.address().port}`;
 t.after(async()=>{await new Promise(r=>server.close(r));await app.close();rmSync(directory,{recursive:true,force:true});});
 const request=async(path,input,token,key='synthetic-key')=>{const r=await fetch(origin+'/api/v1'+path,{method:input?'POST':'GET',headers:{...(input?{'Content-Type':'application/json','Idempotency-Key':key}:{}),...(token?{Authorization:'Bearer '+token}:{})},...(input?{body:JSON.stringify(input)}:{})});return {status:r.status,...await r.json()};};
 const login=await request('/auth/email/register',{email:'synthetic@example.invalid',password:'synthetic-pass',client:'cli'});
 return {app,request,token:login.access_token,user:login.user};
}
const report={kind:'broken-behavior',subject:'synthetic-search',summary:'Search stops responding after clearing the query.'};

test('feedback draft is durable and local even without Linear configuration',async t=>{
 const {request,token,app}=await fixture(t);
 const r=await request('/feedback',{action:'feedback_draft',...report},token,'draft');
 assert.equal(r.status,201);assert.equal(r.draft.summary,report.summary);assert.equal(r.draft.project,'tormie');assert.ok(r.draft.id);assert.ok(r.draft.version);assert.equal(r.draft.surface,'api');
 assert.equal(app.store.db.prepare('SELECT COUNT(*) AS n FROM feedback_reports').get().n,0);
 const retry=await request('/feedback',{action:'feedback_draft',...report},token,'draft');assert.equal(retry.draft.id,r.draft.id);
});

test('filing requires exact confirmation and never falls through to a foreign team',async t=>{
 const {request,token}=await fixture(t);
 const r=await request('/feedback',{action:'feedback_draft',...report},token,'draft');
 const bad=await request('/feedback',{action:'feedback_file',draft_id:r.draft?.id,confirmed_summary:'Different words.'},token,'file');
 assert.equal(bad.status,409);assert.equal(bad.error.code,'feedback_confirmation_mismatch');
 const unavailable=await request('/feedback',{action:'feedback_file',draft_id:r.draft?.id,confirmed_summary:report.summary},token,'file');
 assert.equal(unavailable.status,503);assert.equal(unavailable.error.code,'feedback_not_configured');
});

test('private summaries, spoofed metadata and unowned local refs are rejected',async t=>{
 const {request,token}=await fixture(t);
 for(const extra of [{summary:'Email person@example.invalid.'},{summary:'Bearer tmk_private_secret.'},{summary:'Two lines.\nPrivate content.'},{version:'spoof'},{surface:'spoof'},{project:'daypage'},{context_ref:'https://example.invalid/private'}]){
  const r=await request('/feedback',{action:'feedback_draft',...report,...extra},token,crypto.randomUUID());assert.equal(r.status,400,JSON.stringify(extra));
 }
 const missing=await request('/feedback',{action:'feedback_draft',...report,context_ref:'tormie:record:00000000-0000-4000-8000-000000000001:v1'},token,'missing');assert.equal(missing.status,404);
});

test('feedback scopes are separate from record and agent scopes',async t=>{
 const {request,token}=await fixture(t);
 const read=await request('/tokens',{scopes:['feedback:read']},token,'scope-read');assert.ok(read.token);
 assert.equal((await request('/feedback',{action:'feedback_draft',...report},read.token,'draft')).status,403);
 const write=await request('/tokens',{scopes:['feedback:write']},token,'scope-write');assert.ok(write.token);
 const r=await request('/feedback',{action:'feedback_draft',...report},write.token,'draft');assert.equal(r.status,201);
 assert.equal((await request('/feedback',{action:'feedback_file',...report,confirmed_summary:report.summary},write.token,'direct')).status,403);
});
