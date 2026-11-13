import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,symlinkSync,unlinkSync,rmSync}from'node:fs';
import{tmpdir}from'node:os';import{join}from'node:path';
import{authorizeToolPath}from'../path-guard.mjs';
test('a path replaced during asynchronous authorization is checked again and never binds an outside target',async t=>{
 const directory=mkdtempSync(join(tmpdir(),'tormie-approval-path-'));t.after(()=>rmSync(directory,{recursive:true,force:true}));
 const root=join(directory,'work'),outside=join(directory,'outside');mkdirSync(root);mkdirSync(outside);writeFileSync(join(root,'safe.txt'),'synthetic');writeFileSync(join(outside,'secret.txt'),'synthetic outside');const link=join(root,'alias');symlinkSync(join(root,'safe.txt'),link);
 const result=await authorizeToolPath({root,tool:'read',input:{path:link},skills:[],authorize:async()=>{unlinkSync(link);symlinkSync(join(outside,'secret.txt'),link);}});
 assert.ok(result.reason);assert.equal(result.path,undefined);
});
