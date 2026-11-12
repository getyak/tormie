import test from 'node:test';
import assert from 'node:assert/strict';
import {sampleTrack,sampleFilm,sampleHeading} from '../src/film-motion.mjs';
test('film poses change continuously inside beats and are identical when reversing',()=>{
 for(const viewport of [{width:1440,height:900},{width:390,height:844},{width:320,height:667}]){
  const forward=Array.from({length:701},(_,i)=>sampleFilm(i/100,viewport));
  for(let i=1;i<forward.length;i++)for(const key of Object.keys(forward[i])){
   const a=forward[i-1][key],b=forward[i][key];
   for(const value of Object.values(b))assert.ok(Number.isFinite(value));
   assert.ok(Math.abs(b.opacity-a.opacity)<.06,`${key} opacity must not cut`);
   assert.ok(Math.abs(b.x-a.x)<30,`${key} motion must not teleport`);
  }
  const original=new Set(forward.slice(5,80).map(p=>p.original.x.toFixed(3)));assert.ok(original.size>65);
  for(let i=700;i>=0;i-=7)assert.deepEqual(sampleFilm(i/100,viewport),forward[i]);
  assert.equal(forward[700].gallery.opacity,1);assert.equal(forward[700].gallery.scale,1);
 }
});
test('motion sampling clamps bad scroll input and retains endpoints',()=>{
 assert.deepEqual(sampleFilm(NaN),sampleFilm(0));assert.deepEqual(sampleFilm(-100),sampleFilm(0));assert.deepEqual(sampleFilm(100),sampleFilm(7));
 assert.equal(sampleTrack([{at:0,x:0},{at:1,x:100}],.5).x,50);
});

test('stopping between beats never layers two readable headings',()=>{
 for(let step=0;step<=1400;step++){
  const visible=Array.from({length:7},(_,i)=>sampleHeading(step/200,i)).filter(h=>h.opacity>.005);
  assert.ok(visible.length<=1,`competing headings at ${step/200}`);
 }
});
