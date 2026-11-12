import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { LocalStore } from '../local-store.mjs';

function fixture(t) { const directory=mkdtempSync(join(tmpdir(),'tormie-card-state-'));t.after(()=>rmSync(directory,{recursive:true,force:true}));return {directory,store:new LocalStore(directory,{seed:false})}; }

test('pin is persistent local presentation; every snapshot projects the same ordering without changing originals', async t=>{
 const {directory,store}=fixture(t);const {setPinned,orderedRecords}=await import('../card-state.mjs');
 store.data.records=Array.from({length:145},(_,i)=>({id:randomUUID(),text:'Synthetic '+i,version:1,versions:[],meta:{source:'synthetic'},createdAt:new Date(2000000000000-i*1000).toISOString()}));store.save();
 const raw=JSON.stringify(store.data.records),before=store.recordsRevision,last=store.data.records.at(-1);
 setPinned(store,last.id,{pinned:true,expectedVersion:1});store.save();
 assert.equal(JSON.stringify(store.data.records),raw);assert.notEqual(store.recordsRevision,before);
 assert.equal(store.snapshot({}).records[0].id,last.id);assert.equal(store.snapshot({}).records[0].pinned,true);
 assert.equal(new LocalStore(directory,{seed:false}).snapshot({}).records[0].id,last.id);
 assert.deepEqual(orderedRecords(store).map(x=>x.id),store.snapshot({}).records.concat(orderedRecords(store).slice(80)).map(x=>x.id));
 assert.throws(()=>setPinned(store,last.id,{pinned:true,expectedVersion:2}),{status:409});
});

test('exact saved versions and cached related notes exclude drafts and never mutate metadata',async t=>{
 const {store}=fixture(t);const {readCard,relatedRecords}=await import('../card-state.mjs');
 const id=randomUUID();store.data.records=[{id,text:'new words #travel',version:2,versions:[{text:'  Original words #books\n',version:1}],pendingEdit:{text:'Draft secret'},meta:{unchanged:true}},{id:randomUUID(),text:'Related books #books',version:1},{id:randomUUID(),text:'unrelated',version:1}];
 const raw=JSON.stringify(store.data.records);
 assert.equal(readCard(store,id,1).record.text,'  Original words #books\n');assert.equal(readCard(store,id,1).latestVersion,2);assert.equal(readCard(store,id,1).record.pendingEdit,undefined);
 assert.throws(()=>readCard(store,id,3),{status:404});assert.throws(()=>readCard(store,id,0),{status:400});
 assert.equal(relatedRecords(store,readCard(store,id,1).record).records.length,1);assert.equal(relatedRecords(store,readCard(store,id,1).record).method,'tags-and-words');assert.equal(JSON.stringify(store.data.records),raw);
});

test('deletion refuses unsynced originals, edits, active work, changed versions and missing receipts',async t=>{
 const {store}=fixture(t);const {assertDeletable}=await import('../card-state.mjs');const record={id:randomUUID(),text:'Synthetic',version:1};store.data.records=[record];
 assert.throws(()=>assertDeletable(store,record.id,{expectedVersion:1}),{status:400});
 const input={expectedVersion:1,receipt:'stable-delete'};assert.equal(assertDeletable(store,record.id,input),record);
 for(const field of ['pendingEdit','pendingOriginal']){record[field]='Original';assert.throws(()=>assertDeletable(store,record.id,input),{status:409});delete record[field];}
 store.data.outbox=[{recordId:record.id,status:'conflict'}];assert.throws(()=>assertDeletable(store,record.id,input),{status:409});store.data.outbox=[];
 store.data.runs=[{recordId:record.id,status:'awaiting_approval'}];assert.throws(()=>assertDeletable(store,record.id,input),{status:409});store.data.runs=[];
 assert.throws(()=>assertDeletable(store,record.id,{...input,expectedVersion:2}),{status:409});
});


test('uncertain deletion identity survives restart, appears in projections, and blocks new work without changing the original',async t=>{
 const {directory,store}=fixture(t);const {readCard,assertNotDeleting,orderedRecords}=await import('../card-state.mjs');const record={id:randomUUID(),text:'  Synthetic retained original\n',version:2,versions:[{text:'Earlier synthetic',version:1}],meta:{source:'synthetic'}};store.data.records=[record];
 store.data.cardState={pins:{},deleted:{},deleteReceipts:{},deleteIntents:{'caller-retry-identity':{id:record.id,version:2}}};store.save();
 const restarted=new LocalStore(directory,{seed:false}),pending={receipt:'caller-retry-identity',expectedVersion:2};
 assert.deepEqual(readCard(restarted,record.id,2).pendingDeletion,pending);assert.deepEqual(orderedRecords(restarted)[0].pendingDeletion,pending);assert.deepEqual(restarted.data.records[0],record);assert.throws(()=>assertNotDeleting(restarted,record.id),{status:409});
});


test('unsent common edit drafts block only their exact owner/workspace/record namespace',async t=>{
 const {store}=fixture(t);const {assertDeletable}=await import('../card-state.mjs');const owner={origin:'https://synthetic.invalid',id:randomUUID(),email:'synthetic@example.test'},record={id:randomUUID(),version:1,text:'Synthetic original'};store.data.owner=owner;store.data.records=[record];const workspaceKey='account:synthetic-workspace',input={expectedVersion:1,receipt:'synthetic-delete-draft'};
 const key=(origin=owner.origin,user=owner.id,name='account-record-edit:'+record.id,workspace=workspaceKey)=>JSON.stringify(['tormie-workspace-draft-v1',origin,user,name,workspace]);
 const draft={value:{text:'Distinct unsent words',expectedVersion:1,key:'synthetic-edit'}};
 for(const wrongKey of [key('https://other.invalid'),key(undefined,randomUUID()),key(undefined,undefined,'account-record-edit:'+randomUUID()),key(undefined,undefined,undefined,'account:other'),key(undefined,undefined,'annotation:account-record-edit:'+record.id)]){store.data.clientDrafts={[wrongKey]:draft};assert.equal(assertDeletable(store,record.id,input,workspaceKey),record);}
 store.data.clientDrafts={[key()]:draft};assert.throws(()=>assertDeletable(store,record.id,input,workspaceKey),error=>error.status===409&&/save or discard.*edit draft/i.test(error.message));assert.equal(store.data.clientDrafts[key()],draft);
 delete store.data.clientDrafts[key()];assert.equal(assertDeletable(store,record.id,input,workspaceKey),record);
});
