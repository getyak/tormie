import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer,request as httpRequest} from 'node:http';
import {createApplication} from '../../server/http.mjs';
import {configuration} from '../../server/config.mjs';
import {Store,sha} from '../../server/store.mjs';
import {deviceMetadata} from '../../server/session-devices.mjs';

async function fixture(t){
 const directory=mkdtempSync(join(tmpdir(),'tormie-devices-'));
 const app=createApplication({config:configuration({TORMIE_DATA_DIR:directory})});
 const server=createServer(app.handle);await new Promise(r=>server.listen(0,'127.0.0.1',r));
 t.after(async()=>{await new Promise(r=>server.close(r));await app.close();rmSync(directory,{recursive:true,force:true});});
 const request=async(path,{method='GET',body,token,owner,headers={}}={})=>{
  const response=await fetch(`http://127.0.0.1:${server.address().port}/api/v1${path}`,{method,headers:{...(body?{'Content-Type':'application/json'}:{}),...(token?{Authorization:'Bearer '+token}:{}),...(owner?{'X-Tormie-User-ID':owner}:{}),...headers},...(body?{body:JSON.stringify(body)}:{})});
  return {status:response.status,cache:response.headers.get('cache-control'),body:await response.json()};
 };
 const login=async(email='synthetic@example.invalid',register=false,headers={})=>{
  const result=await request('/auth/email/'+(register?'register':'login'),{method:'POST',body:{email,password:'synthetic-password',client:'native'},headers});
  assert.ok([200,201].includes(result.status));return result.body;
 };
 return {app,request,login,origin:`http://127.0.0.1:${server.address().port}`};
}

test('devices expose owned interactive sessions and successful sign-ins without credentials',async t=>{
 const {request,login}=await fixture(t);
 const first=await login(undefined,true,{'X-Tormie-Client':'macos'}),second=await login(undefined,false,{'X-Tormie-Client':'ios'});
 const result=await request('/auth/devices',{token:first.access_token,owner:first.user.id});
 assert.equal(result.status,200);assert.match(result.cache,/no-store/);assert.equal(result.body.user_id,first.user.id);
 assert.equal(result.body.devices.length,2);assert.equal(result.body.devices[0].current,true);assert.equal(result.body.devices[0].client,'macos');
 assert.equal(result.body.devices[1].client,'ios');assert.equal(result.body.devices[1].status,'online');
 assert.equal(result.body.recent_sign_ins.length,2);assert.equal(result.body.recent_sign_ins[0].sign_in_method,'email');
 const serialized=JSON.stringify(result.body);assert.ok(!serialized.includes(first.access_token));assert.ok(!serialized.includes('hash'));assert.ok(!serialized.includes('session_hash'));
 assert.equal((await request('/auth/devices')).status,401);
 const api=await request('/tokens',{method:'POST',token:first.access_token,body:{scopes:['records:read']}});
 assert.equal((await request('/auth/devices',{token:api.body.token})).status,403);
 assert.equal((await request('/auth/devices/'+result.body.devices[1].id,{method:'DELETE',token:api.body.token})).status,403);
});

test('remote sign-out is owner-scoped, retains history, and keeps the current device',async t=>{
 const {request,login}=await fixture(t);
 const first=await login(undefined,true),second=await login(),other=await login('other@example.invalid',true);
 const list=(await request('/auth/devices',{token:first.access_token})).body;
 const peer=list.devices.find(x=>!x.current),current=list.devices.find(x=>x.current);
 assert.equal((await request('/auth/devices/'+peer.id,{method:'DELETE',token:other.access_token})).status,404);
 assert.equal((await request('/auth/devices/'+current.id,{method:'DELETE',token:first.access_token})).status,409);
 assert.equal((await request('/auth/devices/'+peer.id,{method:'DELETE',token:first.access_token})).status,200);
 assert.equal((await request('/auth/devices/'+peer.id,{method:'DELETE',token:first.access_token})).status,200,'retry is harmless');
 assert.equal((await request('/auth/devices',{token:second.access_token})).status,401);
 const after=(await request('/auth/devices',{token:first.access_token})).body;
 assert.equal(after.devices.length,1);assert.equal(after.recent_sign_ins.find(x=>x.id===peer.id).status,'signed_out');
 assert.ok(after.recent_sign_ins.find(x=>x.id===peer.id).ended_at);
 const third=await login();
 assert.equal((await request('/auth/devices/sign-out-others',{method:'POST',token:first.access_token,body:{}})).body.revoked,1);
 assert.equal((await request('/auth/devices',{token:third.access_token})).status,401);
 assert.equal((await request('/auth/devices',{token:other.access_token})).status,200);
 assert.equal((await request('/auth/devices',{token:first.access_token,owner:other.user.id})).status,409);
});

test('refresh preserves device and original sign-in time; logout records the end',async t=>{
 const {request,login}=await fixture(t);const first=await login(undefined,true);
 const before=(await request('/auth/devices',{token:first.access_token})).body.devices[0];
 const refreshed=await request('/auth/refresh',{method:'POST',token:first.access_token,body:{client:'native'}});
 const next=refreshed.body.access_token;
 const after=(await request('/auth/devices',{token:next})).body;
 assert.equal(after.devices.length,1);assert.equal(after.devices[0].id,before.id);assert.equal(after.devices[0].created_at,before.created_at);assert.equal(after.recent_sign_ins.length,1);
 assert.equal((await request('/auth/devices',{token:first.access_token})).status,401);
 await request('/auth/logout',{method:'POST',token:next,body:{}});
 const later=await login();const history=(await request('/auth/devices',{token:later.access_token})).body.recent_sign_ins;
 assert.equal(history.find(x=>x.id===before.id).status,'signed_out');
});

test('legacy devices backfill once and presence, expiry and history use service time',t=>{
 const directory=mkdtempSync(join(tmpdir(),'tormie-device-migration-'));
 let store=new Store(directory);const user=store.createUser('legacy@example.invalid','synthetic-password');const token=store.issueSession(user.id);
 store.db.prepare('DELETE FROM session_devices').run();store.close();store=new Store(directory);
 t.after(()=>{store.close();rmSync(directory,{recursive:true,force:true});});
 let stamp=Date.now();store.sessionDevices.clock=()=>stamp;
 const first=store.sessionDevices.list(user.id,sha(token.token)).devices[0];
 assert.equal(first.status,'unknown');assert.equal(first.last_seen_at,null);assert.equal(first.client,'unknown');
 store.sessionDevices.touch(store.authenticate(token.token),deviceMetadata({'x-tormie-client':'macos'}));
 assert.equal(store.sessionDevices.list(user.id,sha(token.token)).devices[0].status,'online');
 stamp+=121000;assert.equal(store.sessionDevices.list(user.id,sha(token.token)).devices[0].status,'offline');
 store.close();store=new Store(directory);assert.equal(store.sessionDevices.list(user.id,sha(token.token)).devices[0].id,first.id);
 store.db.prepare('UPDATE sessions SET expires_at=? WHERE hash=?').run(new Date(Date.now()-1000).toISOString(),sha(token.token));
 const expired=store.sessionDevices.list(user.id,sha(token.token));assert.equal(expired.devices.length,0);assert.equal(expired.recent_sign_ins[0].status,'expired');
 store.db.prepare('UPDATE session_devices SET created_at=?').run('2020-01-01T00:00:00Z');
 assert.equal(store.sessionDevices.list(user.id,'none').recent_sign_ins.length,0);assert.equal(store.db.prepare('SELECT count(*) n FROM session_devices').get().n,0);
});

test('device hints remain bounded broad labels and history excludes API credentials',()=>{
 assert.deepEqual(deviceMetadata({'user-agent':'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/140.0.0.0 Safari/537.36'}),{client:'web',platform:'macOS',browser:'Chrome'});
 assert.equal(deviceMetadata({'x-tormie-client':'<script>private</script>','user-agent':'synthetic '+ 'x'.repeat(5000)}).client,'unknown');
 assert.equal(deviceMetadata({'x-tormie-client':'ipados'}).platform,'iPadOS');
});

test('a credential refresh admitted before remote sign-out cannot revive the revoked device',async t=>{
 const {app,request,login,origin}=await fixture(t);const owner=await login(undefined,true),peer=await login();
 const peerDevice=(await request('/auth/devices',{token:peer.access_token})).body.devices.find(item=>item.current);
 let admitted;const ready=new Promise(resolve=>admitted=resolve),authenticate=app.store.authenticate.bind(app.store);
 app.store.authenticate=token=>{const result=authenticate(token);if(token===peer.access_token)admitted();return result;};
 let pending;
 const completed=new Promise((resolve,reject)=>{
  pending=httpRequest(origin+'/api/v1/auth/refresh',{method:'POST',headers:{Authorization:'Bearer '+peer.access_token,'Content-Type':'application/json'}},response=>{response.resume();response.on('end',()=>resolve(response.statusCode));});
  pending.on('error',reject);pending.write('{"client":');
 });
 await ready;await request('/auth/devices/'+peerDevice.id,{method:'DELETE',token:owner.access_token});pending.end('"native"}');
 assert.equal(await completed,401);
 assert.equal((await request('/auth/devices',{token:owner.access_token})).body.devices.length,1);
});

test('Web session validation confirms only live, identical cookie profiles',async t=>{
 const {origin,login,app}=await fixture(t);
 const a=await login('first@example.invalid',true),b=await login('second@example.invalid',true);
 const read=(token,revision,extra={})=>fetch(origin+'/api/v1/auth/session',{headers:{
   cookie:'tormie_session='+token,...(revision?{'X-Tormie-If-Session':revision}:{}),...extra
 }});
 const first=await read(a.access_token);
 const payload=await first.text(),tag=sha(payload);
 assert.equal(JSON.parse(payload).user.id,a.user.id);
 const unchanged=await read(a.access_token,tag);
 assert.equal(unchanged.status,204);
 assert.equal(unchanged.headers.get('x-tormie-session-revision'),tag);
 assert.equal(unchanged.headers.get('cache-control'),'private, no-store');
 assert.equal(await unchanged.text(),'');
 assert.equal((await read(a.access_token,'0'.repeat(64))).status,200);
 const changed=await read(b.access_token,tag);
 assert.equal(changed.status,200);
 assert.equal((await changed.json()).user.id,b.user.id);
 assert.equal((await read(a.access_token,tag,{'X-Tormie-User-ID':b.user.id})).status,409);
 assert.equal((await read(a.access_token,tag,{authorization:'Bearer '+a.access_token})).status,200);
 app.store.revoke(a.access_token);
 const revoked=await read(a.access_token,tag);
 assert.equal(revoked.status,200);
 assert.deepEqual(await revoked.json(),{user:null});
});
