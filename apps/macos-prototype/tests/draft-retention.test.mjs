import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,symlinkSync,renameSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {DraftRetention} from '../draft-retention.mjs';
import {LocalStore} from '../local-store.mjs';
import {ClientDraftStore} from '../client-drafts.mjs';
function fixture(t,options={}){const directory=mkdtempSync(join(tmpdir(),'tormie-retention-unit-'));t.after(()=>rmSync(directory,{recursive:true,force:true}));const store=new LocalStore(directory,{seed:false});const local=new ClientDraftStore(store);let clock=0;return {store,local,advance:()=>clock=5000,retention:new DraftRetention({getStore:()=>store,now:()=>clock,ttl:1000,...options})};}

test('write-only grants bind the exact key, bound bytes/count/lifetime, and keep original bytes immutable',t=>{
 const {store,local,retention,advance}=fixture(t,{maxBytes:5,maxLeases:2});const a=retention.issue(store,'draft-a');const b=retention.issue(store,'draft-b');
 assert.throws(()=>retention.issue(store,'draft-c'),e=>e.status===429);assert.throws(()=>retention.save(a,'draft-b',{text:'wrong owner'}),e=>e.status===403);
 assert.throws(()=>retention.putAsset('foreign',randomUUID(),Buffer.from('x'),'text/plain'),e=>e.status===403);
 assert.throws(()=>retention.putAsset(a,'../workspace',Buffer.from('x'),'text/plain'),e=>e.status===400);
 const id=randomUUID();retention.putAsset(a,id,Buffer.from('12345'),'text/plain');assert.throws(()=>retention.putAsset(a,randomUUID(),Buffer.from('x'),'text/plain'),e=>e.status===413);
 assert.throws(()=>retention.putAsset(a,id,Buffer.from('54321'),'text/plain'),e=>e.status===409);
 retention.save(a,'draft-a',{file:{$tormieOriginal:1,id,type:'text/plain'}});assert.deepEqual(local.readAsset(id).bytes,Buffer.from('12345'));
 assert.throws(()=>retention.save(a,'draft-a',{text:'different replay'}),e=>e.status===409);assert.throws(()=>retention.putAsset(a,randomUUID(),Buffer.from('x'),'text/plain'),e=>e.status===409);
 advance();assert.throws(()=>retention.save(b,'draft-b',{text:'expired'}),e=>e.status===403);assert.throws(()=>retention.putAsset(b,randomUUID(),Buffer.from('x'),'text/plain'),e=>e.status===403);
});

test('an acknowledgement-loss replay does not overwrite later owner edits',t=>{
 const {store,local,retention}=fixture(t);const grant=retention.issue(store,'draft');const original={text:'retained exact draft'};
 retention.save(grant,'draft',original);local.save('draft',{text:'later deliberate edit'});retention.save(grant,'draft',original);
 assert.deepEqual(local.read('draft'),{text:'later deliberate edit'});
});

test('asset directory substitution and preexisting symlinks cannot accept retained writes',t=>{
 const {store,local,retention}=fixture(t);const grant=retention.issue(store,'draft');const id=randomUUID();symlinkSync(store.path,join(local.assetDirectory,id));
 assert.throws(()=>retention.putAsset(grant,id,Buffer.from('x'),'text/plain'),e=>e.status===409);
 renameSync(local.assetDirectory,local.assetDirectory+'-original');symlinkSync(local.assetDirectory+'-original',local.assetDirectory);
 assert.throws(()=>retention.putAsset(grant,randomUUID(),Buffer.from('x'),'text/plain'),e=>e.status===409);
});

for(const reopen of [false,true])test(`first late retained commit appends only its new original after A returns (${reopen?'reopened A store':'same A store'})`,t=>{
 const directory=mkdtempSync(join(tmpdir(),'tormie-retention-return-'));t.after(()=>rmSync(directory,{recursive:true,force:true}));let active=new LocalStore(join(directory,'a'),{seed:false});const first=active,local=new ClientDraftStore(first),other=new LocalStore(join(directory,'b'),{seed:false});
 const oldID=randomUUID(),newID=randomUUID(),lateID=randomUUID();local.putAsset(oldID,Buffer.from('synthetic prior original'),'text/plain');
 const oldAttachment={id:'old',blob:{$tormieOriginal:1,id:oldID,type:'text/plain'}};local.save('capture',{version:1,text:'prior caption',attachments:[oldAttachment]});
 const retention=new DraftRetention({getStore:()=>active});const grant=retention.issue(first,'capture');active=other;
 if(reopen)active=new LocalStore(join(directory,'a'),{seed:false});else active=first;
 const current=new ClientDraftStore(active);current.putAsset(newID,Buffer.from('synthetic newer original'),'text/plain');const newer={id:'newer',blob:{$tormieOriginal:1,id:newID,type:'text/plain'}};
 current.save('capture',{version:1,text:'newer caption',cursor:{position:19},attachments:[newer]}); // Deliberately removed old.
 retention.putAsset(grant,lateID,Buffer.from('synthetic late recording'),'audio/webm');const late={id:'late',blob:{$tormieOriginal:1,id:lateID,type:'audio/webm'}};
 const payload={version:1,attachments:[oldAttachment,late]};assert.deepEqual(retention.save(grant,'capture',payload),{saved:true});
 assert.deepEqual(current.read('capture'),{version:1,text:'newer caption',cursor:{position:19},attachments:[newer,late]});assert.deepEqual(current.readAsset(lateID).bytes,Buffer.from('synthetic late recording'));
 current.save('capture',{text:'even later deliberate edit',attachments:[newer,late]});retention.save(grant,'capture',payload);assert.equal(current.read('capture').text,'even later deliberate edit');assert.equal(new ClientDraftStore(other).read('capture'),null);
 const reopened=new ClientDraftStore(new LocalStore(join(directory,'a'),{seed:false}));assert.deepEqual(reopened.read('capture'),{text:'even later deliberate edit',attachments:[newer,late]});
});

test('a first stale nonmedia or colliding media commit conflicts without replacing newer owner data',t=>{
 const {store,local,retention}=fixture(t);local.save('draft',{text:'baseline',attachments:[]});const grant=retention.issue(store,'draft');local.save('draft',{text:'newer deliberate text',attachments:[]});
 assert.throws(()=>retention.save(grant,'draft',{text:'stale replacement'}),e=>e.status===409);assert.deepEqual(local.read('draft'),{text:'newer deliberate text',attachments:[]});
 const id=randomUUID();retention.putAsset(grant,id,Buffer.from('synthetic late original'),'audio/webm');const late={id:'late',blob:{$tormieOriginal:1,id,type:'audio/webm'}};
 assert.throws(()=>retention.save(grant,'draft',{text:'mutated caption',attachments:[late]}),e=>e.status===409);
 local.save('draft',{text:'newer deliberate text',attachments:[{...late,filename:'newer filename'}]});assert.throws(()=>retention.save(grant,'draft',{attachments:[late]}),e=>e.status===409);assert.equal(local.read('draft').attachments[0].filename,'newer filename');
 local.remove('draft');assert.throws(()=>retention.save(grant,'draft',{attachments:[late]}),e=>e.status===409);assert.equal(local.read('draft'),null);
});

test('reissuing a changed draft gives its current snapshot an independent compare baseline',t=>{
 const {store,local,retention}=fixture(t);local.save('draft',{text:'first'});const old=retention.issue(store,'draft');local.save('draft',{text:'second'});const fresh=retention.issue(store,'draft',{fresh:true});assert.equal(old===fresh,false);
 assert.throws(()=>retention.save(old,'draft',{text:'late first'}),e=>e.status===409);retention.save(fresh,'draft',{text:'accepted current second'});assert.equal(local.read('draft').text,'accepted current second');
});


test('over one hundred current text autosaves reuse one grant and explicit preparation freezes a fresh baseline',t=>{
 const {store,local,retention}=fixture(t,{maxLeases:2});local.save('draft',{text:'initial',attachments:[]});const old=retention.issue(store,'draft');
 for(let i=0;i<110;i++){local.save('draft',{text:'current '+i,attachments:[]});assert.equal(retention.issue(store,'draft')===old,true);}
 const fresh=retention.issue(store,'draft',{fresh:true});assert.equal(fresh===old,false);assert.throws(()=>retention.save(old,'draft',{text:'stale first'}),e=>e.status===409);
 retention.save(fresh,'draft',{text:'new explicit current capture',attachments:[]});assert.equal(local.read('draft').text,'new explicit current capture');
});

test('new capture preparation sees prior deletions and cannot reintroduce them during a later merge',t=>{
 const {store,local,retention}=fixture(t);const priorID=randomUUID(),pickedID=randomUUID(),lateID=randomUUID();local.putAsset(priorID,Buffer.from('synthetic deleted original'),'text/plain');
 const prior={id:'prior',blob:{$tormieOriginal:1,id:priorID,type:'text/plain'}};local.save('capture',{version:1,attachments:[prior]});retention.issue(store,'capture');
 local.save('capture',{version:1,text:'after deletion',attachments:[]});const fresh=retention.issue(store,'capture',{fresh:true});
 local.putAsset(pickedID,Buffer.from('synthetic newer pick'),'text/plain');const picked={id:'picked',blob:{$tormieOriginal:1,id:pickedID,type:'text/plain'}};local.save('capture',{version:1,text:'newer owner words',attachments:[picked]});
 retention.putAsset(fresh,lateID,Buffer.from('synthetic late new capture'),'audio/webm');const late={id:'late',blob:{$tormieOriginal:1,id:lateID,type:'audio/webm'}};retention.save(fresh,'capture',{version:1,attachments:[late]});
 assert.deepEqual(local.read('capture'),{version:1,text:'newer owner words',attachments:[picked,late]});assert.deepEqual(local.readAsset(priorID).bytes,Buffer.from('synthetic deleted original'));
});
