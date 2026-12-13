// Synthetic HTTP uploads and live model requests only. Never open a user database.
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID,randomInt} from 'node:crypto';
import {createServer} from 'node:http';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import {configuration,environment} from '../server/config.mjs';
import {createApplication} from '../server/http.mjs';

const env=process.env;
assert.equal(env.TORMIE_EVAL_LIVE,'1');
const key=env.TORMIE_OPENAI_API_KEY||environment().OPENAI_API_KEY;
assert.ok(key && env.TORMIE_EVAL_DSH_BIN);
const dir=await mkdtemp(join(tmpdir(),'tormie-sol-eval-'));
let app,server;
const wire=[];
// Use paths so the same pixels render on Linux hosts without installed fonts.
function digits(code){
  const segments=['M12 0H80','M88 8V75','M88 91V158','M80 166H12','M4 158V91','M4 75V8','M12 83H80'];
  const shapes=['012345','12','01346','01236','1256','02356','023456','012','0123456','012356'];
  return [...code].map((d,i)=>`<path transform="translate(${96+i*124} 216)" stroke="black" stroke-width="13" stroke-linecap="round" d="${[...shapes[d]].map(n=>segments[n]).join(' ')}"/>`).join('');
}
try{
  const config=configuration({TORMIE_DATA_DIR:dir,TORMIE_AI_PROVIDER:'deepseek',
    DEEPSEEK_API_KEY:'disabled',TORMIE_CHAT_SOL:'1',TORMIE_OPENAI_API_KEY:key,
    TORMIE_DSH_NODE:env.TORMIE_EVAL_DSH_NODE,TORMIE_DSH_BIN:env.TORMIE_EVAL_DSH_BIN,
    TORMIE_DSH_SCRATCH:env.TORMIE_EVAL_DSH_ARTIFACT,TORMIE_AI_TIMEOUT_MS:'120000'});
  app=createApplication({config,fetchImpl:async(url,options)=>{
    assert.equal(String(url),'https://api.openai.com/v1/responses');
    const body=JSON.parse(options.body);
    assert.equal(body.model,'gpt-6.2-sol');
    const images=body.input.flatMap(m=>Array.isArray(m.content)?m.content:[]).filter(b=>b.type==='input_image').length;
    wire.push(images);
    const response=await fetch(url,options);
    const error=response.ok?null:(await response.clone().json().catch(()=>null))?.error;
    console.log({model:body.model,images,status:response.status,code:error?.code,param:error?.param});
    return response;
  }});
  server=createServer(app.handle);
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const user=app.store.createUser('sol@example.invalid',randomUUID()).id;
  const token=app.store.issueSession(user).token;
  async function request(path,body,method=body?'POST':'GET'){
    const binary=Buffer.isBuffer(body);
    const response=await fetch('http://127.0.0.1:'+server.address().port+'/api/v1'+path,{
      method,headers:{Authorization:'Bearer '+token,'Content-Type':binary?'image/png':'application/json',
        ...(binary?{'X-Filename':'synthetic.png'}:{}),'Idempotency-Key':randomUUID(),'X-Tormie-Chat-Tools':'1'},
      body:binary?body:body&&JSON.stringify(body)});
    assert.ok(response.ok,path+' HTTP '+response.status);
    return response.json();
  }
  const privacy=await request('/privacy');
  assert.equal(privacy.user_id,user);
  assert.equal(privacy.chat_model,'gpt-6.2-sol');
  await request('/privacy',{ai_processing:true,voice_transcription:false,disclosure_version:privacy.disclosure.version},'PUT');
  async function send(input){
    const {run}=await request('/messages',input);
    for(let i=0;i<500;i++){
      const {run:r}=await request('/runs/'+run.id);
      if(r.status==='complete'){
        console.log({answer:r.partial_text.slice(0,90),tools:r.tool_requests?.map(t=>t.tool),input:r.metrics.prompt_tokens,output:r.metrics.completion_tokens});
        return r;
      }
      assert.ok(['pending','running'].includes(r.status),r.error?.code??r.status);
      await new Promise(resolve=>setTimeout(resolve,300));
    }
    throw Error('Timeout');
  }
  const samples=[];
  for(const onDemand of [false,true]){
    const code=String(randomInt(100000,1000000));
    const color=['blue','red','green'][randomInt(3)];
    const image=await sharp(Buffer.from(`<svg width="900" height="420" xmlns="http://www.w3.org/2000/svg"><rect width="900" height="420" fill="white"/><circle cx="450" cy="105" r="80" fill="${color}"/>${digits(code)}</svg>`)).png().toBuffer();
    const {asset}=await request('/assets',image);
    const {record}=await request('/records',{kind:'image',text:'Synthetic image',assets:[{id:asset.id}],
      meta:{viewing_copy:{asset_id:asset.id,source_asset_id:asset.id,derived:true}}});
    samples.push({code,record});
    const offset=wire.length;
    const r=await send({text:'请仔细读取这次新附上的图片。'+(onDemand?'请调用 tormie_read_images 查看本次附件。':'')+'仅输出图片中的六位数字和圆形颜色的英文单词。',
      ...(onDemand?{image_tools:true}:{analyze_images:true}),sources:[{record_id:record.id,version:1,purpose:'attachment'}]});
    assert.equal(wire[offset],onDemand?0:1);
    if(onDemand)assert.ok(r.tool_requests.some(t=>t.tool==='tormie_read_images'));
    assert.equal(r.metrics.vision_images,1);
    assert.ok(r.partial_text.includes(code)&&r.partial_text.toLowerCase().includes(color),'Expected '+code+' '+color);
    console.log(onDemand?'On demand passed':'Direct passed',code,color);
  }
  const [note,attachment]=samples;
  const combined=await send({text:'对比这条笔记里的图片和当前附件的图片。在一次读图调用中查看这两张图。先输出笔记里的六位数字，再输出附件的六位数字，空格分隔。',
    image_tools:true,card_context:{record_id:note.record.id,version:1,force_new_conversation:true},
    sources:[{record_id:attachment.record.id,version:1,purpose:'attachment'}]});
  assert.equal(combined.metrics.vision_images,2);
  assert.deepEqual(combined.partial_text.replace(/\]\(#tormie-source\/[^)]+\)/g,']').match(/\d{6}/g),[note.code,attachment.code]);
  console.log('Note and attachment passed');
}finally{
  if(server)await new Promise(resolve=>server.close(resolve));
  await app?.close();
  await rm(dir,{recursive:true,force:true});
}
