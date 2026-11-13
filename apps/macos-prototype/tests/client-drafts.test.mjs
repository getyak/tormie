import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { LocalStore } from '../local-store.mjs';
import { ClientDraftStore } from '../client-drafts.mjs';

test('unsent drafts and exact original bytes survive helper restart in one account', t => {
  const directory = mkdtempSync(join(tmpdir(), 'tormie-drafts-')); t.after(() => rmSync(directory, {recursive:true,force:true}));
  const owner = {origin:'https://fixture.example',id:randomUUID(),email:'synthetic@example.test'};
  let local = new LocalStore(directory,{seed:false,owner}); local.data.owner=owner;local.save();
  let drafts = new ClientDraftStore(local);const id=randomUUID();
  const original=Buffer.from([0,1,2,0,255,18]);
  drafts.putAsset(id,original,'audio/wav');
  drafts.save('account-writing',{text:'  Exact\n\nwords  ',files:[{id,mime:'audio/wav'}]});
  local=new LocalStore(directory,{seed:false,owner});drafts=new ClientDraftStore(local);
  assert.deepEqual(drafts.read('account-writing'),{text:'  Exact\n\nwords  ',files:[{id,mime:'audio/wav'}]});
  assert.deepEqual(drafts.readAsset(id).bytes,original);
  assert.equal(drafts.readAsset(id).type,'audio/wav');
  assert.throws(()=>drafts.putAsset(id,Buffer.from('replacement'),'audio/wav'),/changed|different/i);
  assert.deepEqual(drafts.readAsset(id).bytes,original);
  drafts.remove('account-writing');assert.equal(drafts.read('account-writing'),null);
});

test('a departed lease cannot read or write drafts and account directories remain separate', t => {
  const directory=mkdtempSync(join(tmpdir(),'tormie-draft-lease-'));t.after(()=>rmSync(directory,{recursive:true,force:true}));
  let active=true;const a=new LocalStore(join(directory,'a'),{seed:false});const b=new LocalStore(join(directory,'b'),{seed:false});
  const drafts=new ClientDraftStore(a,{isCurrent:()=>active});drafts.save('writing',{text:'Account A synthetic'});
  assert.equal(new ClientDraftStore(b).read('writing'),null);
  active=false;assert.throws(()=>drafts.read('writing'),/workspace changed/i);assert.throws(()=>drafts.save('writing',{text:'stale'}),/workspace changed/i);
  assert.deepEqual(new ClientDraftStore(a).read('writing'),{text:'Account A synthetic'});
});

test('draft assets reject traversal, symlinks and oversized originals',t=>{
  const directory=mkdtempSync(join(tmpdir(),'tormie-draft-path-'));t.after(()=>rmSync(directory,{recursive:true,force:true}));
  const local=new LocalStore(directory,{seed:false});const drafts=new ClientDraftStore(local);
  assert.throws(()=>drafts.putAsset('../workspace',Buffer.from('x'),'text/plain'),/identity/i);
  assert.throws(()=>drafts.putAsset(randomUUID(),Buffer.alloc(30*1024*1024+1),'video/mp4'),/large/i);
  const id=randomUUID();symlinkSync(local.path,join(drafts.assetDirectory,id));
  assert.throws(()=>drafts.putAsset(id,Buffer.from('x'),'text/plain'),/file|original|link/i);
  assert.throws(()=>drafts.readAsset(id),/file|original|link/i);
  assert.equal(JSON.parse(readFileSync(local.path)).records.length,0);
});

test('conditional draft removal atomically preserves another writer and remains compatible with old clients',t=>{
 const directory=mkdtempSync(join(tmpdir(),'tormie-conditional-draft-'));t.after(()=>rmSync(directory,{recursive:true,force:true}));const local=new LocalStore(directory,{seed:false}),drafts=new ClientDraftStore(local);drafts.save('edit',{text:'Synthetic A',key:'A'});drafts.save('edit',{text:'Synthetic B',key:'B'});assert.equal(drafts.remove('edit',{expectedKey:'A'}).removed,false);assert.equal(drafts.read('edit').text,'Synthetic B');assert.equal(new ClientDraftStore(new LocalStore(directory,{seed:false})).read('edit').text,'Synthetic B');assert.equal(drafts.remove('edit',{expectedKey:'B'}).removed,true);drafts.save('legacy',{text:'Synthetic legacy'});assert.equal(drafts.remove('legacy').removed,true);
});
