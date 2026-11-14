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
