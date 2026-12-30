import {test} from 'node:test';
import assert from 'node:assert/strict';

async function graph(t,rate){
  let Audio;
  const packets=[];
  globalThis.sampleRate=rate;
  globalThis.AudioWorkletProcessor=class {
    port={postMessage:e=>packets.push(e)};
  };
  globalThis.registerProcessor=(_,processor)=>{Audio=processor;};
  t.after(()=>{
    for(const name of ['sampleRate','registerProcessor','AudioWorkletProcessor'])delete globalThis[name];
  });
  await import('../../apps/web/live-call-audio.mjs?test='+encodeURIComponent(t.name));
  const audio=new Audio();
  const send=data=>audio.port.onmessage({data});
  const run=(frames,value=.625)=>{
    const output=new Float32Array(frames);
    for(let start=0;start<frames;start+=128){
      const slice=output.subarray(start,start+128);
      audio.process([[new Float32Array(slice.length).fill(value)]],[[slice]]);
    }
    return output;
  };
  return {send,run,packets};
}

for (const rate of [16000,24000,44100,48000]) {
  test('40 ms mono PCM and no cross-mute samples at '+rate+' Hz',async t=>{
    const {run,send,packets}=await graph(t,rate);
    run(rate/10);
    assert.ok(packets.every(item=>!item.pcm));
    send(true);
    run(rate+1);
    assert.equal(packets.filter(item=>item.pcm).length,25);
    for(const {pcm} of packets.filter(item=>item.pcm)){
      assert.equal(pcm.byteLength,1920);
      assert.ok(new Int16Array(pcm).every(value=>Math.abs(value-20479)<=1));
    }
    send(false);
    run(rate/10);
    assert.equal(packets.at(-1).pcm,null);
    send(true);
    run(rate/10,-.75);
    assert.ok(new Int16Array(packets.at(-1).pcm).every(value=>value<0));
    const pcm=new Int16Array(2400).fill(8192);
    send(pcm.buffer);
    assert.ok(run(rate/20).every(value=>value===.25));
  });
}

test('stale downlink after a renderer stall is discarded',async t=>{
  const {run,send}=await graph(t,48000);
  for(let n=0;n<5;n++)send(new Int16Array(2400).fill(4800).buffer);
  send(new Int16Array(2400).fill(-4800).buffer);
  assert.ok(run(1024).every(value=>value<0));
});

test('a barge-in discards old playback without muting the caller',async t=>{
  const {run,send,packets}=await graph(t,24000);
  send(true);
  send(new Int16Array(4800).fill(8192).buffer);
  assert.ok(run(128).some(sample=>sample>0));
  send('interrupt');
  assert.ok(run(1200).every(sample=>sample===0));
  assert.ok(packets.some(packet=>packet.pcm));
});

test('burst synthesis stays within the player buffer and preserves the first words',async t=>{
  const {SeedOutput}=await import('../../server/seeduplex.mjs');
  const {send,run}=await graph(t,24000);
  let now=0,timer;
  const clock={
    performance:{now:()=>now},
    setTimeout(fn,ms){assert.equal(timer,undefined);return timer={fn,at:now+ms};},
    clearTimeout(){timer=undefined;}
  };
  const all=[],rendered=[];
  const speaker=new SeedOutput(frame=>{all.push(frame);send(Uint8Array.from(frame).buffer);},()=>assert.fail('playback failed'),clock);
  function advance(until) {
    function render(end) {if(end>now)rendered.push(...run((end-now)*24,0));now=end;}
    while(timer && timer.at<=until){
      const task=timer;
      timer=undefined;
      render(task.at);
      task.fn();
    }
    render(until);
  }
  // 1.575 seconds generated in ~150 ms, including a non-aligned last chunk.
  const pcm=Buffer.alloc(75592);
  for(let i=0;i<pcm.length;i+=2)pcm.writeInt16LE(1024+i%23000,i);
  for(let i=0;i<pcm.length;i+=16384) {
    advance((i/16384)*38);
    speaker.push(pcm.subarray(i,i+16384));
  }
  assert.ok(Buffer.concat(all).length <= (now+120)*48);
  advance(1600);
  assert.deepEqual(Buffer.concat(all),pcm);
  for(let i=0;i<pcm.length/2-1;i++)assert.equal(rendered[i],pcm.readInt16LE(i*2)/32768);
  speaker.clear();
  speaker.push(pcm);
  const queued=all.length;
  speaker.clear();
  send('interrupt');
  advance(2100);
  assert.equal(all.length,queued);
  assert.ok(rendered.slice(1600*24).every(x=>x===0));
});
