export const viewing = '今晚和小林看了《夜王》，散场后他说更喜欢开心果冰淇淋。';
export const reading = 'I finished reading The Silent Garden.';
export const juliet = 'Juliet (colleague) said she prefers mint.';
export const quietHarbour = 'Tonight I watched The Quiet Harbour.';

const film = (title, quote, details = {}) => ({
  type:'film.watch', primary:{ type:'film', name:title }, evidence_kind:'direct_experience',
  summary:quote, quote, fields:{ title }, ...details
});
const person = (subject, observation, quote, { qualifier, date, observed = false } = {}) => ({
  type:'person.observation',
  primary:{ type:'person', name:subject, ...(qualifier ? { qualifier } : {}) },
  evidence_kind:observed ? 'observation' : 'self_report',
  summary:quote, quote, fields:{ subject, observation }, ...(date ? { date,day_offset:0 } : {})
});
const impression = '昨天我看了《夜王》。我最喜欢结尾。';
const observed = '今天观察到小林喜欢吃冰淇淋。';
const nonmatches = 'I watched a trailer for The Quiet Harbour. I watched the sun set. 我研究了《夜王》，还没有看。';
const fixtures = new Map([
  [viewing, [
    film('夜王','今晚和小林看了《夜王》',{ day_offset:0,date:'今晚', participants:[{ type:'person', name:'小林' }] }),
    person('小林','更喜欢开心果冰淇淋','散场后他说更喜欢开心果冰淇淋。')
  ]],
  [reading, [{
    type:'book.reading', primary:{ type:'book', name:'The Silent Garden' },
    evidence_kind:'direct_experience', summary:reading, quote:reading, fields:{title:'The Silent Garden'}
  }]],
  [juliet, [person('Juliet','she prefers mint',juliet,{qualifier:'colleague'})]],
  ['Juliet (neighbor) said she prefers mango.', [person('Juliet','she prefers mango','Juliet (neighbor) said she prefers mango.',{qualifier:'neighbor'})]],
  ['Juliet said she prefers tea.', [person('Juliet','she prefers tea','Juliet said she prefers tea.')]],
  ['小林说最近少吃甜食。', [person('小林','最近少吃甜食','小林说最近少吃甜食。')]],
  [observed, [person('小林','喜欢吃冰淇淋',observed,{date:'今天',observed:true})]],
  [impression, [film('夜王',impression,{day_offset:-1,date:'昨天',fields:{title:'夜王',impression:'我最喜欢结尾。'}})]],
  [quietHarbour, [film('The Quiet Harbour',quietHarbour,{day_offset:0,date:'Tonight'})]],
  ['I watched The Quiet Harbour.', [film('The Quiet Harbour','I watched The Quiet Harbour.')]],
  ['Tonight I watched The Shared Lighthouse.', [film('The Shared Lighthouse','Tonight I watched The Shared Lighthouse.',{day_offset:0,date:'Tonight'})]],
  [nonmatches, []]
]);

export function libraryAgentResult({ text }) {
  return {entries:structuredClone(fixtures.get(text) ?? []),collections:[]};
}

export function libraryAgentFetch(url, options) {
  if (url !== 'https://model.example.invalid/chat/completions') throw new Error('Unexpected synthetic model endpoint.');
  const request = JSON.parse(options.body);
  const input = JSON.parse(request.messages.at(-1).content);
  return organizerResponse(libraryAgentResult(input));
}

export function organizerResponse({entries=[],collections=[]}){
  const call=(name,args,i)=>({id:'call-'+name+i,type:'function',function:{name,arguments:JSON.stringify(args)}});
  const tool_calls=[
    ...entries.map((args,i)=>call('tormie_library_record',args,i)),
    ...collections.map((args,i)=>call('tormie_collection_put',args,i)),
  ];
  return Response.json({choices:[tool_calls.length
    ? {finish_reason:'tool_calls',message:{content:null,tool_calls}}
    : {finish_reason:'stop',message:{content:'No entries.'}}]});
}
