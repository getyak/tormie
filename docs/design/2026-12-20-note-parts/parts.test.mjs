import {test} from 'node:test';
import assert from 'node:assert/strict';
import {plan} from './parts.mjs';

const types=['text','image','voice'];
const flags=mask=>Object.fromEntries(types.map((type,i)=>[type,Boolean(mask & (1<<i))]));
const settings={enabled:true,...flags(7)};
const access={ai:true,...flags(7)};
const parts=types.map(type=>({type,state:'ready'}));
const note={intent:'automatic',parts};

test('filter each part independently and keep the original order',()=>{
  for(let i=0;i<8;i++)for(let j=0;j<8;j++){
    const result=plan(note,{enabled:true,...flags(i)},{ai:true,...flags(j)});
    assert.equal(result.state,(i&j)?'review':'skip');
    assert.deepEqual(result.parts,parts.filter((_,k)=>(i&j)&(1<<k)));
  }
  const album=[parts[1],{...parts[1],id:2}];
  assert.deepEqual(plan({...note,parts:album},settings,access).parts,album);
});

test('pending voice holds the whole decision only if included',()=>{
  const mixed=state=>({...note,parts:[parts[0],{type:'voice',state}]});
  assert.deepEqual(plan(mixed('pending'),settings,access),{state:'wait',parts:[]});
  assert.deepEqual(plan(mixed('pending'),{...settings,voice:false},access).parts,[parts[0]]);
  assert.deepEqual(plan(mixed('failed'),settings,access).parts,[parts[0]]);
  assert.equal(plan({...note,parts:[{type:'voice',state:'failed'}]},settings,access).state,'skip');
});

test('direct chat uses this send’s permissions even when proactive mode is off',()=>{
  const chat={...note,intent:'chat'}, off={enabled:false,...flags(0)};
  assert.equal(plan(note,off,access).state,'skip');
  assert.equal(plan(chat,off,access).state,'reply');
  assert.deepEqual(plan(chat,off,{...access,image:false}).parts,[parts[0],parts[2]]);
  for(const intent of ['chat','automatic'])assert.equal(plan({...note,intent},settings,{...access,ai:false}).state,'skip');
  for(const intent of ['save','import',undefined])assert.equal(plan({...note,intent},settings,access).state,'skip');
});
