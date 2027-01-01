// Presentation is a private output channel. It cannot dispatch a data tool.
import {defineCatalog,defineSchema,validateSpec} from '@json-render/core';
import {z} from 'zod';
import {inspectedPassages,projectCitationSources} from './citation-sources.mjs';

const key = z.string().regex(/^[a-zA-Z][a-zA-Z0-9]{0,47}$/).refine(s=>!Object.hasOwn(Object.prototype,s));
const label = z.string().trim().min(1).max(240);
const replyText = z.string().trim().min(1).max(120);
const ref = z.string().regex(/^s[1-9][0-9]*$/);
const refs = z.array(ref).min(1);
const path = z.string().regex(/^\/[a-zA-Z][a-zA-Z0-9]{0,47}$/);
const read = z.strictObject({$state:path});
const write = z.strictObject({$bindState:path});
const group = z.strictObject({id:key,label,refs});
const grouped = {groups:z.array(group).min(1),selected:read.optional()};
const number = z.number().finite();
const components = {
  Stack:[{},'Vertical group. Nest any components using children.'],
  Columns:[{},'Compare two children side by side when space permits, otherwise stack them in order. Three or more children stack in a typical chat column; use Stack for a sequence.'],
  Disclosure:[{label,open:z.boolean().optional()},'Collapsible children. Use for optional detail or supporting evidence, not to hide the main result. Set open:true when the content should be visible on arrival.'],
  Heading:[{text:label,level:z.number().int().min(1).max(3).optional()},'Section title. Level 1 names the view, level 2 (default) names a section, level 3 names a minor part.'],
  Text:[{text:z.string().trim().min(1).max(2000)},'Plain explanation or assumptions.'],
  Metric:[{label,value:z.union([number,z.string().trim().min(1).max(80)]),note:z.string().trim().max(240).optional()},'One key figure with a short label and optional context. Use two or three together instead of burying headline numbers in prose.'],
  Table:[{label:label.optional(),columns:z.array(z.strictObject({id:key,label,align:z.enum(['start','end']).optional()})).min(1).max(6),rows:z.array(z.array(z.union([z.string().trim().min(1).max(240),number])).min(1).max(6)).min(1).max(20)},'Small structured table for comparisons or search results. Give every row exactly one cell per column. Keep cells short; never use for controls or long prose.'],
  Passage:[{ref,label:label.optional()},'One tappable cited note, with an optional short source label. Never copy the quote into props.'],
  PassageList:[grouped,'Filterable cited notes. Use groups [{id,label,refs:["s1"]}], optional selected:{"$state":"/topic"}. Group labels stay visible above their notes.'],
  Timeline:[grouped,'Dated passages, same props as PassageList, ordered by capture time.'],
  Chart:[grouped,'Horizontal bars counting distinct cited notes per group, never all search matches. Same props as PassageList.'],
  Choice:[{label,options:z.array(z.strictObject({id:key,label})).min(1),value:write},'Local filter options [{id,label}]. Bind value:{"$bindState":"/topic"} to an option id. Use all to show every group. Switching only changes this view and never sends a message.'],
  Range:[{label,min:number,max:number,step:number.positive(),unit:label.optional(),value:write},'Numeric slider, bind value to a numeric state key.'],
  Toggle:[{label,value:write},'Boolean switch. Use with visible on other elements.'],
  Checklist:[{label:label.optional(),items:z.array(z.strictObject({id:key,label,checked:write})).min(1).max(12)},'Checkable step list. Each item binds checked to a boolean state key with {"$bindState":"/step"}. Ticking updates this view only; it never saves, sends a message or performs an action. Use for a short set of steps the reader can follow in order.'],
  Estimate:[{label,formula:z.unknown().refine(v=>v!==undefined),unit:label.optional()},'Local numeric result. Formula is a number, {"$state":"/time"} or a nested prefix array like ["ceil",["divide",90,{"$state":"/time"}]]. Operators add, subtract, multiply, divide, min, max, floor, ceil, round. Explain assumptions in words.'],
  Draft:[{from:key},'Host follow-up and correction drafts for a Passage, list, chart, timeline or group of them. from is the element ID. Never sends.'],
  Replies:[{options:z.array(z.strictObject({id:key,text:replyText})).min(2).max(4),style:z.enum(['quiet','prominent']).optional(),label:label.optional()},'Bounded quick replies the reader can send with one tap. options are [{id,text}] with 2-4 entries written in the reader\'s voice. Clicking sends that exact text as their next message. quiet (default) suits ordinary follow-ups; prominent suits one consequential choice. Leave open questions in prose.']
};
// The same json-render catalog drives discovery and the strict prop boundary.
// Only two state directives are supported by every client in this profile.
const flatSchema=defineSchema(s=>({
  spec:s.object({
    root:s.string(),
    elements:s.record(s.object({
      type:s.ref('catalog.components'),props:s.propsOf('catalog.components'),
      children:{...s.array(s.string()),optional:true},visible:{...s.any(),optional:true}
    })),
    state:{...s.record(s.any()),optional:true}
  }),
  catalog:s.object({components:s.map({props:s.zod(),description:s.string()})})
}));
const catalog=defineCatalog(flatSchema,{components:Object.fromEntries(
  Object.entries(components).map(([name,[shape,description]])=>[name,{props:z.strictObject(shape),description}])
)});
const containers = new Set(['Stack','Columns','Disclosure']);
const element = z.strictObject({type:z.enum(catalog.componentNames),props:z.record(z.string(),z.unknown()),children:z.array(key).optional(),visible:read.optional()});
const schema = z.strictObject({root:key,elements:z.record(key,element),state:z.record(key,z.union([number,key,z.boolean()])).optional()});
const docs = Object.fromEntries(Object.entries(catalog.data.components).map(([name,{props,description}])=>[name,{
  props:Object.entries(props.shape).map(([k,v])=>k+(v.isOptional()?'?':'')),description
}]));
export const viewTools = [
  {name:'ui_catalog',description:'Inspect available json-render components and current inspected note handles. No new reads. Pass next_offset as offset for more.',inputSchema:{type:'object',properties:{offset:{type:'integer',minimum:0}},additionalProperties:false}},
  {name:'ui_present',description:'Prepare or replace an optional interactive view alongside a complete written answer. Use ui_catalog for exact props and note handles. spec is a JSON string with root, elements and optional state.',inputSchema:{type:'object',properties:{spec:{type:'string'}},required:['spec'],additionalProperties:false}},
  {name:'ui_clear',description:'Withdraw the prepared view without changing any data.',inputSchema:{type:'object',properties:{},additionalProperties:false}}
];
export const viewGuide=`
Interactive answers are available in this chat. Decide how the reader will use your answer before writing it. They do not need to ask for a UI.
If the reader would benefit from trying different assumptions, filtering a collection, comparing original passages or exploring a sequence, prefer an interactive view. Use ui_catalog for the vocabulary and available source handles, then ui_present to compose the useful controls and results. An interactive view is delivered only through ui_present. Check its response and repair invalid bindings or layout warnings if helpful.
Compose the view like a short reading page, not a pile of controls. Use Heading levels to set structure: level 1 for the view's title, level 2 for sections, level 3 for minor labels. Keep the main finding, result and cited evidence visible without a tap. Use Disclosure only for optional detail or supporting evidence; set open:true when it should be visible immediately, and never hide every section or the only interactive control inside closed disclosures. Use Columns for two items to compare; three or more stack in the chat column, so use Stack for a sequence. A Range can drive one or several Estimates, a Choice can filter a Timeline and Chart together, and Columns can place verified Passages side by side. Use Checklist for a short set of steps the reader can tick locally; never put destructive or saved actions into checklist items. Use Metric for a few headline numbers and Table for a compact comparison or search-result summary; keep cells short and put long explanations beside them. Label short lists and themes: one labelled Text line such as “Themes: Home · Cinema · On the train” reads better than unlabelled one-word rows. Label a Passage or PassageList group when the reader needs to tell sources apart, and show a cited passage in one place instead of repeating it in both a comparison and a list. A closed Disclosure should contain optional detail its label predicts; do not place unrelated visible blocks directly below a collapsed section. You can combine or omit any of these.
Reuse provided passages without searching again. Give a concise standalone takeaway and any important assumptions in prose. The client places the view after your answer. Refer to controls by label, not by position. Let the view carry the details instead of repeating them as a table or long list. Use the reader’s language for labels. Never show UI syntax or tool names in prose.
For a simple fact, a translation, a direct instruction or an answer where the view would only wrap prose in headings without giving something to inspect, compare, choose or calculate, respond in text alone. Respect requests for text only. Presentation cannot approve or execute actions.
When a closed next step would save the reader typing, add a Replies element with 2-4 short replies in the reader's voice. Clicking one sends it as their next message. Keep the quiet style for ordinary follow-ups; use prominent only for one consequential choice. Leave open questions in prose.`;
const identity=s=>[s.record_id.toLowerCase(),s.version,s.coordinate||'original_text'].join(':');
function inspected(input) {
  const rows=[...(input.sources||[]),...(input.scoped_analysis?.inspected||[])];
  for(const r of input.tool_state?.requests||[]){
    if(['tormie_cards','tormie-cards'].includes(r.connection_id)&&r.status==='complete'&&!r.evidence_withheld)
      for(const {ref} of inspectedPassages(r.tool,r.result))rows.push(ref);
  }
  const unique=new Map(rows.filter(s=>s?.record_id&&s.version).map(s=>[identity(s),s]));
  return Object.fromEntries([...unique.keys()].map((k,i)=>['s'+(i+1),k]));
}
function requireView(ok,reason){if(!ok)throw new Error(reason);}
function formula(expr,state,depth=0){
  requireView(depth<20,'Simplify this calculation.');
  if(typeof expr==='number')return number.parse(expr);
  if(!Array.isArray(expr))return number.parse(state[read.parse(expr).$state.slice(1)]);
  const [op,a,b]=expr;
  requireView(['add','subtract','multiply','divide','min','max','ceil','floor','round'].includes(op),'Unknown arithmetic operation.');
  const unary=['ceil','floor','round'].includes(op);
  requireView(expr.length===(unary?2:3),'Check operator arity.');
  const x=formula(a,state,depth+1),y=unary?0:formula(b,state,depth+1);
  return number.parse(({add:x+y,subtract:x-y,multiply:x*y,divide:x/y,min:Math.min(x,y),max:Math.max(x,y),
    floor:Math.floor(x),ceil:Math.ceil(x),round:Math.round(x)})[op]);
}

// Bound work per payload. No recursive references or implicit event handlers.
export function validateAnswer(spec,sources) {
  const view=schema.parse(spec),state=view.state??{},seen=new Set(),used=new Set(),controls=new Map();
  let at='root';
  function walk(id,depth){
    at=id;
    const node=view.elements[id];
    requireView(node&&!seen.has(id)&&depth<=16,'Use a tree with unique child IDs and at most 16 nested levels.');
    seen.add(id);
    const {type,children=[],visible}=node;
    requireView(containers.has(type)?children.length:!children.length,'Check children for '+type);
    const p=node.props=catalog.data.components[type].props.parse(node.props);
    if(visible)requireView(typeof state[visible.$state.slice(1)]==='boolean','Visibility needs boolean state.');
    const binding=p.value?.$bindState?.slice(1);
    if(binding){
      requireView(!controls.has(binding),'Use a single control per state key.');
      controls.set(binding,node);
      const initial=state[binding];
      if(type==='Range')requireView(Number.isFinite(initial)&&p.min<p.max&&p.step<=p.max-p.min&&initial>=p.min&&initial<=p.max&&
        (p.max-p.min)/p.step<1e9&&Math.abs((initial-p.min)/p.step-Math.round((initial-p.min)/p.step))<1e-7,'Check slider bounds, step and initial state.');
      if(type==='Toggle')requireView(typeof initial==='boolean','Initialize toggle with true or false.');
      if(type==='Choice')requireView(p.options.some(o=>o.id===initial)&&new Set(p.options.map(o=>o.id)).size===p.options.length,'Check choice IDs and initial selection.');
    }
    if(type==='Checklist'){
      requireView(new Set(p.items.map(item=>item.id)).size===p.items.length,'Checklist item IDs must be unique.');
      for(const item of p.items){
        const key=item.checked.$bindState.slice(1);
        requireView(!controls.has(key),'Use a single control per state key.');
        controls.set(key,node);
        requireView(typeof state[key]==='boolean','Initialize checklist items with true or false.');
      }
    }
    if(type==='Table'){
      requireView(new Set(p.columns.map(column=>column.id)).size===p.columns.length,'Table column IDs must be unique.');
      requireView(p.rows.every(row=>row.length===p.columns.length),'Every table row needs exactly one cell per column.');
    }
    if(type==='Estimate')formula(p.formula,state);
    if(type==='Replies')requireView(new Set(p.options.map(o=>o.id)).size===p.options.length&&new Set(p.options.map(o=>o.text)).size===p.options.length,'Give each reply a unique ID and text.');
    if(p.groups)requireView(new Set(p.groups.map(g=>g.id)).size===p.groups.length&&p.groups.every(g=>g.id!=='all'),'Group IDs must be unique. Reserve all for the selector.');
    for(const handle of p.ref?[p.ref]:(p.groups||[]).flatMap(g=>g.refs)){
      requireView(Object.hasOwn(sources,handle),'Unknown handle. Call ui_catalog after an exact note read.');
      used.add(handle);
    }
    for(const child of children)walk(child,depth+1);
  }
  try {
    walk(view.root,1);
    requireView(seen.size===Object.keys(view.elements).length,'Remove unused elements.');
    for(const [id,node] of Object.entries(view.elements)){
      at=id;
      const p=node.props;
      if(p.selected){
        const c=controls.get(p.selected.$state.slice(1));
        requireView(c?.type==='Choice'&&c.props.options.every(o=>o.id==='all'||p.groups.some(g=>g.id===o.id)),'Bind selected to matching Choice IDs.');
      }
      if(p.from){
        function includesSource(child){
          const item=view.elements[child];
          return !!(item.props.ref||item.props.groups||item.children?.some(includesSource));
        }
        requireView(seen.has(p.from)&&includesSource(p.from),'Draft requires an element with passages.');
      }
    }
    requireView(used.size<=20,'Choose up to 20 passages for the message citation window.');
    requireView(validateSpec(view).valid,'Invalid json-render structure.');
  } catch(error){
    const issue=error.issues?.[0];
    throw Error(at+': '+(issue?issue.path.join('.')+' '+issue.message:error.message));
  }
  return {version:1,spec:view,refs:Object.fromEntries([...used].map(h=>[h,sources[h]]))};
}

const controlTypes=new Set(['Choice','Range','Toggle','Checklist','Estimate','Draft','Replies']);
const contentTypes=new Set(['Heading','Text','Passage','PassageList','Timeline','Chart','Metric','Table','Estimate','Choice','Range','Toggle','Checklist','Replies','Draft']);
function layoutReview(view){
  const entries=Object.entries(view.elements);
  const columns=entries.filter(([,node])=>node.type==='Columns').map(([id,node])=>id+':'+node.children.length);
  const disclosures=entries.filter(([,node])=>node.type==='Disclosure');
  const open=disclosures.filter(([,node])=>node.props.open).length;
  const hidden=new Set();
  const hide=id=>{for(const child of view.elements[id]?.children||[]){if(hidden.has(child))continue;hidden.add(child);hide(child);}};
  for(const [id,node] of disclosures)if(!node.props.open)hide(id);
  const containsControl=id=>{const node=view.elements[id];return controlTypes.has(node.type)||(node.children||[]).some(containsControl);};
  const warnings=[];
  for(const [id,node] of entries){
    if(node.type==='Columns'&&node.children.length>2)
      warnings.push(id+': '+node.children.length+' children will stack in a chat column. Use two children to compare or Stack for a sequence.');
    if(node.type==='Disclosure'&&!node.props.open&&node.children.some(containsControl))
      warnings.push(id+': closed Disclosure hides controls. Keep controls visible or set open:true.');
  }
  if(disclosures.length && !entries.some(([id,node])=>!hidden.has(id)&&contentTypes.has(node.type)))
    warnings.push('Every content section starts closed. Keep the main finding visible or set open:true.');
  const quoteRefs=new Map();
  for(const [,node] of entries){
    const keys=node.type==='Passage'&&node.props.ref?[node.props.ref]:['PassageList','Timeline'].includes(node.type)?(node.props.groups||[]).flatMap(group=>group.refs):[];
    for(const handle of keys)quoteRefs.set(handle,(quoteRefs.get(handle)||0)+1);
  }
  for(const [handle,count] of quoteRefs)if(count>1)
    warnings.push(handle+': shown in '+count+' places. Show a cited passage once; use PassageList groups to label or filter it instead of repeating it.');
  const interactive=entries.some(([,node])=>controlTypes.has(node.type));
  const cited=entries.some(([,node])=>!!(node.props.ref||node.props.groups));
  const structured=entries.some(([,node])=>node.type==='Table'||node.type==='Metric');
  if(!interactive&&!cited&&!structured)warnings.push('This view has no control or cited passage. Plain text may read better.');
  const review={columns,disclosures:{open,closed:disclosures.length-open},interactive,cited};
  if(warnings.length)review.warnings=warnings;
  return review;
}

export function presentAnswer(input,name,args) {
  if(name==='ui_catalog'){
    const rows=Object.entries(inspected(input));
    const start=Number.isSafeInteger(args?.offset)&&args.offset>=0?args.offset:0, end=start+40;
    return {version:1,components:docs,refs:Object.fromEntries(rows.slice(start,end)),
      ...(end<rows.length?{next_offset:end}:{}),
    format:'{root:"main",elements:{main:{type:"Stack",props:{},children:["title"]},title:{type:"Heading",props:{text:"Example",level:2}}},state:{}}. Use alphanumeric keys beginning with a letter. Heading level is 1 (title), 2 (section, default) or 3 (minor). Optional visible:{"$state":"/flag"} on elements. Set initial state for every binding. Note handles map to record:version:layer. Use at most 20 distinct citations across the view and the written answer. Long passages may be excerpted. Use group IDs other than all.'};
  }
  delete input.answer_view;
  if(name==='ui_clear')return {status:'cleared'};
  try {
    requireView(typeof args.spec==='string'&&Buffer.byteLength(args.spec)<=32768,'Use a JSON string up to 32 KiB.');
    input.answer_view=validateAnswer(JSON.parse(args.spec),inspected(input));
    return {status:'prepared',components:Object.keys(input.answer_view.spec.elements).length,layout:layoutReview(input.answer_view.spec)};
  } catch(error) {
    return {status:'invalid',reason:String(error.message).slice(0,320),repair:'Check ui_catalog and replace the spec or use text alone.'};
  }
}

// Only a committed assistant message can publish a view. Store bindings rather
// than extra copies of note bodies. Resolve dates from the exact saved revision.
export function finishAnswer(store,user,input,sources){
  const view=input.answer_view;
  if(!view)return;
  delete input.answer_view;
  const allowed=projectCitationSources({input,sources})??[];
  const dates={};
  for(const [handle,key] of Object.entries(view.refs)){
    const source=allowed.find(s=>identity(s)===key&&s.quote?.trim());
    if(!source)return;
    try {
      dates[handle]=source.captured_at??store.readAgentSourceRevision(user,source.record_id,source.version).original.captured_at;
    } catch {return;}
  }
  input.answer_view={...view,dates};
}

// Symbol properties are excluded from serialized tool, sync and model data.
export const privateAnswerView=Symbol('answer_view');

// Showing an existing reply to its owner does not grant a model a new read.
// Revalidate the committed passages against today's exclusions and revisions.
export function visibleAnswerView(store,user,message){
  const view=message[privateAnswerView];
  if(!view||message.evidence_withheld||message.status!=='complete')return;
  try {
    const sources=new Map((message.citation_sources??[]).map(s=>[identity(s),s]));
    for(const key of Object.values(view.refs)){
      const source=sources.get(key);
      if(!source?.quote)return;
      const [verified]=store.validateSources(user,[source],{includeInspectedRange:true});
      if(identity(verified)!==key||verified.source_hash!==source.source_hash)return;
    }
    return view;
  } catch {return;}
}
