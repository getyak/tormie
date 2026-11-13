import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,existsSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {MacLifecycleAPI} from '../mac-lifecycle-api.mjs';
function fixture(){
 const root=mkdtempSync(join(tmpdir(),'tormie-life-api-')),directory=join(root,'accounts','fixture');mkdirSync(directory,{recursive:true});
 const user={id:'fixture-owner',email:'fixture@example.test'},data={format:1,owner:{id:user.id,origin:'https://example.test'},records:[],threads:[],runs:[],agentHostID:'fixture-host'};
 const store={directory,data,save(){writeFileSync(join(directory,'workspace.json'),JSON.stringify(data),{mode:0o600});}};store.save();
 let revokes=0,logout=0,clear=0,finalized=false;
 const account={status:'signed_in',syncStatus:'synced',epoch:1,workspaceKey:'account:fixture',session:{user,token:'synthetic-only'},origin:'https://example.test',settings:{},current:e=>e===account.epoch,close(){},saveSettings(){},vault:{async clear(){clear++;}},async signedInRequest(path){assert.equal(path,'agent-hosts/fixture-host');revokes++;return {ok:true};},async request(_origin,path){assert.equal(path,'auth/logout');logout++;return {ok:true};}};
 const api=new MacLifecycleAPI({root,account,getStore:()=>store,finalize(){finalized=true;}}),context={store,epoch:1,native:true};
 return {root,directory,store,account,api,context,counts:()=>({revokes,logout,clear,finalized})};
}
test('native export and reset require workspace binding; browser cannot choose filesystem destinations',async()=>{
 const f=fixture();try{await assert.rejects(f.api.handle('POST','/api/lifecycle/export',{destination:join(f.root,'archive')},{...f.context,native:false}),/Mac app/);assert.equal(existsSync(join(f.root,'archive')),false);f.account.epoch=2;await assert.rejects(f.api.handle('GET','/api/lifecycle/inventory',{},f.context),/Sign in/);}finally{rmSync(f.root,{recursive:true,force:true});}
});
test('confirmed cleanup waits for actual revocation/logout acknowledgements and preserves another account',async()=>{
 const f=fixture();try{const sibling=join(f.root,'accounts','other');mkdirSync(sibling);writeFileSync(join(sibling,'private.bin'),'synthetic sibling');const r=await f.api.handle('POST','/api/lifecycle/export',{destination:join(f.root,'desk.tormiearchive')},f.context);assert.equal(r.verified,true);const result=await f.api.handle('POST','/api/lifecycle/reset',{receipt:r.receipt},f.context);assert.equal(result.cleared,true);assert.equal(existsSync(f.directory),false);assert.equal(readFileSync(join(sibling,'private.bin'),'utf8'),'synthetic sibling');assert.deepEqual(f.counts(),{revokes:1,logout:1,clear:1,finalized:true});}finally{rmSync(f.root,{recursive:true,force:true});}
});
test('offline and failed logout retain local originals and do not claim reset',async()=>{
 const f=fixture();try{const r=await f.api.handle('POST','/api/lifecycle/export',{destination:join(f.root,'desk.tormiearchive')},f.context);f.account.syncStatus='offline';await assert.rejects(f.api.handle('POST','/api/lifecycle/reset',{receipt:r.receipt},f.context),/online/);assert.equal(f.counts().revokes,0);f.account.syncStatus='synced';f.account.request=async()=>({ok:false});await assert.rejects(f.api.handle('POST','/api/lifecycle/reset',{receipt:r.receipt},f.context),/not acknowledged/);assert(existsSync(join(f.directory,'workspace.json')));assert.equal(f.counts().clear,0);}finally{rmSync(f.root,{recursive:true,force:true});}
});
test('a later draft is automatically included in a fresh verified archive before cleanup',async()=>{
 const f=fixture();try{const r=await f.api.handle('POST','/api/lifecycle/export',{destination:join(f.root,'desk.tormiearchive')},f.context);f.store.data.clientDrafts={thought:{value:{text:'synthetic late draft'}}};f.store.save();const result=await f.api.handle('POST','/api/lifecycle/reset',{receipt:r.receipt},f.context);assert(result.archiveVerified);const {readdirSync}=await import('node:fs');const fresh=readdirSync(f.root).find(n=>n.includes('-latest-'));assert(fresh);assert(readFileSync(join(f.root,fresh,'files/workspace.json'),'utf8').includes('synthetic late draft'));}finally{rmSync(f.root,{recursive:true,force:true});}
});
test('native prepare keeps an unsent capture without creating a note or tool run',async()=>{
 const f=fixture();try{const value=await f.api.handle('POST','/api/lifecycle/prepare',{draft:{text:'Synthetic unsent thought',envelope:{recipient_agent_ids:[]}}},f.context);assert(value.kept);assert.equal(f.store.data.reinstallDraft.text,'Synthetic unsent thought');assert.equal(f.store.data.records.length,0);assert.equal(f.store.data.runs.length,0);}finally{rmSync(f.root,{recursive:true,force:true});}
});
test('example mode cannot export the shared data root or another account cache',async()=>{
 const f=fixture();try{f.account.status='demo';await assert.rejects(f.api.handle('POST','/api/lifecycle/export',{destination:join(f.root,'example-archive')},f.context),/Sign in/);assert.equal(existsSync(join(f.root,'example-archive')),false);}finally{rmSync(f.root,{recursive:true,force:true});}
});
