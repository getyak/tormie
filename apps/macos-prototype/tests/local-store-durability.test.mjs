import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {LocalStore} from '../local-store.mjs';
import {exportWorkspace} from '../lifecycle.mjs';
test('save and export preserve opaque interrupted-save evidence',()=>{
 const root=mkdtempSync(join(tmpdir(),'tormie-recovery-'));try{const s=new LocalStore(join(root,'desk'));const bytes=Buffer.from([0,255,7,8]);writeFileSync(join(s.directory,'workspace.json.new'),bytes);s.save();exportWorkspace(s.directory,join(root,'archive'));assert.deepEqual(readFileSync(join(root,'archive/files/workspace.json.new')),bytes);}finally{rmSync(root,{recursive:true,force:true});}
});
test('stale in-memory store cannot overwrite externally changed originals',()=>{
 const root=mkdtempSync(join(tmpdir(),'tormie-conflict-'));try{const s=new LocalStore(root);const bytes=JSON.stringify({...s.data,externalOriginal:'synthetic later original'});writeFileSync(s.path,bytes);assert.throws(()=>s.save(),/changed/);assert.equal(readFileSync(s.path,'utf8'),bytes);}finally{rmSync(root,{recursive:true,force:true});}
});
