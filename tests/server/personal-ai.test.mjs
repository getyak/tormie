import assert from 'node:assert/strict';
import test from 'node:test';
import { personalAI, verifyProvider } from '../../scripts/personal-ai.mjs';
import { configuration } from '../../server/config.mjs';

const key = 'synthetic-key-example';
function fixture(options = {}) {
  const secrets = new Map(), messages = [], files = new Map(), choices = [], issues = [];
  const ai = personalAI({
    read: name => files.get(name), write: (name,value) => files.set(name,value),
    interactive:true, log: value=>messages.push(value),
    dialog: (provider,issue)=>{issues.push(issue);return choices.shift();},
    verify: async (_provider,input)=>input===key ? 'ready' : 'invalid',
    vault: {put:(id,value)=>secrets.set(id,value),get:id=>secrets.get(id),remove:id=>secrets.delete(id)},
    ...options
  });
  return {ai,choices,files,messages,issues,secrets};
}
test('fresh Mac offers setup once, headless runs never prompt and pairing remembers a skip', async ()=>{
  const {ai,choices,issues,files}=fixture();
  choices.push({skip:true});
  await ai.setup();
  await ai.setup();
  assert.deepEqual(issues,['']);
  assert.deepEqual(JSON.parse(files.get('ai.json')),{provider:'none'});
  const headless=fixture({interactive:false});
  await headless.ai.setup();
  assert.deepEqual(headless.issues,[]);
  assert.equal(headless.files.size,0);
  assert.match(headless.messages[0],/self-host.mjs ai/);
});
test('validation uses only provider metadata, controlled origins and no redirects', async ()=>{
  const calls=[];
  const check = async (url,init)=>{
    calls.push([url,init.redirect,init.body,init.headers.authorization]);
    return Response.json({data:url.endsWith('models')?[{id:'deepseek-flash'}]:{label:'synthetic'}});
  };
  assert.equal(await verifyProvider('deepseek',key,check),'ready');
  assert.equal(await verifyProvider('openrouter',key,check),'ready');
  assert.equal(await verifyProvider('untrusted',key,check),'invalid');
  assert.equal(await verifyProvider('deepseek',key+'\ncommand',check),'invalid');
  assert.deepEqual(calls,['https://api.deepseek.com/models','https://openrouter.ai/api/v1/key'].map(url=>[url,'error',undefined,'Bearer '+key]));
  assert.equal(await verifyProvider('deepseek',key,()=>Response.json({data:[]})),'unavailable');
  assert.equal(await verifyProvider('deepseek',key,()=>new Response('',{status:401})),'invalid');
  assert.equal(await verifyProvider('openrouter',key,()=>{throw new Error(key); }),'network');
});
test('retry, replace and disable update a live provider without leaking a key into files or logs',async ()=>{
  const {ai,choices,files,secrets,messages,issues}=fixture();
  const config=configuration({}), library=config.ai;
  ai.reload(config);
  assert.equal(library.enabled,false);
  choices.push({provider:'deepseek',key:'synthetic-rejected'},{provider:'deepseek',key});
  assert.equal(await ai.setup(),true);
  ai.reload(config);
  assert.deepEqual(issues,['','invalid']);
  assert.equal(library.enabled,true);
  assert.equal(library.key,key);
  assert.equal(library.model,'deepseek-flash');
  const previous=files.get('ai.json');
  choices.push({provider:'openrouter',key:'invalid'},{skip:true});
  await ai.setup('configure');
  assert.equal(files.get('ai.json'),previous);
  choices.push({provider:'openrouter',key});
  await ai.setup('configure');
  ai.reload(config);
  assert.equal(library.model,'deepseek/deepseek-v4-flash');
  assert.equal(library.base_url,'https://openrouter.ai/api/v1');
  assert.equal(secrets.size,1);
  assert.ok(!JSON.stringify([messages,...files]).includes(key));
  await ai.setup('off');
  ai.reload(config);
  assert.equal(secrets.size,0);
  assert.deepEqual(library,configuration({}).ai);
});
test('missing Keychain entry or interrupted writes fail closed',async ()=>{
  const f=fixture({write:()=>{throw new Error('disk');}});
  f.choices.push({provider:'deepseek',key});
  await assert.rejects(f.ai.setup(),/preferences/);
  assert.equal(f.secrets.size,0);
  const g=fixture();
  g.choices.push({provider:'deepseek',key});
  await g.ai.setup();
  g.secrets.clear();
  const config=configuration({});
  g.ai.reload(config);
  assert.equal(config.ai.enabled,false);
  assert.match(g.messages.at(-1),/Keychain unavailable/);
});
