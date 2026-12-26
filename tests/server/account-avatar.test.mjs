import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'node:http';
import sharp from 'sharp';
import {createApplication} from '../../server/http.mjs';
import {configuration} from '../../server/config.mjs';

test('two sessions share an avatar, including removal, without granting another account access',async t=>{
  const directory=mkdtempSync(join(tmpdir(),'tormie-avatar-'));
  const app=createApplication({config:configuration({TORMIE_DATA_DIR:directory,TORMIE_AI_PROVIDER:'none'}),startBackgroundWork:false});
  const server=createServer(app.handle);
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{
    await new Promise(resolve=>server.close(resolve));
    await app.close();
    rmSync(directory,{recursive:true,force:true});
  });
  const user=app.store.createUser('synthetic-avatar@example.invalid','synthetic-password').id;
  const other=app.store.createUser('synthetic-other@example.invalid','synthetic-password').id;
  const session=(id,kind)=>app.store.issueSession(id,{kind}).token;
  const web=session(user),mac=session(user);
  async function avatar(token,body,status=200){
    const response=await fetch(`http://127.0.0.1:${server.address().port}/api/v1/account/avatar`,{
      method:body?'PUT':'GET',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)
    });
    const result=await response.json();
    assert.equal(response.status,status,result.error?.message);
    return result;
  }
  const bytes=await sharp({create:{width:320,height:320,channels:3,background:'red'}}).jpeg().toBuffer();
  const input={photo:'data:image/jpeg;base64,'+bytes.toString('base64'),tone:'lake',revision:0};
  await avatar(web,{...input,photo:'data:image/jpeg;base64,YmFk'},400);
  await avatar(web,{...input,tone:'other'},400);
  await avatar(null,undefined,401);
  await avatar(session(user,'api'),undefined,403);
  const saved=await avatar(web,input);
  assert.equal(saved.revision,1);
  assert.deepEqual(await avatar(web,input),saved);
  assert.deepEqual(await avatar(mac),{...input,user_id:user,revision:1});
  assert.deepEqual(await avatar(session(other)),{user_id:other,revision:0,photo:'',tone:'sage'});
  await avatar(mac,{...input,photo:'',revision:1});
  await avatar(web,input,409);
  assert.deepEqual(await avatar(web),{user_id:user,revision:2,photo:'',tone:'lake'});
});
