import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApplication } from '../../server/http.mjs';
import { configuration } from '../../server/config.mjs';
import { readCitationSource } from '../../apps/web/card-citation-read.mjs';

test('browser citation previews read an owned immutable layer through the real HTTP scope boundary',async t=>{
  const directory=mkdtempSync(join(tmpdir(),'tormie-citation-service-'));
  const app=createApplication({config:configuration({TORMIE_DATA_DIR:directory,TORMIE_AI_PROVIDER:'none'})});
  const server=createServer(app.handle);await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{await new Promise(resolve=>server.close(resolve));await app.close();rmSync(directory,{recursive:true,force:true});});
  const owner=app.store.createUser('synthetic-citation-owner@example.invalid','synthetic-password');
  const other=app.store.createUser('synthetic-citation-other@example.invalid','synthetic-password');
  const record=app.store.createRecord(owner.id,{text:'SYNTHETIC_OLD_CAPTION',kind:'audio',meta:{transcript:{derived:true,text:'SYNTHETIC_OLD_TRANSCRIPT'}}},'old-card');
  const ref={...app.store.validateSources(owner.id,[{record_id:record.id,version:1,quote:''}])[0],coordinate:'derived_transcript'};
  app.store.updateRecord(owner.id,record.id,{expected_version:1,transcript_text:'SYNTHETIC_NEW_TRANSCRIPT'},'new-card');
  const request=user=>{const token=app.store.issueSession(user.id).token;return async(path,options)=>{
    const response=await fetch(`http://127.0.0.1:${server.address().port}/api/v1${path}`,{method:options.method,signal:options.signal,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json','Idempotency-Key':randomUUID()},body:JSON.stringify(options.body)});
    const body=await response.json();if(!response.ok)throw Object.assign(new Error(body.error?.message||'Read failed'),{status:response.status,body});return body;
  };};
  const own=request(owner),read=await readCitationSource(own,ref);
  assert.equal(read.text,'SYNTHETIC_OLD_TRANSCRIPT');assert.equal(read.ref.version,1);assert.equal(read.ref.coordinate,'derived_transcript');assert.equal(read.ref.source_hash,ref.source_hash);
  const original=await readCitationSource(own,{...ref,coordinate:'original_text'});assert.equal(original.text,'SYNTHETIC_OLD_CAPTION');
  await assert.rejects(readCitationSource(own,{...ref,source_hash:'0'.repeat(64)}),error=>error.status===409&&error.body.error.code==='source_hash_mismatch');
  await assert.rejects(readCitationSource(request(other),ref),error=>error.status===404&&!JSON.stringify(error.body).includes('SYNTHETIC_OLD_'));
  await assert.rejects(readCitationSource(own,{...ref,version:99}),error=>error.status===409&&!JSON.stringify(error.body).includes('SYNTHETIC_OLD_'));
});
