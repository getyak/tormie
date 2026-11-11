import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium,webkit} from 'playwright';
import {fixture} from './helpers/mac-surface.mjs';
const assetID='20000000-0000-4000-8000-000000000001';
function syntheticWAV(){const rate=8000,seconds=12,data=Buffer.alloc(rate*seconds*2);for(let n=0;n<rate*seconds;n++)data.writeInt16LE(n/rate%4<2?Math.round(Math.sin(n/rate*440*2*Math.PI)*4000):0,n*2);const header=Buffer.alloc(44);header.write('RIFF');header.writeUInt32LE(data.length+36,4);header.write('WAVEfmt ',8);header.writeUInt32LE(16,16);header.writeUInt16LE(1,20);header.writeUInt16LE(1,22);header.writeUInt32LE(rate,24);header.writeUInt32LE(rate*2,28);header.writeUInt16LE(2,32);header.writeUInt16LE(16,34);header.write('data',36);header.writeUInt32LE(data.length,40);return Buffer.concat([header,data]);}
for(const engine of [chromium,webkit])test(`${engine.name()}: Mac voice words lead; real synthetic playback survives same-version shared processing`,async t=>{
 const {page,state,errors}=await fixture(t,engine,{signedIn:true});const calls=[];
 await page.route('**/api/account/assets/**',route=>{calls.push(new URL(route.request().url()).pathname);return route.fulfill({contentType:'audio/wav',body:syntheticWAV()});});
 await page.route('**/api/shared/assets/**',route=>{const path=new URL(route.request().url()).pathname;calls.push(path);return path.endsWith('/waveform')?route.fulfill({json:{waveform:{schema_version:1,status:'complete',duration_seconds:12,start_seconds:0,end_seconds:12,peaks:[.5,.5,0,0,.5,.5,0,0],rms:[.3,.3,0,0,.3,.3,0,0]}}}):route.fulfill({contentType:'audio/wav',body:syntheticWAV()});});
 state.account.capabilities={voice_jobs:true,voice_waveforms:true};Object.assign(state.records[0],{kind:'audio',text:'Synthetic typed caption.',meta:{text_layer:'original_text',transcript:{text:'Synthetic recognized speech.',derived:true}},assets:[{id:assetID,mime_type:'audio/wav',filename:'Synthetic tones and silence.wav'}],voice_processing:{id:'synthetic-job',status:'queued',updated_at:'2026-11-11T00:00:00Z'}});
 await page.evaluate(next=>window.emitSyntheticState(next),state);
 const card=page.locator('[data-record="note"]'),slider=card.getByRole('slider',{name:'Audio position',exact:true});await card.getByText('Synthetic recognized speech.',{exact:true}).waitFor();await page.waitForFunction(()=>document.querySelector('[role=slider]')?.dataset.waveform==='complete');
 await slider.hover();assert.equal(calls.filter(path=>!path.endsWith('/waveform')).length,0);
 await slider.click({position:{x:30,y:20}});await page.waitForFunction(()=>{const a=document.querySelector('[data-record="note"] audio');return a&&a.readyState>=2&&!a.paused&&a.currentTime>.1;});
 assert.match(await card.locator('audio').getAttribute('src'),/^\/api\/account\/assets\/.+workspace=.+epoch=1$/);
 const before=await card.locator('audio').evaluate(node=>{window.voiceMac=node;return node.currentTime;});
 state.records[0].voice_processing={...state.records[0].voice_processing,status:'processing',updated_at:'2026-11-11T00:00:01Z'};state.records[1].text='Synthetic peer changed another record.';state.recordsRevision='voice-processing';await page.evaluate(next=>window.emitSyntheticState(next),state);
 await card.getByText('Transcribing…',{exact:true}).waitFor();await page.waitForFunction(before=>window.voiceMac.isConnected&&!window.voiceMac.paused&&window.voiceMac.currentTime>before+.1,before);
 assert.equal(await card.locator('audio').evaluate(node=>node===window.voiceMac),true);assert.equal(await card.evaluate(node=>node.textContent.indexOf('Synthetic typed caption.')<node.textContent.indexOf('Synthetic recognized speech.')),true);assert.deepEqual(errors,[]);
 if(process.env.TORMIE_VOICE_EVIDENCE)await page.screenshot({path:'.local/voice-verification/'+engine.name()+'-mac-voice.png'});
 await page.setViewportSize({width:380,height:600});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
});
