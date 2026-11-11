import test from 'node:test';
import assert from 'node:assert/strict';
import { sampleMemoryField, memoryChapter } from '../src/memory-motion.mjs';

test('background follows foreground scroll continuously and reverses without an independent clock', () => {
  for (const viewport of [{width:1440,height:900},{width:390,height:844},{width:320,height:667}]) {
    const forward = Array.from({length:701},(_,i)=>sampleMemoryField(i/100,viewport));
    for (let i=1;i<forward.length;i++) for (const kind of Object.keys(forward[i].poses)) {
      const a=forward[i-1].poses[kind], b=forward[i].poses[kind];
      assert.ok(Object.values(b).every(Number.isFinite));
      assert.ok(Math.abs(b.x-a.x)<5 && Math.abs(b.y-a.y)<5);
      assert.ok(Math.abs(b.opacity-a.opacity)<.02);
    }
    for(let i=700;i>=0;i-=7)assert.deepEqual(sampleMemoryField(i/100,viewport),forward[i]);
    assert.ok(new Set(forward.slice(0,100).map(p=>p.poses.text.x.toFixed(2))).size>80);
  }
});

test('background emphasis follows the writing, context and picture chapters', () => {
  assert.equal(sampleMemoryField(0).focus,'voice');
  assert.equal(sampleMemoryField(1.15).focus,'text');
  assert.equal(sampleMemoryField(3.3).focus,'place');
  assert.equal(sampleMemoryField(5.4).focus,'photo');
  assert.ok(sampleMemoryField(1.15).poses.text.opacity>.7);
  assert.ok(sampleMemoryField(5.4).poses.photo.opacity>.7);
  assert.deepEqual(sampleMemoryField(NaN),sampleMemoryField(0));
  assert.deepEqual(sampleMemoryField(-100),sampleMemoryField(0));
  assert.deepEqual(sampleMemoryField(100),sampleMemoryField(7));
  assert.equal(memoryChapter(100),6);
});
