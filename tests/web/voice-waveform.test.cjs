'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {workspace}=require('./helpers/workspace.cjs');
const {randomUUID}=require('node:crypto');

test('T-06 no speech is distinct from connection failure and appears only for the failed job',async()=>{
 const {voiceStateLabel}=await import('../../apps/web/voice-player.mjs');
 const job={status:'failed',asset_ids:['a'],error:{code:'voice_no_speech',message:'Synthetic private provider output'}};
 assert.equal(voiceStateLabel(job),'No clear speech detected. Recording saved.');
 assert.equal(voiceStateLabel({...job,asset_ids:['a','b']}),'One recording had no clear speech. Originals saved.');
 assert.equal(voiceStateLabel({...job,error:{code:'transcription_failed'}}),'Transcription did not finish.');
 assert.equal(voiceStateLabel({...job,status:'complete'}),'');
});

async function player(t,duration=120){
 const {page}=await workspace(t,{count:0});
 await page.evaluate(async duration=>{
  const {createVoicePlayer}=await import('/voice-player.mjs');
  window.voiceCalls=[];window.mediaLoads=0;window.mediaPlays=0;
  const audio=document.createElement('audio');audio.load=()=>{mediaLoads++;};audio.play=async()=>{mediaPlays++;};
  Object.defineProperty(audio,'duration',{get:()=>duration});
  window.player=createVoicePlayer({asset:{id:'10000000-0000-4000-8000-000000000001'},audio,request:async path=>{voiceCalls.push(path);return {waveform:{schema_version:1,status:'complete',duration_seconds:duration,start_seconds:0,end_seconds:duration,peaks:[0,.8,0,.4],rms:[0,.4,0,.2]}};},loadAudio:async()=>{mediaLoads++;return null;}});
  const mount=document.createElement('section');mount.style='position:fixed;bottom:20px;left:260px;width:480px;background:white;z-index:10000';document.body.append(mount);mount.append(player.element);window.voiceAudio=audio;
 },duration);
 return page;
}
test('waveform hover previews time without original media loading; click and keyboard seek then play',async t=>{
 const page=await player(t),slider=page.getByRole('slider',{name:'Audio position',exact:true});
 await slider.hover({position:{x:100,y:20}});assert.equal(await page.evaluate(()=>mediaLoads),0);
 await slider.click({position:{x:100,y:20}});assert.ok(await page.evaluate(()=>mediaPlays)>0);
 await slider.focus();await slider.press('End');assert.equal(await page.evaluate(()=>voiceAudio.currentTime),120);
 await slider.press('ArrowLeft');assert.equal(await page.evaluate(()=>voiceAudio.currentTime),115);
});
test('vertical touch and cancelled horizontal gestures never load, seek or play audio',async t=>{
 const page=await player(t);const result=await page.evaluate(()=>{
  const node=player.element.querySelector('[role=slider]');
  const send=(type,x,y)=>node.dispatchEvent(new PointerEvent(type,{bubbles:true,pointerType:'touch',pointerId:7,clientX:x,clientY:y,button:0}));
  send('pointerdown',20,20);send('pointermove',23,65);send('pointerup',23,65);
  send('pointerdown',20,20);send('pointermove',110,22);send('pointercancel',110,22);
  return {loads:mediaLoads,plays:mediaPlays,time:voiceAudio.currentTime};
 });assert.deepEqual(result,{loads:0,plays:0,time:0});
});
test('shipping Web shows caption and attached derived words before original audio and keeps same node on same-version progress',async t=>{
 const f=await workspace(t,{count:1}),{page,records,user}=f;
 const asset={id:randomUUID(),mime_type:'audio/wav',filename:'Synthetic.wav'};
 records[0]={...records[0],kind:'audio',text:'Synthetic typed caption.',assets:[asset],meta:{text_layer:'original_text',transcript:{text:'Synthetic derived spoken words.',derived:true}},voice_processing:{id:randomUUID(),status:'queued',updated_at:'2026-11-11T01:00:00Z'}};
 await page.locator('#refreshButton').evaluate(node=>node.click());
 const card=page.locator('[data-record]').first();await card.getByText('Synthetic derived spoken words.',{exact:true}).waitFor();
 await card.locator('audio').evaluate(node=>window.retainedVoice=node);
 assert.equal(await card.evaluate(node=>node.textContent.indexOf('Synthetic typed caption.')<node.textContent.indexOf('Synthetic derived spoken words.')),true);
 records[0].voice_processing={...records[0].voice_processing,status:'processing',updated_at:'2026-11-11T01:00:01Z'};
 await page.locator('#refreshButton').evaluate(node=>node.click());await card.getByText('Transcribing…',{exact:true}).waitFor();
 assert.equal(await card.locator('audio').evaluate(node=>node===window.retainedVoice),true);
 assert.equal(f.calls.filter(c=>c.endpoint.includes('/transcription')).length,0,'reading never admits ASR');
});
test('saved-first transcription journals admission and reuses its key after a lost acknowledgement',async t=>{
 const {page}=await workspace(t,{count:0});const result=await page.evaluate(async()=>{
  const {WorkspaceDelivery}=await import('/workspace-delivery.mjs');const {WorkspaceDrafts}=await import('/workspace-drafts.mjs');
  const identity={origin:location.origin,userId:'10000000-0000-4000-8000-000000000001',generation:1},drafts=new WorkspaceDrafts({getIdentity:()=>identity});
  const calls=[];let fail=true;const asset={id:crypto.randomUUID(),sha256:'',size_bytes:4,mime_type:'audio/wav'};
  asset.sha256=[...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode('tone')))].map(n=>n.toString(16).padStart(2,'0')).join('');
  let record;const request=async(path,options)=>{calls.push({path,key:options.idempotencyKey,body:options.body instanceof Blob?null:options.body});if(path==='/assets')return {asset};if(path==='/records')return {record:record={...options.body,version:1,user_id:identity.userId}};if(path.endsWith('/transcription')){if(fail){fail=false;throw new Error('Synthetic lost acknowledgement');}return {record,job:{id:crypto.randomUUID(),status:'queued'}};}throw new Error('Unexpected processing');};
  const first=WorkspaceDelivery({drafts,getIdentity:()=>identity,request});await first.enqueueRecord({body:{id:crypto.randomUUID(),text:'Synthetic caption',kind:'audio'},media:[{blob:new Blob(['tone'],{type:'audio/wav'}),filename:'Synthetic.wav',mime:'audio/wav',transcriptionRequested:true}]});await first.flush();const retained=await first.list();first.dispose();
  const second=WorkspaceDelivery({drafts,getIdentity:()=>identity,request});await second.flush();const remaining=await second.list();second.dispose();await drafts.close();return {calls,assetID:asset.id,retained:retained.length,remaining:remaining.length};
 });
 assert.equal(result.retained,1);assert.equal(result.remaining,0);assert.deepEqual(result.calls.map(c=>c.path.split('/').at(-1)),['assets','records','transcription','transcription']);assert.equal(result.calls[2].key,result.calls[3].key);assert.deepEqual(result.calls[2].body,{expected_version:1,asset_ids:[result.assetID]});
});
test('attached transcript correction changes only its derived words with the exact expected version',async t=>{
 const {page}=await workspace(t,{count:0,hasTouch:true});await page.evaluate(async()=>{
  const {createVoiceRecords,voiceRecordMarkup}=await import('/voice-player.mjs');
  window.captionRecords=[{id:crypto.randomUUID(),version:4,text:'Synthetic typed caption.',kind:'audio',meta:{text_layer:'original_text',transcript:{text:'Synthetic misheard words.',derived:true}},assets:[{id:crypto.randomUUID(),mime_type:'audio/wav'}]}];window.correctionCalls=[];
  const request=async(path,options)=>{correctionCalls.push({path,...options});return {record:{...captionRecords[0],version:5,meta:{...captionRecords[0].meta,transcript:{text:options.body.transcript_text,derived:true,edited:true}}}};};
  const host=document.createElement('section');host.style='position:fixed;bottom:20px;left:260px;width:480px;background:white;z-index:10000';document.body.append(host);host.innerHTML=voiceRecordMarkup(captionRecords[0]);window.captionVoice=createVoiceRecords({request,getIdentity:()=>({id:'synthetic'}),capabilities:{voice_jobs:true},loadAudio:async()=>null});captionVoice.sync(host,captionRecords);
 });
 const options=page.getByRole('button',{name:'Audio options',exact:true});await options.focus();await options.press('Enter');await page.waitForFunction(()=>document.querySelector('.voice-options>summary').getAttribute('aria-expanded')==='true');await options.press('Escape');await page.waitForFunction(()=>document.querySelector('.voice-options>summary').getAttribute('aria-expanded')==='false');await options.tap();await page.getByRole('button',{name:'Edit transcript',exact:true}).click();await page.getByRole('textbox',{name:'Transcript text',exact:true}).fill('Synthetic corrected words.');await page.getByRole('button',{name:'Save transcript',exact:true}).click();
 assert.deepEqual(await page.evaluate(()=>({body:correctionCalls[0].body,text:captionRecords[0].text,transcript:captionRecords[0].meta.transcript.text})),{body:{expected_version:4,transcript_text:'Synthetic corrected words.'},text:'Synthetic typed caption.',transcript:'Synthetic corrected words.'});
});
test('late waveform capability enables the retained player without loading the original',async t=>{
 const {page}=await workspace(t,{count:0});await page.evaluate(async()=>{
  const {createVoiceRecords,voiceRecordMarkup}=await import('/voice-player.mjs');let capabilities={};window.lateCalls=[];const records=[{id:crypto.randomUUID(),version:1,text:'Synthetic',assets:[{id:crypto.randomUUID(),mime_type:'audio/wav'}]}];const host=document.createElement('section');host.style='position:fixed;bottom:20px;left:260px;width:480px;z-index:10000';document.body.append(host);host.innerHTML=voiceRecordMarkup(records[0]);const view=createVoiceRecords({request:async path=>{lateCalls.push(path);return {waveform:{schema_version:1,status:'complete',duration_seconds:10,start_seconds:0,end_seconds:10,peaks:[0,.5,0],rms:[0,.2,0]}};},getIdentity:()=>({id:'synthetic'}),capabilities:()=>capabilities,loadAudio:async()=>{throw new Error('Original must stay unloaded');}});view.sync(host,records);window.lateRetained=host.querySelector('audio');capabilities={voice_waveforms:true};view.sync(host,records);
 });await page.waitForFunction(()=>document.querySelector('[data-voice-slot] [role=slider]')?.dataset.waveform==='complete');assert.equal(await page.evaluate(()=>lateRetained===document.querySelector('[data-voice-slot] audio')),true);assert.equal(await page.evaluate(()=>lateCalls.length),1);
});
test('one waveform maps clicks and drags to the full duration at the same width',async t=>{
 let timelineWidth;
 for(const duration of [60,300,600]) {
  await t.test(duration+' seconds',async t=>{
   const page=await player(t,duration);
   const slider=page.getByRole('slider',{name:'Audio position',exact:true});
   await page.waitForFunction(()=>player.element.querySelector('[role=slider]').dataset.waveform==='complete');
   assert.equal(await page.locator('.voice-zoom').count(),0);
   const box=await slider.boundingBox();
   timelineWidth??=box.width;
   assert.equal(box.width,timelineWidth);
   // WebKit emits integer pointer coordinates. At ten minutes one pixel can span two seconds.
   const x=fraction=>Math.round(box.x+box.width*fraction);
   const expected=fraction=>(x(fraction)-box.x)/box.width*duration;
   const y=box.y+box.height/2;

   await page.mouse.move(x(.1),y);
   const hoverPercent=await slider.locator('.voice-hoverhead').evaluate(node=>parseFloat(node.style.left));
   assert.ok(Math.abs(hoverPercent-10)<.2);
   assert.equal(await page.evaluate(()=>mediaLoads),0);
   await page.mouse.click(x(.1),y);
   await page.waitForFunction(()=>mediaPlays===1);
   assert.ok(Math.abs(await page.evaluate(()=>voiceAudio.currentTime)-expected(.1))<.05);
   assert.equal((await slider.boundingBox()).width,timelineWidth);

   await page.mouse.move(x(.2),y);
   await page.mouse.down();
   await page.mouse.move(x(.5),y);
   assert.equal(await page.evaluate(()=>mediaPlays),1);
   assert.equal(await slider.locator('output').isVisible(),true);
   await page.mouse.up();
   await page.waitForFunction(()=>mediaPlays===2);
   assert.ok(Math.abs(await page.evaluate(()=>voiceAudio.currentTime)-expected(.5))<.05);
   assert.equal((await slider.boundingBox()).width,timelineWidth);
  });
 }
});
test('starting another real synthetic audio player pauses the previous card',async t=>{
 const {page}=await workspace(t,{count:0});await page.evaluate(async()=>{
  const {createVoicePlayer}=await import('/voice-player.mjs');const buffer=new ArrayBuffer(44+16000*6),v=new DataView(buffer),word=(offset,text)=>[...text].forEach((c,i)=>v.setUint8(offset+i,c.charCodeAt(0)));word(0,'RIFF');v.setUint32(4,buffer.byteLength-8,true);word(8,'WAVEfmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);v.setUint32(24,8000,true);v.setUint32(28,16000,true);v.setUint16(32,2,true);v.setUint16(34,16,true);word(36,'data');v.setUint32(40,buffer.byteLength-44,true);const mount=document.createElement('section');mount.style='position:fixed;bottom:20px;left:260px;width:480px;background:white;z-index:10000';document.body.append(mount);window.realPlayers=[0,1].map(i=>{const value=createVoicePlayer({asset:{id:'synthetic-'+i},observe:false,request:async()=>({waveform:{schema_version:1,status:'complete',duration_seconds:6,start_seconds:0,end_seconds:6,peaks:[0,.5,0],rms:[0,.2,0]}}),loadAudio:async()=>URL.createObjectURL(new Blob([buffer],{type:'audio/wav'}))});mount.append(value.element);return value;});
 });const buttons=page.getByRole('button',{name:'Play original audio',exact:true});await buttons.first().click();await page.waitForFunction(()=>!realPlayers[0].audio.paused);await page.locator('.voice-player').nth(1).getByRole('button',{name:'Play original audio',exact:true}).click();await page.waitForFunction(()=>realPlayers[0].audio.paused&&!realPlayers[1].audio.paused&&realPlayers[1].audio.currentTime>0);
});
test('main Web outbox keeps a frozen transcription admission after original acknowledgement and reload',async t=>{
 const {page,user}=await workspace(t,{count:0});
 // This storage contract acknowledges the original explicitly. Keep the live delivery loop offline.
 await page.context().setOffline(true);
 const prepared=await page.evaluate(async user=>{
  const {Outbox}=await import('/outbox.mjs');const box=new Outbox(),id=crypto.randomUUID(),key=crypto.randomUUID(),body={id,text:'Synthetic caption',kind:'audio',assets:[{id:crypto.randomUUID(),mime_type:'audio/wav'}]};const queued=await box.enqueue(user.id,{id,key,kind:'record',body,askFeedback:true,transcriptionRequested:true,transcriptionAssetIDs:[body.assets[0].id]});await box.acknowledge(user.id,id,{version:7});const waiting=(await box.list(user.id))[0];let rejected=false;try{await box.enqueue(user.id,{id,key,kind:'record',body,askFeedback:true,transcriptionRequested:false});}catch{rejected=true;}return {id,key:queued.transcriptionKey,stage:waiting.stage,version:waiting.transcriptionVersion,rejected};
 },user);
 assert.equal(prepared.stage,'transcription');assert.equal(prepared.version,7);assert.equal(prepared.rejected,true);
 const resumed=await page.evaluate(async user=>{const {Outbox}=await import('/outbox.mjs');const box=new Outbox(),item=(await box.list(user.id))[0];const next=await box.transcriptionAdmitted(user.id,item.id,{record:{id:item.id,version:item.transcriptionVersion},job:{id:crypto.randomUUID(),record_id:item.id,expected_version:item.transcriptionVersion,asset_ids:item.transcriptionBody.asset_ids,status:'processing'}});await box.remove(user.id,item.id);return {key:item.transcriptionKey,stage:next.stage};},user);assert.equal(resumed.key,prepared.key);assert.equal(resumed.stage,'transcription_wait');
});
test('visibility and play events share one animation frame, and disposing stops it',async t=>{
 const {page}=await workspace(t,{count:0});const value=await page.evaluate(async()=>{
  const {createVoicePlayer}=await import('/voice-player.mjs'),oldRequest=requestAnimationFrame,oldCancel=cancelAnimationFrame,frames=new Map();let serial=0,playing=false;window.requestAnimationFrame=fn=>{frames.set(++serial,fn);return serial;};window.cancelAnimationFrame=id=>frames.delete(id);
  const audio=document.createElement('audio');Object.defineProperty(audio,'paused',{get:()=>!playing});audio.play=async()=>{playing=true;audio.dispatchEvent(new Event('play'));};audio.pause=()=>{playing=false;audio.dispatchEvent(new Event('pause'));};
  try{const view=createVoicePlayer({asset:{id:'synthetic'},audio,observe:false,loadAudio:async()=>null});document.body.append(view.element);await audio.play();document.dispatchEvent(new Event('visibilitychange'));audio.dispatchEvent(new Event('play'));const first=frames.size;const [id,fn]=frames.entries().next().value;frames.delete(id);fn();document.dispatchEvent(new Event('visibilitychange'));const second=frames.size;Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'));const hidden=frames.size;Object.defineProperty(document,'hidden',{configurable:true,value:false});document.dispatchEvent(new Event('visibilitychange'));const resumed=frames.size;delete document.hidden;view.dispose();return {first,second,hidden,resumed,remaining:frames.size};}finally{window.requestAnimationFrame=oldRequest;window.cancelAnimationFrame=oldCancel;}
 });assert.deepEqual(value,{first:1,second:1,hidden:0,resumed:1,remaining:0});
});
test('a waveform exceeding the bounded polling window exposes deliberate retry',async t=>{
 const {page}=await workspace(t,{count:0});const value=await page.evaluate(async()=>{
  const {createVoicePlayer}=await import('/voice-player.mjs'),old=setTimeout,scheduled=[];window.setTimeout=fn=>{scheduled.push(fn);return 1;};let calls=0;
  try{const view=createVoicePlayer({asset:{id:'synthetic'},observe:false,request:async()=>{calls++;return {waveform:{status:'processing'}};},loadAudio:async()=>{throw new Error('Original must remain unloaded');}});document.body.append(view.element);for(let i=0;i<40;i++){await Promise.resolve();const next=scheduled.shift();if(next)next();await Promise.resolve();}const result={calls,status:view.element.querySelector('[role=status]').textContent,retry:!view.element.querySelector('.voice-wave-retry').hidden};view.dispose();return result;}finally{window.setTimeout=old;}
 });assert.equal(value.calls,31);assert.equal(value.retry,true);assert.match(value.status,/still pending/);
});
test('an older persisted outbox fingerprint still replays the same original after upgrade',async t=>{
 const {page,user}=await workspace(t,{count:0});const result=await page.evaluate(async user=>{
  const {Outbox}=await import('/outbox.mjs'),box=new Outbox(),id=crypto.randomUUID(),key=crypto.randomUUID(),body={id,text:'Synthetic retained original',kind:'text'};await box.enqueue(user.id,{id,key,kind:'record',body});
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify({body,media:[]}))),legacy=[...new Uint8Array(digest)].map(n=>n.toString(16).padStart(2,'0')).join('');await box.update(user.id,id,item=>{delete item.transcriptionRequested;delete item.transcriptionKey;item.inputFingerprint=legacy;return item;});
  let replay=false;try{replay=(await box.enqueue(user.id,{id,key,kind:'record',body})).id===id;}catch{}await box.remove(user.id,id);return replay;
 },user);assert.equal(result,true);
});
test('unknown duration stays a placeholder and cannot preview or seek before metadata',async t=>{
 const {page}=await workspace(t,{count:0});await page.evaluate(async()=>{
  const {createVoicePlayer}=await import('/voice-player.mjs');window.unknownLoads=0;window.unknownPlays=0;let known=NaN;const audio=document.createElement('audio');Object.defineProperty(audio,'duration',{get:()=>known});audio.load=()=>{};audio.play=async()=>{unknownPlays++;known=18;audio.dispatchEvent(new Event('loadedmetadata'));};const view=createVoicePlayer({asset:{id:'synthetic'},audio,observe:false,loadAudio:async()=>{unknownLoads++;return null;}});window.unknownVoice=view;const mount=document.createElement('section');mount.style='position:fixed;bottom:20px;left:260px;width:480px;background:white;z-index:10000';document.body.append(mount);mount.append(view.element);
 });const slider=page.getByRole('slider',{name:'Audio position',exact:true});assert.equal(await page.locator('.voice-time').textContent(),'—:—');await slider.hover();assert.equal(await slider.locator('output').isVisible(),false);await slider.click({force:true});await slider.press('End');assert.equal(await page.evaluate(()=>unknownLoads),0);await page.getByRole('button',{name:'Play original audio',exact:true}).click();assert.equal(await page.evaluate(()=>unknownLoads),1);assert.equal(await slider.getAttribute('aria-valuemax'),'18');await slider.hover();assert.equal(await slider.locator('output').isVisible(),true);
});
test('an existing record duration hint enables position without original loading',async t=>{
 const {page}=await workspace(t,{count:0});const result=await page.evaluate(async()=>{
  const {createVoiceRecords,voiceRecordMarkup}=await import('/voice-player.mjs');const record={id:crypto.randomUUID(),version:1,text:'Synthetic recording',meta:{audio_duration_seconds:91},assets:[{id:crypto.randomUUID(),mime_type:'audio/wav'}]},host=document.createElement('section');host.style='position:fixed;bottom:20px;left:260px;width:480px';document.body.append(host);host.innerHTML=voiceRecordMarkup(record);let loads=0;const view=createVoiceRecords({getIdentity:()=>({id:'synthetic'}),capabilities:{voice_waveforms:true},request:async()=>({waveform:{status:'processing'}}),loadAudio:async()=>{loads++;},});view.sync(host,[record]);const result={time:host.querySelector('.voice-time').textContent,max:host.querySelector('[role=slider]').getAttribute('aria-valuemax'),loads};view.dispose();return result;
 });assert.deepEqual(result,{time:'0:00 / 1:31',max:'91',loads:0});
});

test('a saved note keeps one custom transport through missing, failed and recovered waveforms',async t=>{
 const {page}=await workspace(t,{count:0});
 await page.evaluate(async()=>{
  const {createVoiceRecords,voiceRecordMarkup}=await import('/voice-player.mjs');
  const note={id:'note',version:1,meta:{audio_duration_seconds:43,text_layer:'derived_transcript'},text:'Synthetic words.',
   assets:[{id:'clip',mime_type:'audio/wav'}]};
  const root=document.createElement('div');
  root.id='voice-check';root.style='position:fixed;inset:10px auto auto 10px;width:330px;z-index:10000;background:white';
  document.body.append(root);root.innerHTML=voiceRecordMarkup(note);
  const capabilities={};
  window.attempts=window.loads=window.plays=0;
  const voices=createVoiceRecords({getIdentity:()=>1,capabilities:()=>capabilities,
   request:async()=>{if(++attempts===1)throw new Error('Unavailable');return {waveform:{status:'complete',duration_seconds:43,peaks:[0,.25,.5,1]}};},
   loadAudio:async()=>{loads++;return null;}});
  voices.sync(root,[note]);
  window.original=root.querySelector('audio');original.load=()=>{};original.play=async()=>{plays++;};
  window.enable=()=>{capabilities.voice_waveforms=true;voices.sync(root,[note]);};
 });
 const card=page.locator('#voice-check'),slider=card.getByRole('slider');
 const check=async()=>{
  assert.equal(await card.locator('audio[controls],audio:visible,.voice-options:visible').count(),0);
  assert.equal(await card.locator('.voice-play:visible').count(),1);
  assert.equal(await slider.isVisible(),true);
  assert.equal(await card.evaluate(node=>node.scrollWidth<=node.clientWidth&&node.querySelector('audio')===original),true);
 };
 await check();
 await slider.hover();await card.locator('.voice-speed').click();
 assert.deepEqual(await page.evaluate(()=>[original.playbackRate,original.defaultPlaybackRate,loads,attempts]),[1.25,1.25,0,0]);
 await page.evaluate(()=>enable());await card.locator('.voice-wave-retry').waitFor();await check();
 await slider.press('ArrowRight');
 assert.deepEqual(await page.evaluate(()=>[original.currentTime,loads,plays]),[5,1,1]);
 await card.locator('.voice-wave-retry').click();
 await card.locator('[data-waveform=complete]').waitFor();await check();
 assert.deepEqual(await page.evaluate(()=>[original.currentTime,original.playbackRate,loads,plays,attempts]),[5,1.25,1,1,2]);
});

test('saved voice player and its options follow dark appearance', async t => {
  const page = await player(t);
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.evaluate(() => { document.documentElement.style.colorScheme = 'dark'; });
  const colors = await page.evaluate(() => {
    const root = document.querySelector('.voice-player');
    const menu = document.createElement('div');
    menu.className = 'voice-options-actions';
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = 'Remove audio';
    menu.append(button);
    root.append(menu);
    const style = selector => getComputedStyle(root.querySelector(selector)).color;
    return { play: style('.voice-play'), time: style('.voice-time'), wave: style('.voice-wave-unplayed'), played: style('.voice-wave-played'), option: getComputedStyle(button).color };
  });
  assert.equal(colors.play, 'rgb(164, 214, 186)');
  assert.equal(colors.time, 'rgb(179, 197, 188)');
  assert.equal(colors.wave, 'rgb(128, 149, 139)');
  assert.equal(colors.played, 'rgb(164, 214, 186)');
  assert.equal(colors.option, 'rgb(164, 214, 186)');
});
