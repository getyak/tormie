import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {selectedImageParts} from '../../server/vision.mjs';

test('photo bytes are unavailable without the current explicit authorization',async()=>{
 let read=false;const result=await selectedImageParts({store:{asset(){read=true;throw Error()}},user:'synthetic',sources:[{assets:[{id:'x',mime_type:'image/png'}]}],authorized:false,config:{}});
 assert.equal(read,false);assert.deepEqual(result.parts,[]);
});
test('authorized current photos use bounded inline bytes and ignore access URLs',async t=>{
 const root=await mkdtemp(join(tmpdir(),'tormie-vision-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const bytes=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j6i8AAAAASUVORK5CYII=','base64');const file=join(root,'synthetic.png');await writeFile(file,bytes);
 const hash=createHash('sha256').update(bytes).digest('hex');let calls=0;
 const input={store:{asset(user,id){assert.equal(user,'owner');assert.equal(id,'owned');calls++;return {path:file,sha256:hash};}},user:'owner',sources:[{record_id:'exact-record',purpose:'attachment',viewing_asset:{id:'owned',sha256:hash,mime_type:'image/png',url:'https://never-fetch.invalid/private'}}],authorized:true,config:{ai:{enabled:true,vision:true}}};
 const result=await selectedImageParts(input);assert.equal(calls,1);assert.equal(result.references[0].record_id,'exact-record');assert.match(result.parts[0].image_url.url,/^data:image\/png;base64,/);assert.equal(JSON.stringify(result).includes('never-fetch'),false);
 await assert.rejects(()=>selectedImageParts({...input,config:{ai:{enabled:true}}}),/configured/);
 await writeFile(file,Buffer.from('tampered'));await assert.rejects(()=>selectedImageParts(input),/integrity/);
});

test('a normal historical reference is never included by an attachment-only photo consent',async t=>{
 const root=await mkdtemp(join(tmpdir(),'tormie-photo-consent-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const bytes=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j6i8AAAAASUVORK5CYII=','base64');const file=join(root,'new.png');await writeFile(file,bytes);const hash=createHash('sha256').update(bytes).digest('hex');
 const calls=[];const result=await selectedImageParts({store:{asset(user,id){calls.push(id);if(id==='historical-private')throw Error('Historical original must not be read');return {path:file,sha256:hash};}},user:'owner',authorized:true,config:{ai:{enabled:true,vision:true}},sources:[
  {record_id:'old-record',purpose:'reference',assets:[{id:'historical-private',mime_type:'image/png',sha256:hash}]},
  {record_id:'new-record',purpose:'attachment',viewing_asset:{id:'explicit-view-copy',mime_type:'image/png',sha256:hash},assets:[{id:'new-original',mime_type:'image/png',sha256:hash}]}]});
 assert.deepEqual(calls,['explicit-view-copy']);assert.deepEqual(result.references.map(source=>source.record_id),['new-record']);
});

test('one image preserves each independently authorized exact version without opening a reference',async t=>{
 const root=await mkdtemp(join(tmpdir(),'tormie-photo-versions-'));
 t.after(()=>rm(root,{recursive:true,force:true}));
 const bytes=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j6i8AAAAASUVORK5CYII=','base64');
 const path=join(root,'synthetic.png');await writeFile(path,bytes);
 const asset={id:'same-photo',mime_type:'image/png',sha256:createHash('sha256').update(bytes).digest('hex')};
 const anchor={record_id:'same-note',version:1,coordinate:'original_text'};
 const calls=[];
 const result=await selectedImageParts({store:{asset(_user,id){calls.push(id);return {...asset,path};}},
  user:'owner',authorized:true,config:{ai:{enabled:true,vision:true}},anchor,sources:[
   {...anchor,purpose:'reference',assets:[asset]},
   {...anchor,version:2,purpose:'attachment',viewing_asset:asset},
   {...anchor,version:3,purpose:'reference',assets:[asset]}
  ]});
 assert.deepEqual(calls,[asset.id]);
 assert.equal(result.parts.length,1);
 assert.deepEqual(result.references,[{record_id:anchor.record_id,version:1},{record_id:anchor.record_id,version:2}]);
});
