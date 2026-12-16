import {isStopReplyCommand} from '../../web/workspace-chat-tools.mjs';
import {createMovingDay} from '../web/moving-day.mjs';
import {createReinstallPanel} from '../web/moving-day-settings.mjs';
import {createChatKeyboard} from '../../web/chat-keyboard.mjs';
import {cardInsightTarget} from '../web/card-insight.mjs';
import {voiceRecordMarkup} from '../../web/voice-player.mjs';
import * as desktopView from '../../web/desktop-view.mjs';
import * as insightSources from '../../web/insight-sources.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createTagNavigation } from '../web/tag-navigation.mjs';
import { createCaptureEditor } from '../web/capture-editor.mjs';
import { markdown } from '../web/markdown.mjs';
import * as mentions from '../web/mentions.mjs';
import { agentReadiness, localConnection } from '../web/agent-readiness.mjs';
import { active, workStatus as label, workCard, workIdentity, sourceSnapshot, workSources } from '../web/work-card.mjs';

// Execute the real client event handlers in a DOM-free harness. No browser, account
// session, model, or archive is involved in this delayed-input boundary check.
function surface(search = '') {
  const events = new Map(); const elements = []; const frames = [];
  const root = { clears: 0, replaceChildren() { this.clears++; for (const element of elements) element.isConnected=false; } };
  const overlay = { replaceChildren() {} }; const toast = { textContent:'' }; const save={disabled:true,clicks:0,setAttribute(){},click(){this.clicks++;}};
  const document = { documentElement:{classList:{toggle(){}}}, addEventListener(name,fn){events.set(name,fn);},
    querySelector(selector){return selector==='#app'?root:selector==='#overlay'?overlay:selector==='#toast'?toast:selector==='#sidebar-more-menu'?null:elements.find(element=>'#'+element.id===selector)||save;}, querySelectorAll(){return [];} };
  const window = { addEventListener(){} };
  const context = vm.createContext({isStopReplyCommand,createMovingDay,createReinstallPanel,createChatKeyboard,cardInsightTarget,...desktopView,...insightSources,createCardCitations:()=>({reset(){},reconcile(){}}),createRecordTrash:()=>({reset(){}}),voiceRecordMarkup,document,window,createTagNavigation,createCaptureEditor,createInlineCardEditor:()=>({attach(){},beforeRender(){},reset(){},isEditing(){return false;},orphan(){return null;}}),createDiscussionLayout:()=>({attach(){},reset(){}}),createSidebarLayout:()=>({attach(){},reset(){},dismiss(){},toggle(){}}),createCaptureLayout:()=>({attach(){},reset(){}}),createCardMenu:()=>({close(){}}),recordLink:()=>'',createMacWorkspaceHost:()=>({keepWritingDraft:async()=>{},prepareBoundary:async()=>{},dispose:async()=>{}}),...mentions,agentReadiness,active,label,workCard,workIdentity,sourceSnapshot,workSources,localConnection,crypto:{randomUUID},location:{search,pathname:'/',hash:''},URLSearchParams,Map,Set,structuredClone,markdown,icon:()=>'',console,setTimeout,clearTimeout,cancelAnimationFrame:id=>{if(id>0&&id<=frames.length)frames[id-1]=()=>{};},requestAnimationFrame:fn=>frames.push(fn)});
  let source=readFileSync(new URL('../web/app.mjs',import.meta.url),'utf8').replace(/^import .+;\n/gm,'');
  source=source.slice(0,source.lastIndexOf('\nrender();\ntry { const bootstrap'));
  vm.runInContext(source,context);
  const get=code=>vm.runInContext(code,context);
  return {get,events,root,frames,save,input(value,id='capture'){const element={id,value,isConnected:true,selectionStart:value.length,selectionEnd:value.length,matches:selector=>selector==='input,textarea',focus(){},setRangeText(text,start,end){this.value=this.value.slice(0,start)+text+this.value.slice(end);this.selectionStart=this.selectionEnd=start+text.length;}};elements.push(element);return element;}};
}
function owner(key,generation=1){return {workspaceKey:key,account:{workspaceKey:key,generation,status:'signed_in'},host:{},records:[],agents:[],threads:[],runs:[]};}

test('each Agent stays visible beside its source and older active work retains its version',()=>{
  const f=surface(),app=f.get('app');app.state=owner('synthetic:work');
  app.state.agents=[{id:'one',name:'One'},{id:'two',name:'Two'}];
  app.state.threads=[{id:'old',recordId:'note',recordVersion:1,agentId:'one',messages:[]},{id:'current',recordId:'note',recordVersion:2,agentId:'one',messages:[]},{id:'second',recordId:'note',recordVersion:2,agentId:'two',messages:[]}];
  app.state.runs=[{id:'active',threadId:'old',agentId:'one',status:'running',activity:[{label:'Reading the selected source'}]},{id:'done',threadId:'current',agentId:'one',status:'completed',text:'A short response.'},{id:'failed',threadId:'second',agentId:'two',status:'failed',text:'Partial response.'}];
  const entries=f.get('recordWorkEntries')({id:'note',version:2});
  assert.equal(entries.length,3);assert.equal(entries[0].run.id,'active');
  const html=f.get('recordWorkMarkup')({id:'note',version:2});
  assert.match(html,/Based on version 1/);assert.match(html,/Reading the selected source/);
  assert.match(html,/Open One reply/);assert.match(html,/Open Two reply/);
  assert.match(html,/review and ask again/);
  assert.equal(f.get('recordWorkMarkup')({id:'ordinary',version:1}),'');
});

test('a queued follow-up cannot hide current work or duplicate the open discussion',()=>{
  const f=surface(),app=f.get('app');app.state=owner('synthetic:queue');
  app.state.agents=[{id:'pi',name:'Pi',kind:'pi'}];
  app.state.threads=[{id:'thread',recordId:'note',recordVersion:1,agentId:'pi',messages:[]}];
  app.state.runs=[{id:'live',threadId:'thread',status:'running',text:'In progress'},
    {id:'waiting',threadId:'thread',status:'queued'}];
  const item={id:'note',version:1};
  Object.assign(app,{selectedRecord:'note',selectedThread:'thread',hideInspector:false});
  const html=f.get('recordWorkMarkup')(item);
  assert.match(html,/record-work-live/);
  assert.doesNotMatch(html,/Waiting|work-facets|No reply yet|In progress/);
  app.hideInspector=true;
  assert.match(f.get('recordWorkMarkup')(item),/work-facets/);
  app.state.runs[0].status='completed';
  assert.equal(f.get('recordWorkEntries')(item)[0].run.id,'waiting');
});

test('result excerpts omit headings without rewriting the saved output',()=>{
  const f=surface();const text='# A title\n\nKeep the original words.\n\n## Next step\nTry a small change.';
  assert.equal(f.get('workExcerpt')(text),'Keep the original words.');
  assert.equal(text.startsWith('# A title'),true);
});

test('a recent follow-up in an earlier thread is the latest work for that Agent',()=>{
  const f=surface(),app=f.get('app');app.state=owner('synthetic:work');
  app.state.threads=[{id:'early',recordId:'note',recordVersion:2,agentId:'one'},{id:'later',recordId:'note',recordVersion:2,agentId:'one'}];
  app.state.runs=[{id:'first',threadId:'early',status:'completed'},{id:'older-reply',threadId:'later',status:'completed'},{id:'new-followup',threadId:'early',status:'completed'}];
  assert.equal(f.get('recordWorkEntries')({id:'note',version:2})[0].run.id,'new-followup');
});

test('an account transition immediately hides an active composition and ignores its late text events',()=>{
  const f=surface();const app=f.get('app');app.state=owner('account:a');app.capture='Earlier A draft';
  const input=f.input('Unfinished A composition');f.events.get('compositionstart')({target:input});
  f.get('resetWorkspace')(owner('account:b',2).account);
  assert.ok(f.root.clears>0);assert.equal(input.isConnected,false);assert.equal(f.get('composing'),false);
  f.events.get('compositionend')({target:input});f.events.get('input')({target:input});
  assert.equal(app.capture,'');assert.equal(app.state.workspaceKey,'account:b');
  assert.equal(f.get('draftOwners').get('account:a').capture,'Unfinished A composition');
});

test('ordinary composition defers rendering and retains the committed draft for its same owner',()=>{
  const f=surface();const app=f.get('app');app.state=owner('account:a');const input=f.input('一段还没有写完的想法');
  f.events.get('compositionstart')({target:input});f.get('render')();
  assert.equal(f.get('deferredRender'),true);assert.equal(f.root.clears,0);
  f.events.get('compositionend')({target:input});assert.equal(app.capture,input.value);assert.equal(f.get('composing'),false);assert.equal(f.frames.length,1);
});

test('ordinary notes with incomplete Markdown headings render safely without interpreting raw HTML',()=>{
  for(const text of ['# ','## \t','###\t','A note\n\n# \n\nStill writing.','# A title\n\n## \t\n<script>original</script>']){
    const original=text;const html=markdown(text);assert.equal(text,original);assert.equal(typeof html,'string');assert.ok(!html.includes('<script>'));
  }
});

test('note presentation preserves authored soft line breaks',()=>{ assert.equal(markdown('First line\nSecond line',{preserveLineBreaks:true}),'<p>First line<br>Second line</p>'); });

test('quote presentation remains distinct and does not execute original markup',()=>{
  assert.equal(markdown('> A quiet thought\n> **Keep it**'),'<blockquote><p>A quiet thought <strong>Keep it</strong></p></blockquote>');
  assert.ok(!markdown('> <script>original</script>').includes('<script>'));
  assert.ok(markdown('>'.repeat(2000)+' An unfinished quote').includes('An unfinished quote'));
});

test('saved Markdown supports nested lists, tasks, links, escaped tables and literal code safely',()=>{
  const source='## A heading\n\n- Parent\n  - Child\n\n- [ ] Read\n- [x] Write\n\n~~Earlier~~ [Reference](https://example.com)\n\n| Key | Value |\n| --- | --- |\n| a\\|b | **Good** |\n\n```js\nconst example = "**literal**";\n```';
  const result=markdown(source);
  assert.match(result,/<li><p>Parent<\/p><ul>/); assert.match(result,/<li>Child<\/li>/);
  assert.match(result,/type="checkbox" disabled/); assert.match(result,/ checked/);
  assert.match(result,/<s>Earlier<\/s>/); assert.match(result,/href="https:\/\/example.com"/); assert.match(result,/noopener noreferrer/);
  assert.match(result,/<td>a\|b<\/td>/); assert.match(result,/<code class="language-js">/); assert.match(result,/\*\*literal\*\*/);
  const unsafe=markdown('[Go](javascript:alert(1))\n\n<script>attack()</script>\n\n![Private image](https://example.com/pixel.png)');
  assert.ok(!unsafe.includes('href="javascript:')); assert.ok(!unsafe.includes('<script>')); assert.ok(!unsafe.includes('<img'));
  assert.equal(source.includes('- [x] Write'),true);
});

test('a delayed save acknowledgement retains text written after submission',async()=>{
  const f=surface(); const app=f.get('app'); app.state=owner('account:a'); app.capture='Submitted thought';
  f.get("render=()=>{}; refreshView=async()=>{}; toast=()=>{};");
  let resolve; let payload;
  f.get('api=(path,input)=>globalThis.pendingSave(path,input)');
  f.get('globalThis').pendingSave=(path,input)=>{payload=input;return new Promise(done=>{resolve=done;});};
  const control={dataset:{action:'save-record'}};
  const pending=f.events.get('click')({target:{isConnected:true,closest:selector=>selector==='[data-action]'?control:null}});
  app.capture='Submitted thought and a newer idea';
  resolve({state:owner('account:a'),recordId:'new'}); await pending;
  assert.equal(payload.text,'Submitted thought');
  assert.equal(app.capture,'Submitted thought and a newer idea');
});


test('capture shortcut saves once, prevents an extra newline, and ignores retired or composing editors',()=>{
  const f=surface();f.get('app').state=owner('account:a');const input=f.input('A draft');let prevented=0;
  const key={target:input,key:'Enter',metaKey:true,preventDefault(){prevented++;}};
  f.events.get('keydown')(key);assert.equal(f.save.clicks,1);assert.equal(prevented,1);
  f.events.get('compositionstart')({target:input});f.events.get('keydown')({...key,isComposing:true});assert.equal(f.save.clicks,1);
  f.get('resetWorkspace')(owner('account:b',2).account);f.events.get('keydown')(key);assert.equal(f.save.clicks,1);
});


test('editing a resource prevents native form navigation even when a named id field shadows form.id',async()=>{
 const f=surface();let submitted;let prevented=0;
 f.get('globalThis').captureForm=form=>{submitted=form;};
 f.get('submitCapabilityForm=async form=>captureForm(form)');
 const form={id:{value:'resource-id'},isConnected:true,getAttribute:name=>name==='id'?'cap-skill-form':null};
 await f.events.get('submit')({target:form,preventDefault(){prevented++;}});
 assert.equal(prevented,1);assert.equal(submitted,form);
 form.isConnected=false;submitted=null;
 await f.events.get('submit')({target:form,preventDefault(){prevented++;}});
 assert.equal(prevented,2);assert.equal(submitted,null);
});


test('clean abilities rebase on accepted revisions while dirty conflicts require explicit reload',async()=>{
 const f=surface(),app=f.get('app');app.state=owner('account:a');
 app.state.library={skills:[],connections:[]};
 const agent={id:'a',revision:1,capabilities:{skills:[],connections:[]},abilities:{skills:[],connections:[],appliedRevision:1}};app.state.agents=[agent];
 const first=f.get('abilityDraft')(agent.id);assert.equal(first.expectedRevision,1);
 agent.revision=2;const second=f.get('abilityDraft')(agent.id);assert.equal(second.expectedRevision,2);assert.notEqual(second,first);
 second.dirty=true;agent.revision=3;
 assert.equal(f.get('abilityDraft')(agent.id),second);assert.equal(f.get('capabilityViewState')(agent.id).agents[0].abilities.conflict,true);
 f.get('render=()=>{}');await f.get('handleCapabilityAction')({dataset:{capAction:'reload-abilities',agentId:agent.id}});
 assert.equal(f.get('abilityDraft')(agent.id).expectedRevision,3);assert.equal(f.get('abilityDraft')(agent.id).dirty,false);
});


test('an obsolete preview URL cannot filter the workspace on launch',()=>{
 const f=surface('?native=1&q=obsolete');
 assert.equal(f.get('native'),true);
 assert.equal(f.get('app').search,'');
});

test('returning to Notes clears a filter and ignores its delayed result without touching the capture draft',async()=>{
 const f=surface(),app=f.get('app');app.state=owner('account:a');app.state.recordsRevision='same';app.capture='An unsaved thought';app.search='synthetic-query';app.reviewMode=true;app.searchResult=[];
 f.get('render=()=>{}');let done;
 f.get('globalThis').fetchPage=()=>new Promise(resolve=>{done=resolve;});f.get('api=()=>fetchPage()');
 const pending=f.get('searchRecords')();
 const nav={dataset:{action:'nav',page:'records'}};
 await f.events.get('click')({target:{isConnected:true,closest:selector=>selector==='[data-action]'?nav:null}});
 done({revision:'same',records:[{id:'filtered'}],nextOffset:null});await pending;
 assert.equal(app.search,'');assert.equal(app.searchResult,null);assert.equal(app.reviewMode,false);assert.equal(app.capture,'An unsaved thought');
});

test('a filtered list identifies itself and offers a clear path back to the full account feed',()=>{
 const f=surface(),app=f.get('app');app.state=owner('account:a');app.state.account.status='local_archive';app.state.recordsTotal=5024;
 app.state.records=[{id:'normal',text:'An ordinary note.',version:1,createdAt:'2026-11-09T10:00:00Z'},{id:'match',text:'synthetic-query synthetic note.',version:1,createdAt:'2026-11-09T11:00:00Z'}];
 app.search='synthetic-query';let html=f.get('recordsPane')();
 assert.match(html,/note-filter-context">Search results<\/span>/);assert.match(html,/aria-label="Show all notes"/);assert.ok(!html.includes('An ordinary note.'));
 f.get('clearRecordFilter')();html=f.get('recordsPane')();
 assert.match(html,/data-action="toggle-note-filter"/);assert.match(html,/data-brand>Tormie<\/span>/);assert.ok(html.includes('An ordinary note.'));assert.doesNotMatch(html,/of 5,024 notes/);
});

const testAgents=()=>[{id:'tormie',name:'Tormie',kind:'tormie',enabled:true,accountSetup:{status:'ready'}},{id:'pi-reading',name:'Pi',kind:'pi',enabled:true}];
function mentionSurface(){const f=surface(),app=f.get('app');app.state=owner('account:a');app.state.agents=testAgents();app.state.host.connected=true;app.recipient='none';f.get('render=()=>{};refreshView=async()=>{};toast=()=>{};');return {...f,app};}
function click(f,action,extra={}){const control={dataset:{action,...extra}};return f.events.get('click')({target:{isConnected:true,closest:selector=>selector==='[data-action]'?control:null}});}

test('an authored picker selection freezes an owned ID and exact range without sending',()=>{
 const f=mentionSurface();let sent=0;f.get('globalThis').sent=()=>{sent++;};f.get('api=()=>sent()');
 const input=f.input('@Tor Read this','reply');input.selectionStart=input.selectionEnd=4;f.app.reply=input.value;
 f.get('updateMentionQuery')('reply',{text:input.value,caret:4,collapsed:true,inputType:'insertText'});
 f.get('chooseMention')('tormie','reply');
 assert.equal(sent,0);assert.equal(input.value,'@Tormie Read this');assert.equal(f.app.reply,input.value);
 const envelope=f.get("composerEnvelope('reply')");assert.deepEqual(envelope.recipient_agent_ids,['tormie']);assert.deepEqual(envelope.mentions[0].range_utf16,[0,7]);
 f.app.state.agents[0].name='Renamed';assert.equal(f.get("composerEnvelope('reply')").mentions[0].display,'Tormie');
});
test('paste, email, code and committed IME text never select recipients',()=>{
 const f=mentionSurface();for(const [text,inputType,isComposing] of [['@Tormie hello','insertFromPaste',false],['x@Tormie','insertText',false],['`@Tormie','insertText',false],['@Tormie','insertText',true]]) {
  f.get('updateMentionQuery')('reply',{text,caret:text.length,collapsed:true,inputType,isComposing});assert.equal(f.app.mentionQuery,null);assert.equal(f.app.replyEnvelope.recipient_agent_ids.length,0);
 }
});
test('Save only removes dispatch metadata while retaining literal authored mentions',async()=>{
 const f=mentionSurface();f.app.capture='@Tormie Keep the original';f.app.captureEnvelope={recipient_agent_ids:['tormie'],mentions:[{agent_id:'tormie',display:'Tormie',range_utf16:[0,7]}],dispatch_mode:'single'};f.app.recipient='mentions';
 await click(f,'save-only');assert.equal(f.app.capture,'@Tormie Keep the original');assert.equal(f.app.captureEnvelope.recipient_agent_ids.length,0);
 let payload;f.get('globalThis').store=input=>{payload=input;return {state:f.app.state,recordId:'new'};};f.get('api=(path,input)=>store(input)');await click(f,'save-record');
 assert.equal(payload.text,'@Tormie Keep the original');assert.equal(payload.dispatch_mode,'none');assert.equal(payload.reception,'none');assert.equal(payload.recipient_agent_ids.length,0);
});
test('unavailable recipients retain draft and a separate mode is deliberate before multi-send',async()=>{
 const f=mentionSurface();f.app.capture='A synthetic request';f.app.recipient='mentions';f.app.captureEnvelope={recipient_agent_ids:['tormie','pi-reading'],mentions:[],dispatch_mode:null};
 let count=0,payload;f.get('globalThis').store=input=>{count++;payload=input;return {state:f.app.state,recordId:'new'};};f.get('api=(path,input)=>store(input)');
 await click(f,'save-record');assert.equal(count,0);assert.equal(f.app.capture,'A synthetic request');
 await click(f,'ask-separately',{composer:'capture'});f.app.state.host.connected=false;await click(f,'save-record');assert.equal(count,0);assert.equal(f.app.capture,'A synthetic request');
 f.app.state.host.connected=true;await click(f,'save-record');assert.equal(count,1);assert.equal(payload.dispatch_mode,'separate');assert.deepEqual(payload.recipient_agent_ids,['tormie','pi-reading']);
});
test('followup recipients use the current exact card revision and keep send failures',async()=>{
 const f=mentionSurface();f.app.state.records=[{id:'card',version:2,text:'Current text'}];f.app.state.threads=[{id:'tormie-thread',recordId:'card',recordVersion:1,agentId:'tormie'}];f.app.selectedRecord='card';f.app.renderedThread='tormie-thread';f.app.renderedGeneration=0;f.app.reply='@Pi Read this version';f.app.replyEnvelope={recipient_agent_ids:['pi-reading'],mentions:[{agent_id:'pi-reading',display:'Pi',range_utf16:[0,3]}],dispatch_mode:'single'};
 let payload,receipt;f.get('globalThis').dispatch=input=>{payload=input;throw new Error('Synthetic offline');};f.get('api=(path,input)=>dispatch(input)');
 await click(f,'send-reply');assert.equal(payload.record_version,1);assert.equal(payload.runtime_generation,0);assert.equal(payload.recipient_agent_ids[0],'pi-reading');assert.equal(f.app.reply,'@Pi Read this version');receipt=payload.receipt;
 await click(f,'send-reply');assert.equal(payload.receipt,receipt);
});
test('tool results show exact sources and distinguish inferred groups and literal coverage',()=>{
 const f=mentionSurface(),result={semantic_available:false,query_info:{fallback_reason:'no_supported_concept'},groups:[{title:'<An inferred group>',members:[{record_id:'source',version:2}]}],evidence:[{ref:{record_id:'source',version:2},preview:'A synthetic original.'}],coverage:{included:1,omitted:2}};
 const html=f.get('cardResultMarkup')({name:'tormie_context_build',id:'receipt',result:{structuredContent:{data:result}}},'run');
 assert.match(html,/Keyword results for this query/);assert.match(html,/1 included · 2 omitted/);assert.match(html,/Inferred group/);assert.match(html,/data-version="2"/);assert.match(html,/Save topic/);assert.match(html,/&lt;An inferred group&gt;/);assert.ok(!html.includes('<An inferred group>'));
 assert.equal(f.get('cardResultMarkup')({name:'tormie_notes_search',result:{items:{malformed:true}}}), '');
 assert.match(f.get('cardResultMarkup')({name:'tormie_notes_read',result:{content:[{type:'text',text:JSON.stringify({ref:{record_id:'source',version:1},text:'Synthetic original'})}]}}),/data-version="1"/);
});
test('authored metadata is restored only with its own workspace draft',()=>{
 const f=mentionSurface();f.app.capture='@Tormie Read this';f.app.recipient='mentions';f.app.captureEnvelope={recipient_agent_ids:['tormie'],mentions:[{agent_id:'tormie',display:'Tormie',range_utf16:[0,7]}],dispatch_mode:'single'};
 f.get('resetWorkspace')(owner('account:b',2).account);assert.equal(f.app.captureEnvelope.recipient_agent_ids.length,0);
 f.get('resetWorkspace')(owner('account:a',3).account);assert.equal(f.app.capture,'@Tormie Read this');assert.equal(f.app.captureEnvelope.mentions[0].agent_id,'tormie');assert.equal(f.app.recipient,'mentions');
});

test('choosing Tormie or Pi starts exact-version analysis directly and rapid selection cannot send twice',async()=>{
 for(const id of ['tormie','pi-reading']){
  const f=mentionSurface();f.app.state.records=[{id:'card',text:'Synthetic original',version:3}];f.app.selectedRecord='card';f.app.modal={type:'invite'};
  let finish,count=0,payload;f.get('globalThis').dispatch=(path,input)=>{count++;payload={path,input};return new Promise(resolve=>{finish=()=>resolve({state:f.app.state,threadId:'thread'});});};f.get('api=(path,input)=>dispatch(path,input);renderModal=()=>{}');
  const first=click(f,'invite-agent',{id});await click(f,'invite-agent',{id});
  assert.equal(count,1);assert.equal(payload.path,'records/card/invite');assert.equal(payload.input.agentId,id);assert.equal(payload.input.expectedVersion,3);assert.equal(payload.input.text,undefined);
  finish();await first;assert.equal(f.app.modal,null);assert.equal(f.app.hideInspector,false);assert.equal(f.app.selectedThread,'thread');
 }
});

test('reply language settings save independently of runs and ignore a result from a departed workspace',async()=>{
 const f=mentionSurface();f.app.state.preferences={replyLanguage:'auto'};f.app.modal={type:'account'};f.get('renderModal=()=>{}');
 let finish,payload;f.get('globalThis').patch=(path,input,method)=>{payload={path,input,method};return new Promise(resolve=>{finish=resolve;});};f.get('api=(path,input,method)=>patch(path,input,method)');
 const pending=f.get('saveReplyLanguage')('zh-Hans');assert.equal(f.app.modal.preferenceSaving,true);assert.equal(payload.path,'preferences');assert.equal(payload.method,'PATCH');assert.equal(f.app.state.runs.length,0);
 finish({...f.app.state,preferences:{replyLanguage:'zh-Hans'}});await pending;assert.equal(f.app.state.preferences.replyLanguage,'zh-Hans');assert.equal(f.app.modal.preferenceSaved,true);
 const second=f.get('saveReplyLanguage')('en');f.get('resetWorkspace')(owner('account:b',2).account);const expected=f.app.state;
 finish({...expected,workspaceKey:'account:a',preferences:{replyLanguage:'en'}});await second;assert.equal(f.app.state.workspaceKey,'account:b');assert.equal(f.app.state.preferences?.replyLanguage,undefined);
});

test('an uncertain note save retries the same intent with its original receipt and separates an authored request',async()=>{
 const f=mentionSurface(),sent=[];
 f.app.capture='A synthetic request';f.app.recipient='tormie';
 f.app.captureEnvelope={recipient_agent_ids:['tormie'],mentions:[],dispatch_mode:'single'};
 f.get('globalThis').uncertain=input=>{sent.push(structuredClone(input));throw Error('Unconfirmed fixture');};
 f.get('api=(path,input)=>uncertain(input)');
 await click(f,'save-record');await click(f,'save-record');
 f.app.recipient='mentions';await click(f,'save-record');
 assert.equal(sent.length,3);
 assert.equal(sent[0].receipt,sent[1].receipt);assert.notEqual(sent[1].receipt,sent[2].receipt);
 assert.equal(sent[0].capture_intent,'feedback');assert.equal(sent[2].capture_intent,undefined);
 assert.deepEqual(sent[0].recipient_agent_ids,sent[2].recipient_agent_ids);assert.equal(sent[0].text,sent[2].text);
});

test('the next visible-note refresh can recover record work after an outage without a sync revision change',async()=>{
 const f=mentionSurface();
 f.app.state.account.capabilities={conversation_context_management:true};f.app.state.records=[{id:'visible',cloud:true}];f.app.page='records';
 const bounds=()=>({top:10,bottom:100}),card={dataset:{record:'visible'},getBoundingClientRect:bounds};
 f.get('globalThis').viewport={clientHeight:200,getBoundingClientRect:bounds,querySelectorAll:()=>[card]};
 let calls=0;const work=[{record_id:'visible',run_id:'work',status:'pending'}];
 f.get('globalThis').readVisible=async ids=>{assert.deepEqual(Array.from(ids),['visible']);if(++calls===1)throw Error('Temporary failure');return {work};};
 f.get('recordViewport=()=>viewport;accountWorkspace=()=>({recordWork:readVisible})');
 async function refresh(){f.get('scheduleAccountWork')();await f.frames.shift()();}
 await refresh();await refresh();await refresh();
 assert.equal(calls,2);assert.deepEqual(f.get("accountWork.rows.get('visible')"),work);
});
