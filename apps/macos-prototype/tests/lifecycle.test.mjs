import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,symlinkSync,rmSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {inventoryWorkspace,exportWorkspace,verifyWorkspaceExport,assertResetReady,removeExportedWorkspace,lifecycleSummary} from '../lifecycle.mjs';
const fixture=()=>{const root=mkdtempSync(join(tmpdir(),'tormie-life-')),source=join(root,'account');mkdirSync(source);writeFileSync(join(source,'workspace.json'),JSON.stringify({format:1,records:[{text:'synthetic original'}],threads:[{messages:[{text:'synthetic reply'}]}],runs:[]}));mkdirSync(join(source,'originals'));writeFileSync(join(source,'originals','audio.bin'),Buffer.from([1,4,9,0,255]));return {root,source,archive:join(root,'Desk.tormiearchive')};};
test('verified archive preserves exact originals, Agent history, opaque config and manifest',()=>{
 const f=fixture();try{writeFileSync(join(f.source,'future-format.bin'),'unknown-but-preserved');const receipt=exportWorkspace(f.source,f.archive);assert(verifyWorkspaceExport(f.source,receipt));assert.equal(readFileSync(join(f.archive,'files','workspace.json'),'utf8'),readFileSync(join(f.source,'workspace.json'),'utf8'));assert(readFileSync(join(f.archive,'files','originals/audio.bin')).equals(Buffer.from([1,4,9,0,255])));assert.equal(inventoryWorkspace(f.source).files.length,3);}finally{rmSync(f.root,{recursive:true,force:true});}
});
test('changed originals and tampered exports invalidate destructive continuation',()=>{
 const f=fixture();try{const receipt=exportWorkspace(f.source,f.archive);writeFileSync(join(f.source,'workspace.json'),'changed');assert.throws(()=>verifyWorkspaceExport(f.source,receipt),/changed/);writeFileSync(join(f.source,'workspace.json'),readFileSync(join(f.archive,'files/workspace.json')));writeFileSync(join(f.archive,'files/originals/audio.bin'),'tampered');assert.throws(()=>verifyWorkspaceExport(f.source,receipt),/verified/);}finally{rmSync(f.root,{recursive:true,force:true});}
});
test('symlinks and archives inside the live desk are rejected without modifying external files',()=>{
 const f=fixture();try{assert.throws(()=>exportWorkspace(f.source,join(f.source,'bad.tormiearchive')),/outside/);symlinkSync('/tmp',join(f.source,'escape'));assert.throws(()=>inventoryWorkspace(f.source),/link/);}finally{rmSync(f.root,{recursive:true,force:true});}
});
test('reset requires idle work, acknowledged remote receipts and verified online authority',()=>{
 assert.throws(()=>assertResetReady({activeRuns:1}),/Finish/);
 assert.throws(()=>assertResetReady({activeRuns:0,pendingReceipts:1}),/acknowledged/);
 assert.throws(()=>assertResetReady({activeRuns:0,pendingReceipts:0,uncertainEffects:1}),/uncertain/);
 assert.throws(()=>assertResetReady({activeRuns:0,pendingReceipts:0,uncertainEffects:0,online:false}),/online/);
 assert.doesNotThrow(()=>assertResetReady({activeRuns:0,pendingReceipts:0,uncertainEffects:0,online:true}));
});
test('cleanup requires a verified archive and preserves sibling accounts and global Agent files',()=>{
 const f=fixture();try{const sibling=join(f.root,'other-account'),global=join(f.root,'claude');mkdirSync(sibling);writeFileSync(join(sibling,'notes'),'keep');writeFileSync(global,'keep global');const receipt=exportWorkspace(f.source,f.archive);removeExportedWorkspace(f.source,receipt);assert.equal(existsSync(f.source),false);assert.equal(readFileSync(join(sibling,'notes'),'utf8'),'keep');assert.equal(readFileSync(global,'utf8'),'keep global');assert(verifyWorkspaceExport(null,receipt));}finally{rmSync(f.root,{recursive:true,force:true});}
});
test('derived image previews stay out of the archive and cannot invalidate a verified one',()=>{
 const f=fixture();try{
  const previews=join(f.source,'asset-previews');mkdirSync(previews);writeFileSync(join(previews,'asset-480'),Buffer.from([9,9,9]));writeFileSync(join(previews,'asset-480.meta'),'{"checkedAt":1}');
  assert.deepEqual(inventoryWorkspace(f.source).files.map(file=>file.path),['originals/audio.bin','workspace.json']);
  const receipt=exportWorkspace(f.source,f.archive);
  assert.equal(existsSync(join(f.archive,'files','asset-previews')),false);
  // A preview written while the list is read must not break the verified archive.
  writeFileSync(join(previews,'other-480'),Buffer.from([1,2,3]));writeFileSync(join(previews,'other-480.meta'),'{"checkedAt":2}');
  assert(verifyWorkspaceExport(f.source,receipt));
  removeExportedWorkspace(f.source,receipt);assert.equal(existsSync(f.source),false);
 }finally{rmSync(f.root,{recursive:true,force:true});}
});
test('archive ordering is independent of the device locale',()=>{
 const f=fixture();try{for(const name of ['B','a','ä','中'])writeFileSync(join(f.source,name),'synthetic');const paths=inventoryWorkspace(f.source).files.map(x=>x.path);assert.deepEqual(paths,[...paths].sort());}finally{rmSync(f.root,{recursive:true,force:true});}
});

test('terminal host-local runs retain uncertain and unacknowledged effect queues',()=>{
 for(const call of [{status:'dispatching'},{status:'uncertain',outcomeAcknowledged:true},{status:'confirmed',outcomeAcknowledged:false}]){
  const s=lifecycleSummary({data:{runs:[{status:'complete',hostLocalCalls:[call]}]}},{status:'signed_in',session:{user:{}},syncStatus:'synced'});assert.throws(()=>assertResetReady(s),/uncertain|acknowledged/);
 }
 const s=lifecycleSummary({data:{runs:[{status:'complete',hostLocalCalls:[{status:'confirmed',outcomeAcknowledged:true}]}]}},{status:'signed_in',session:{user:{}},syncStatus:'synced'});assert.doesNotThrow(()=>assertResetReady(s));
});
