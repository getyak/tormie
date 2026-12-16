import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { configuration } from '../../server/config.mjs';
import { createApplication } from '../../server/http.mjs';
import { personalAI } from '../../scripts/personal-ai.mjs';
import { phonePairing } from '../../server/phone-pairing.mjs';

const proof = () => randomBytes(32).toString('hex');
const origin = 'https://notes.example.test';
async function fixture(t, personal = true, fetchImpl) {
  const dir = mkdtempSync(join(tmpdir(),'tormie-pair-'));
  const config = configuration({ TORMIE_DATA_DIR: dir, TORMIE_PUBLIC_URL: origin, TORMIE_PERSONAL_SERVER: personal ? '1' : '0' });
  const app = createApplication({ config,fetchImpl });
  const server = createServer(app.handle);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { server.close(); await app.close(); rmSync(dir,{ recursive:true, force:true }); });
  const user = app.store.createUser('synthetic@example.test', proof());
  const token = app.store.issueSession(user.id).token;
  async function call(path, body, auth, extra = {}) {
    const res = await fetch('http://127.0.0.1:' + server.address().port + '/api/v1/' + path, {
      method: body ? 'POST' : 'GET', body: JSON.stringify(body),
      headers: { 'content-type':'application/json', ...(auth ? {authorization:'Bearer ' + auth} : {}), ...extra }
    });
    assert.match(res.headers.get('cache-control'),/no-store/);
    return { status:res.status, ...await res.json() };
  }
  return { store:app.store, user, token, call, config };
}
test('hosted service has no phone exchange', async t => {
  const {call,token} = await fixture(t,false);
  assert.equal((await call('config')).capabilities.phone_code_v1,undefined);
  assert.notEqual((await call('auth/phone/issue', {},token)).status,201);
});
test('personal service is closed, interactive and bound to issuer, owner and one phone', async t => {
  const {call,token,user,store} = await fixture(t);
  assert.equal((await call('config')).capabilities.phone_code_v1,true);
  assert.equal((await call('auth/email/register',{})).status,403);
  const issue = auth => call('auth/phone/issue', {},auth);
  assert.equal((await issue()).status,401);
  assert.equal((await issue(store.issueSession(user.id,{kind:'api'}).token)).status,403);
  assert.equal((await call('auth/phone/issue',{},token,{origin:'https://other.example.test'})).status,403);
  const a = await issue(token);
  assert.equal(a.server,origin);
  assert.match(a.image,/^data:image\/png;base64,/);
  const b = await issue(token);
  const redeem = (code, nonce = proof()) => call('auth/phone/redeem',{code,proof:nonce},null,{'x-tormie-client':'ios'});
  if (a.code !== b.code) assert.equal((await redeem(a.code)).status,400);
  const nonce = proof();
  const race = await Promise.all([redeem(b.code,nonce),redeem(b.code,nonce)]);
  assert.equal(race[0].status,200);
  assert.equal(race[0].access_token,race[1].access_token);
  assert.equal(race[0].user.id,user.id);
  assert.equal(race[0].session.realm,origin);
  assert.equal((await redeem(b.code)).status,400);
  assert.equal((await call('auth/phone/status',{id:b.id},token)).state,'connected');
  assert.equal((await call('auth/devices',undefined,token)).devices.filter(d=>d.client==='ios').length,1);
  await call('auth/phone/cancel',{code:b.code,proof:nonce});
  assert.equal((await call('auth/session',undefined,race[0].access_token)).user,null);
  const c = await issue(token);
  for (let i=0;i<5;i++) assert.equal((await redeem(c.code==='000000'?'111111':'000000')).status,400);
  assert.equal((await redeem(c.code)).status,400);
  const d = await issue(token);
  await call('auth/logout',{},token);
  assert.equal((await redeem(d.code)).status,400);
});
test('expired code cannot mint a session', async t => {
  const {store,token} = await fixture(t);
  let clock = Date.now();
  const pairing = phonePairing(store,origin,{now:()=>clock});
  const {code} = await pairing.issue(store.authenticate(token));
  clock += 120_000;
  assert.throws(()=>pairing.redeem({code,proof:proof()}, {},()=>{}),{code:'invalid_phone_code'});
  pairing.close();
});

test('a paired session can enable replies without re-pairing or implicitly granting data access',async t=>{
  const sent=[];
  const {store,user,token,call,config}=await fixture(t,true,async (url,options)=>{
    sent.push({url:String(url),auth:new Headers(options.headers).get('authorization'),model:JSON.parse(options.body).model});
    return Response.json({choices:[{message:{role:'assistant',content:'Synthetic reply.'},finish_reason:'stop'}]});
  });
  const ticket=await call('auth/phone/issue',{},token);
  const phone=await call('auth/phone/redeem',{code:ticket.code,proof:proof()},null,{'x-tormie-client':'ios'});
  const session=phone.access_token;
  assert.equal(phone.user.id,user.id);
  let preference;
  const secret=proof();
  const ai=personalAI({read:()=>preference,write:(_,v)=>{preference=v;},log:()=>{},interactive:true,
    dialog:()=>({provider:'deepseek',key:secret}),verify:async()=> 'ready',
    vault:{put:()=>true,get:()=>secret,remove:()=>true}});
  assert.equal((await call('config')).capabilities.ai,false);
  await ai.setup();
  ai.reload(config);
  const active=await call('config'), privacy=await call('privacy',undefined,session);
  assert.ok(!JSON.stringify([ticket,active,privacy,preference]).includes(secret));
  assert.equal(active.capabilities.ai,true);
  assert.equal(privacy.disclosure.ai.model,'deepseek-flash');
  assert.equal(privacy.ai_processing,false);
  const send=()=>call('messages',{text:'Synthetic question.'},session,{'idempotency-key':proof()});
  assert.equal((await send()).status,403);
  assert.equal(sent.length,0);
  store.privacy.update(user.id,{ai_processing:true,voice_transcription:false,disclosure_version:privacy.disclosure.version});
  const response=await send();
  assert.equal(response.status,201);
  for(let i=0;i<100 && sent.length===0;i++) await new Promise(resolve=>setTimeout(resolve,25));
  assert.equal(sent.length,1);
  assert.equal(sent[0].url,'https://api.deepseek.com/chat/completions');
  assert.equal(sent[0].model,'deepseek-flash');
  assert.ok(sent[0].auth==='Bearer '+secret);
  await ai.setup('off');
  ai.reload(config);
  assert.equal((await call('config')).capabilities.ai,false);
  assert.equal((await call('privacy',undefined,session)).ai_processing,false);
});
