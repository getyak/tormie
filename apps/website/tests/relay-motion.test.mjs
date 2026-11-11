import test from 'node:test';
import assert from 'node:assert/strict';
import {sampleRelay,relayHeading,relayDuration} from '../src/relay-motion.mjs';

test('the platform relay stays continuous and reversible at phone and desktop sizes',()=>{
  for(const viewport of [{width:1440,height:900},{width:1024,height:768},{width:390,height:844},{width:320,height:667}]){
    const samples=Array.from({length:661},(_,i)=>sampleRelay(i/100,viewport));
    for(let i=1;i<samples.length;i++)for(const key of Object.keys(samples[i])){
      const a=samples[i-1][key],b=samples[i][key];
      assert.ok(Object.values(b).every(Number.isFinite));
      assert.ok(Math.abs(b.x-a.x)<30,`${key} must not teleport`);
      assert.ok(Math.abs(b.opacity-a.opacity)<.08,`${key} must not cut`);
    }
    for(let i=660;i>=0;i-=11)assert.deepEqual(sampleRelay(i/100,viewport),samples[i]);
    assert.equal(samples[0].watch.opacity,1);
    assert.equal(samples[440].mac.opacity,1);
    assert.equal(samples[660].card3.opacity,1);
  }
});

test('platform headings never compete at a stopped scroll position',()=>{
  for(let i=0;i<=1320;i++)assert.ok(Array.from({length:6},(_,n)=>relayHeading(i/200,n)).filter(h=>h.opacity>.005).length<=1);
  assert.deepEqual(sampleRelay(NaN),sampleRelay(0));
  assert.deepEqual(sampleRelay(-1),sampleRelay(0));
  assert.deepEqual(sampleRelay(100),sampleRelay(relayDuration));
});
