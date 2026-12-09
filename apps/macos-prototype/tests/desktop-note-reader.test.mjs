import test from 'node:test';
import assert from 'node:assert/strict';
import {createMacNoteReader} from '../web/host-adapters.mjs';

test('Mac cached reads keep scope and revision and never mask account rejection',async t=>{
 const identity={origin:'https://synthetic.example.invalid',userId:crypto.randomUUID(),generation:1,workspaceKey:'synthetic'},original=globalThis.fetch,calls=[];t.after(()=>globalThis.fetch=original);
 let revision=3;globalThis.fetch=async(path,options)=>{calls.push({path,headers:options.headers});return Response.json({revision,records:[{id:'synthetic',text:'Cached original',createdAt:'2026-11-14T00:00:00Z'}],nextOffset:60,total:61});};
 let status=503;const read=createMacNoteReader({getIdentity:()=>identity,request:async()=>{throw Object.assign(Error('Synthetic offline'),{status});}});
 const first=await read({tag:'#中文',query:'original'});assert.equal(first.cached,true);assert.equal(first.tag_scope,'#中文');assert.equal(new URL('http://local'+calls[0].path).searchParams.get('tag'),'#中文');assert.equal(calls[0].headers['X-Tormie-Workspace'],'synthetic');
 await read({tag:'#中文',query:'original',cursor:first.next_cursor});revision++;await assert.rejects(read({tag:'#中文',query:'original',cursor:first.next_cursor}),{status:409});
 for(const denied of [401,403,409]){status=denied;const before=calls.length;await assert.rejects(read({}),{status:denied});assert.equal(calls.length,before);}
});


test('Mac date reads verify remote scope and bind fallback cursors to dates',async t=>{
 const identity={origin:'https://synthetic.example.invalid',userId:crypto.randomUUID(),generation:1,workspaceKey:'synthetic-date'};
 const original=globalThis.fetch;t.after(()=>globalThis.fetch=original);
 const from='2026-10-30T00:00:00.000Z',before='2026-10-31T00:00:00.000Z';let remotePath;
 globalThis.fetch=async path=>{
  const params=new URL(path,'http://localhost').searchParams;
  assert.equal(params.get('captured_from'),from);assert.equal(params.get('captured_before'),before);assert.equal(params.has('match'),false);assert.equal(params.has('search_order'),false);
  return Response.json({revision:3,records:[{id:'synthetic-local',captured_at:from,createdAt:'2026-11-10T00:00:00Z'}],nextOffset:1,total:2,capture_scope:{from,before}});
 };
 const read=createMacNoteReader({getIdentity:()=>identity,request:async path=>{remotePath=path;return {records:[{id:'unverified-remote'}]};}});
 const result=await read({from,before});assert.equal(result.cached,true);
 assert.deepEqual(result.records.map(note=>note.id),['synthetic-local']);assert.equal(result.records[0].captured_at,from);
 assert.equal(new URL(remotePath,'http://localhost').searchParams.has('match'),false);
 await assert.rejects(read({from:'2026-10-29T00:00:00.000Z',before,cursor:result.next_cursor}),error=>error.status===409);
});

test('Mac oldest reads require order confirmation and bind device cursors to order',async t=>{
 const identity={origin:'https://synthetic.example.invalid',userId:crypto.randomUUID(),generation:1,workspaceKey:'synthetic-order'};
 const original=globalThis.fetch;t.after(()=>globalThis.fetch=original);let remotePath;const localCalls=[];
 globalThis.fetch=async path=>{localCalls.push(path);assert.equal(new URL(path,'http://local').searchParams.get('sort'),'oldest');return Response.json({records:[{id:'first'}],sort_scope:'oldest',revision:1,nextOffset:60,total:61});};
 const read=createMacNoteReader({getIdentity:()=>identity,request:async path=>{remotePath=path;return {records:[{id:'unverified'}]};}});
 const first=await read({sort:'oldest'});assert.equal(first.cached,true);assert.equal(first.sort_scope,'oldest');assert.equal(new URL(remotePath,'http://local').searchParams.get('sort'),'oldest');
 await read({sort:'oldest',cursor:first.next_cursor});assert.equal(localCalls.length,2);
 await assert.rejects(read({cursor:first.next_cursor}),{status:409});
});

test('Mac notes pass a confirmed revision only on a remote first-page read', async () => {
 const identity={origin:'https://synthetic.example.invalid',userId:crypto.randomUUID(),generation:1,workspaceKey:'synthetic-revision'};
 const revision='e'.repeat(64), calls=[];
 const read=createMacNoteReader({getIdentity:()=>identity,request:async path=>{
  const params=new URL(path,'http://localhost').searchParams;
  calls.push(params);
  return params.has('if_revision') ? {unchanged:true,notes_revision:revision,sort_scope:'newest'}
   : {records:[{id:'synthetic'}],notes_revision:revision,sort_scope:'newest'};
 }});
 assert.equal((await read({query:'approval',knownRevision:revision})).unchanged,true);
 assert.equal(calls[0].get('if_revision'),revision);
 assert.equal(calls[0].get('q'),'approval');
 assert.equal(calls[0].get('search_order'),'exact_first');
 assert.equal((await read({query:'approval',cursor:'next',knownRevision:revision})).records.length,1);
 assert.equal(calls[1].has('if_revision'),false);
 assert.equal(calls[1].get('cursor'),'next');
});
