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

test('Heading levels and Disclosure.open are typed and layout review warns before the reader sees a broken page',()=>{
  const turn=input();
  const heading=(props)=>({root:'root',elements:{root:{type:'Heading',props}}});
  assert.ok(validateAnswer(heading({text:'Page',level:1}),{}));
  assert.ok(validateAnswer(heading({text:'Page',level:3}),{}));
  assert.ok(validateAnswer(heading({text:'Page'}),{}));
  for(const level of [0,4,1.5,'1'])assert.throws(()=>validateAnswer(heading({text:'Page',level}),{}));
  const disclosure=(props)=>({root:'root',elements:{root:{type:'Disclosure',props,children:['text']},text:{type:'Text',props:{text:'Detail'}}}});
  assert.ok(validateAnswer(disclosure({label:'Detail',open:true}),{}));
  assert.ok(validateAnswer(disclosure({label:'Detail'}),{}));
  assert.throws(()=>validateAnswer(disclosure({label:'Detail',open:'yes'}),{}));
  assert.ok(presentAnswer(turn,'ui_catalog',{}).components.Heading.props.includes('level?'));
  assert.ok(presentAnswer(turn,'ui_catalog',{}).components.Disclosure.props.includes('open?'));
});
test('ui_present reports layout risks without blocking the view',()=>{
  const turn=input();
  const passage={type:'Passage',props:{ref:'s1'}};
  const text=value=>({type:'Text',props:{text:value}});
  const three=prepare(turn,{root:'root',elements:{
    root:{type:'Stack',props:{},children:['cols']},
    cols:{type:'Columns',props:{},children:['a','b','c']},
    a:{...text('A'),type:'Passage',props:{ref:'s1'}},b:text('B'),c:text('C')
  }});
  assert.equal(three.status,'prepared');
  assert.deepEqual(three.layout.columns,['cols:3']);
  assert.ok(three.layout.warnings.some(w=>w.includes('3 children will stack')));
  assert.ok(!three.layout.warnings.some(w=>w.includes('Plain text')));
  const hidden=prepare(turn,{root:'root',state:{topic:'all'},elements:{
    root:{type:'Disclosure',props:{label:'Filter'},children:['pick']},
    pick:{type:'Choice',props:{label:'Topic',options:[{id:'all',label:'All'}],value:{$bindState:'/topic'}}}
  }});
  assert.equal(hidden.status,'prepared');
  assert.equal(hidden.layout.disclosures.closed,1);
  assert.ok(hidden.layout.warnings.some(w=>w.includes('closed Disclosure hides controls')));
  assert.ok(hidden.layout.warnings.some(w=>w.includes('Every content section starts closed')));
  assert.ok(!hidden.layout.warnings.some(w=>w.includes('Plain text')));
  const prose=prepare(turn,{root:'root',elements:{
    root:{type:'Stack',props:{},children:['title','body']},
    title:{type:'Heading',props:{text:'Summary',level:1}},body:text('Plain words.')
  }});
  assert.equal(prose.layout.interactive,false);
  assert.equal(prose.layout.cited,false);
  assert.ok(prose.layout.warnings.some(w=>w.includes('Plain text may read better')));
  const good=prepare(turn,{root:'root',state:{open:true},elements:{
    root:{type:'Stack',props:{},children:['title','cols','detail']},
    title:{type:'Heading',props:{text:'Page',level:1}},
    cols:{type:'Columns',props:{},children:['a','b']},
    a:{...passage},b:text('B'),
    detail:{type:'Disclosure',props:{label:'How this works',open:true},children:['basis']},
    basis:text('Visible basis.')
  }});
  assert.equal(good.status,'prepared');
  assert.deepEqual(good.layout,{columns:['cols:2'],disclosures:{open:1,closed:0},interactive:false,cited:true});
});

test('the shared reading-page fixture uses visible hierarchy and validates',()=>{
  const {answer_view:view}=JSON.parse(readFileSync(new URL('../fixtures/answer-view-reading.json',import.meta.url),'utf8'));
  const {dates,...candidate}=view;
  assert.deepEqual(validateAnswer(view.spec,view.refs),candidate);
  assert.equal(view.spec.elements.title.props.level,1);
  assert.equal(view.spec.elements.detail.props.open,true);
  assert.equal(view.spec.elements.left.props.label,'Draft');
  assert.equal(view.spec.elements.right.props.label,'Rehearsal');
  assert.equal(view.spec.elements.themes.props.level,3);
});

test('duplicate passage references produce an actionable layout warning',()=>{
  const turn=input();
  const prepared=prepare(turn,{root:'root',elements:{
    root:{type:'Stack',props:{},children:['first','again']},
    first:{type:'Passage',props:{ref:'s1',label:'Draft'}},
    again:{type:'PassageList',props:{groups:[{id:'draft',label:'Draft',refs:['s1']}]}}
  }});
  assert.equal(prepared.status,'prepared');
  assert.ok(prepared.layout.warnings.some(w=>w.includes('s1: shown in 2 places')));
  assert.match(prepared.layout.warnings.find(w=>w.includes('s1: shown in 2 places')),/Show a cited passage once/);
});

test('a repaired ui_present spec replaces the warned draft before commit',()=>{
  const turn=input();
  const draft=prepare(turn,{root:'root',elements:{
    root:{type:'Stack',props:{},children:['one','two']},
    one:{type:'Passage',props:{ref:'s1'}},
    two:{type:'PassageList',props:{groups:[{id:'draft',label:'Draft',refs:['s1']}]}}
  }});
  assert.equal(draft.status,'prepared');
  assert.ok(draft.layout.warnings.some(w=>w.includes('s1: shown in 2 places')));
  const repaired=prepare(turn,{root:'root',elements:{
    root:{type:'Stack',props:{},children:['title','pick']},
    title:{type:'Heading',props:{text:'Repaired reading page',level:1}},
    pick:{type:'PassageList',props:{groups:[{id:'draft',label:'Draft',refs:['s1']}]}}
  }});
  assert.equal(repaired.status,'prepared');
  assert.ok(!repaired.layout.warnings);
  assert.ok(!turn.answer_view.spec.elements.one);
  finishAnswer(store,'owner',turn,[source]);
  assert.equal(turn.answer_view.spec.elements.title.props.text,'Repaired reading page');
  assert.equal(turn.answer_view.refs.s1,ref.record_id+':2:derived_transcript');
});

test('the iPhone and Web AnswerView gates list every server catalog component',()=>{
  const input=()=>({});
  const catalog=Object.keys(presentAnswer(input(),'ui_catalog',{}).components).sort();
  const source=readFileSync(new URL('../../apps/ios/AnswerView.swift',import.meta.url),'utf8');
  const match=source.match(/let supported = \[([^\]]+)\]/);
  assert.ok(match,'AnswerView supported component list is present');
  const supported=[...match[1].matchAll(/"([A-Za-z]+)"/g)].map(item=>item[1]).sort();
  assert.deepEqual(catalog,supported);
  const web=readFileSync(new URL('../../apps/web/answer-view.mjs',import.meta.url),'utf8');
  const webComponents=[...new Set([...web.matchAll(/case '([A-Za-z]+)'/g)].map(item=>item[1]))].sort();
  assert.deepEqual(catalog,webComponents);
});

test('Checklist binds unique boolean state keys and validates with the shared fixture',()=>{
  const {answer_view:view}=JSON.parse(readFileSync(new URL('../fixtures/answer-view-checklist.json',import.meta.url),'utf8'));
  const {dates,...candidate}=view;
  assert.deepEqual(validateAnswer(view.spec,view.refs),candidate);
  const checklist=items=>({root:'root',state:{a:false,b:true},elements:{root:{type:'Checklist',props:{label:'Steps',items}}}});
  assert.ok(validateAnswer(checklist([{id:'one',label:'One',checked:{$bindState:'/a'}}]),{}));
  assert.throws(()=>validateAnswer(checklist([{id:'one',label:'One',checked:{$bindState:'/a'}},{id:'one',label:'Two',checked:{$bindState:'/b'}}]),{}));
  assert.throws(()=>validateAnswer(checklist([{id:'one',label:'One',checked:{$bindState:'/a'}},{id:'two',label:'Two',checked:{$bindState:'/a'}}]),{}));
  assert.throws(()=>validateAnswer(checklist([{id:'one',label:'One',checked:{$bindState:'/missing'}}]),{}));
  assert.throws(()=>validateAnswer(checklist([{id:'one',label:'One',checked:{$bindState:'/n'}}]),{}));
  assert.throws(()=>validateAnswer(checklist([]),{}));
  const turn=input();
  const prepared=presentAnswer(turn,'ui_present',{spec:JSON.stringify(checklist([{id:'one',label:'One',checked:{$bindState:'/a'}}]))});
  assert.equal(prepared.status,'prepared');
  assert.equal(prepared.layout.interactive,true);
  assert.ok(!prepared.layout.warnings?.some(w=>w.includes('Plain text')));
});

test('Metric and Table validate structured cells and the shared fixture matches the catalog',()=>{
  const {answer_view:view}=JSON.parse(readFileSync(new URL('../fixtures/answer-view-table.json',import.meta.url),'utf8'));
  const {dates,...candidate}=view;
  assert.deepEqual(validateAnswer(view.spec,view.refs),candidate);
  const table=props=>({root:'root',elements:{root:{type:'Table',props}}});
  const columns=[{id:'name',label:'Name'},{id:'count',label:'Count',align:'end'}];
  assert.ok(validateAnswer(table({columns,rows:[['A',1],['B',2]]}),{}));
  assert.throws(()=>validateAnswer(table({columns:[{id:'name',label:'A'},{id:'name',label:'B'}],rows:[['x','y']]}),{}));
  assert.throws(()=>validateAnswer(table({columns,rows:[['A',1,2]]}),{}));
  assert.throws(()=>validateAnswer(table({columns,rows:[]}),{}));
  const turn=input();
  const prepared=presentAnswer(turn,'ui_present',{spec:JSON.stringify({root:'root',elements:{root:{type:'Metric',props:{label:'Books',value:12}}}})});
  assert.equal(prepared.status,'prepared');
  assert.equal(prepared.layout.interactive,false);
  assert.equal(prepared.layout.cited,false);
  assert.ok(!prepared.layout.warnings?.some(w=>w.includes('Plain text')));
});
