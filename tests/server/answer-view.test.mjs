import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {randomUUID} from 'node:crypto';
import {scopedCitedSources} from '../../server/scoped-notes-analysis.mjs';
import {finishAnswer,presentAnswer,validateAnswer} from '../../server/answer-view.mjs';

const spec={root:'layout',state:{duration:45,topic:'all',show:true},elements:{
  layout:{type:'Stack',props:{},children:['time','estimate','toggle','filter','notes','ask']},
  time:{type:'Range',props:{label:'Time',min:15,max:90,step:15,value:{$bindState:'/duration'}}},
  estimate:{type:'Estimate',props:{label:'Days',formula:['ceil',['divide',360,{$state:'/duration'}]]}},
  toggle:{type:'Toggle',props:{label:'Show',value:{$bindState:'/show'}}},
  filter:{type:'Choice',props:{label:'Topic',value:{$bindState:'/topic'},options:[{label:'All',id:'all'},{label:'Story',id:'story'}]}},
  notes:{type:'Timeline',visible:{$state:'/show'},props:{selected:{$state:'/topic'},groups:[{id:'story',label:'Story',refs:['s1']}]}},
  ask:{type:'Draft',props:{from:'notes'}}
}};
const ref={record_id:randomUUID(),version:2,coordinate:'derived_transcript'};
const source={...ref,quote:'Synthetic recording'};
const input=()=>({note_grounding:true,tool_state:{requests:[{connection_id:'tormie_cards',status:'complete',tool:'tormie_notes_read',result:{items:[{ref,text:source.quote}]}}]}});
const prepare=(turn,tree=spec)=>presentAnswer(turn,'ui_present',{spec:JSON.stringify(tree)});
const store={readAgentSourceRevision:()=>({original:{captured_at:'2026-11-22T00:00:00Z'}})};

test('json-render accepts composed views, resolves only inspected layers, and can withdraw them',()=>{
  const turn=input();
  assert.equal(prepare(turn).status,'prepared');
  finishAnswer(store,'owner',turn,[source]);
  assert.equal(turn.answer_view.dates.s1,'2026-11-22T00:00:00Z');
  assert.equal(turn.answer_view.refs.s1,ref.record_id+':2:derived_transcript');
  assert.ok(!JSON.stringify(turn.answer_view).includes(source.quote));
  assert.equal(presentAnswer(turn,'ui_clear',{}).status,'cleared');
  assert.equal(turn.answer_view,undefined);
  for(const mismatch of [{version:3},{coordinate:'original_text'},{record_id:randomUUID()},{quote:''}]){
    prepare(turn);
    finishAnswer(store,'owner',turn,[{...source,...mismatch}]);
    assert.equal(turn.answer_view,undefined);
  }
  turn.tool_state.requests[0].tool='tormie_notes_search';
  assert.deepEqual(presentAnswer(turn,'ui_catalog',{}).refs,{});
  assert.equal(prepare(turn).status,'invalid');
});
test('invalid replacement discards the old tree and cannot inject actions, URLs or new state paths',()=>{
  const turn=input();
  for(const change of [
    s=>s.elements.notes.props.groups[0].refs.push('s2'),
    s=>s.elements.layout.children.push('layout'),
    s=>s.elements.notes.type='HTML',
    s=>s.elements.filter.on={press:{action:'send'}},
    s=>s.elements.time.props.url='https://example.invalid/',
    s=>s.elements.time.props.value.$bindState='/user/password',
    s=>s.elements.time.props.step=0,
    s=>s.elements.estimate.props.formula=['divide',1,0],
    s=>s.elements.estimate.props.formula=['fetch',1,2],
    s=>s.elements.notes.props.selected={$state:'/missing'},
    s=>s.elements.layout.children.push('notes'),
    s=>s.elements.ask.props.from='missing',
    s=>s.elements.notes.props.groups[0].label={$computed:'read'}
  ]){
    assert.equal(prepare(turn).status,'prepared');
    const copy=structuredClone(spec);change(copy);
    assert.equal(prepare(turn,copy).status,'invalid',String(change));
    assert.equal(turn.answer_view,undefined);
  }
});
test('local estimates need no personal note grant',()=>{
  const {time,estimate}=spec.elements;
  assert.ok(validateAnswer({root:'root',elements:{root:{type:'Columns',props:{},children:['time','estimate']},time,estimate},state:{duration:60}},{}));
});

test('the Web and Swift fixture matches the deployed catalog',()=>{
  const {answer_view:view}=JSON.parse(readFileSync(new URL('../fixtures/answer-view.json',import.meta.url),'utf8'));
  const {dates,...candidate}=view;
  assert.deepEqual(validateAnswer(view.spec,view.refs),candidate);
});

test('bounded replies send text only and enforce two to four unique entries',()=>{
  const view=props=>({root:'main',elements:{main:{type:'Replies',props}}});
  const pair=[{id:'keep',text:'Keep my original wording'},{id:'revise',text:'Use the revised wording'}];
  assert.ok(validateAnswer(view({options:pair}),{}));
  assert.ok(validateAnswer(view({options:pair,style:'prominent',label:'Which wording should stay?'}),{}));
  for(const options of [
    [pair[0]],
    [...pair,{id:'a',text:'A'},{id:'b',text:'B'},{id:'c',text:'C'}],
    [{id:'same',text:'Yes'},{id:'same',text:'No'}],
    [{id:'a',text:'Yes'},{id:'b',text:'Yes'}],
    [{id:'a',text:'   '},{id:'b',text:'No'}],
    [{id:'a',text:'x'.repeat(121)},{id:'b',text:'No'}],
    [{id:'a',text:'Yes',send:true},{id:'b',text:'No'}]
  ])assert.throws(()=>validateAnswer(view({options}),{}));
  for(const props of [{options:pair,style:'filled'},{options:pair,action:'send'},{options:pair,label:''}])
    assert.throws(()=>validateAnswer(view(props),{}));
});

test('the shared replies fixture matches the deployed catalog',()=>{
  const {answer_view:view}=JSON.parse(readFileSync(new URL('../fixtures/answer-view-replies.json',import.meta.url),'utf8'));
  const {dates,...candidate}=view;
  assert.deepEqual(validateAnswer(view.spec,view.refs),candidate);
});

test('large inspected sets stay pageable and a view-only citation keeps its scoped range',()=>{
  const inspected=Array.from({length:41},()=>({record_id:randomUUID(),version:1,coordinate:'original_text',range_codepoints:[3,9]}));
  const turn={scoped_analysis:{inspected}};
  const first=presentAnswer(turn,'ui_catalog',{});
  const last=presentAnswer(turn,'ui_catalog',{offset:first.next_offset});
  assert.equal(last.refs.s41,inspected[40].record_id+':1:original_text');
  assert.equal(last.next_offset,undefined);
  const result=scopedCitedSources({readAgentSourceRevision:()=>({original:{text:'no sample no'}})},'owner','',inspected,
    [last.refs.s41,last.refs.s41,randomUUID()+':1:original_text']);
  assert.deepEqual(result,[{...inspected[40],quote:'sample'}]);
});
