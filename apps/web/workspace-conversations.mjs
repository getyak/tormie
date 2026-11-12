import {createAccountConversation} from './account-conversation.mjs';
import {workspaceIdentity,identityKey} from './workspace-drafts.mjs';

function element(tag,text) {
  const node=document.createElement(tag);
  if(text!==undefined)node.textContent=text;
  return node;
}
const coordinate=record=>record.meta?.text_layer==='derived_transcript'?'derived_transcript':'original_text';
function exact(source) {
  return {record_id:source.record_id,version:source.version,...(source.coordinate?{coordinate:source.coordinate}:{})};
}
function snapshot(result,version) {
  return result.record?.version===version ? result.record : result.versions?.find(row=>row.version===version)?.snapshot;
}

// All network mutations use the captured account and view. The existing account
// composer alone owns files, message delivery, polling and approval decisions.
export function createConversationWorkspace(options) {
  const {root,drafts,request,getIdentity,onNavigate}=options;
  const owner=workspaceIdentity(getIdentity()), ownerKey=identityKey(owner);
  const managed=options.capabilities?.conversation_context_management===true;
  let serial=0,listSerial=0,chat=null,disposed=false,target=null,context=null,selection={},search='',filter='All',cursor=null;
  const live=token=>!disposed && token===serial && identityKey(workspaceIdentity(getIdentity()))===ownerKey;
  const assertLive=token=>{if(!live(token))throw new Error('This conversation changed. Open it again.');};
  const status=element('p');status.setAttribute('role','status');
  const shelf=element('details'),summary=element('summary','Conversations'),directory=element('section');
  shelf.className='conversation-directory';shelf.append(summary,directory);
  const tools=element('div'),panel=element('section'),detail=element('div');
  tools.className='discussion-toolbar';panel.className='discussion-inspection';detail.className='discussion-detail';
  root.classList.add('discussion-workspace');root.append(shelf,tools,status,panel,detail);
  function button(label,fn) {
    const node=element('button',label);node.type='button';
    node.onclick=async()=>{const token=serial;try{assertLive(token);await fn();}catch(error){if(live(token))status.textContent=error.message;}};
    return node;
  }
  async function call(path,opts={},token=serial) {
    assertLive(token);
    const result=await request(path,{...opts,identity:owner,expectedOrigin:owner.origin,expectedGeneration:owner.generation,expectedUserID:owner.userId});
    assertLive(token);return result;
  }
  const write=(path,method,body,key=crypto.randomUUID())=>call(path,{method,body,idempotencyKey:key});
  const remembered='conversation-last-selection';
  async function choose(row) {
    const value=row?.is_primary?{daily:true}:row?{conversationID:row.id,agentID:row.agent_id}: {daily:true};
    await drafts.save(remembered,value);await open(value);
  }
  async function list(more=false) {
    const ticket=++listSerial;
    const params=new URLSearchParams({view:'workspace',q:search,limit:'30',archived:String(filter==='Archived')});
    if(more && cursor)params.set('cursor',cursor);
    const result=await call('/conversations?'+params);if(ticket!==listSerial)return;
    if(!more) {
      directory.replaceChildren();
      const input=element('input');input.type='search';input.placeholder='Search conversations';input.setAttribute('aria-label',input.placeholder);input.value=search;
      const form=element('form');form.append(input,button('Search',()=>{search=input.value;return list();}));
      form.onsubmit=e=>{e.preventDefault();form.querySelector('button').click();};
      const select=element('select');select.setAttribute('aria-label','Conversation filter');
      for(const value of ['All','Needs attention','Archived'])select.append(element('option',value));
      select.value=filter;select.onchange=()=>{filter=select.value;list().catch(error=>{if(live(serial))status.textContent=error.message;});};
      directory.append(form,select,button('New topic',()=>pickSources(true)));
      if(!search && filter==='All')directory.append(button('With Tormie',()=>choose(null)));
    }
    directory.querySelector('[data-more]')?.remove();
    if(filter!=='Needs attention')for(const row of result.conversations.filter(row=>!row.is_primary || search))directory.append(button(row.title,()=>choose(row)));
    if(!more && filter!=='Archived' && result.note_work.length){
      directory.append(element('h3','Note work'));
      for(const work of result.note_work)directory.append(button((work.status==='failed'?'Needs attention':'In progress')+' · '+(work.text||'Note feedback'),()=>open({card:{record_id:work.record_id,version:work.version},agentID:work.agent_id})));
    }
    cursor=result.next_cursor;
    if(cursor && filter!=='Needs attention'){const next=button('More conversations',()=>list(true));next.dataset.more='';directory.append(next);}
  }
  shelf.ontoggle=()=>{if(shelf.open && managed)list().catch(error=>{if(live(serial))status.textContent=error.message;});};
  function showPanel(...nodes){panel.replaceChildren(button('Close details',()=>panel.replaceChildren()),...nodes);}
  async function sourceView(ref,back) {
    const result=await call('/records/'+encodeURIComponent(ref.record_id)),old=snapshot(result,ref.version);
    showPanel(element('h3','Source · version '+ref.version),element('p',old?.text??'This version is unavailable.'),...(back?[button('Back',back)]:[]));
  }
  function sourceButton(ref,back) {
    return button((ref.quote?.slice(0,65)||'View source')+' · v'+ref.version,()=>sourceView(ref,back));
  }
  async function replaceSources(sources,excluded=context.excluded_conversations){
    const id=target.conversationID,body={expected_revision:context.revision,sources,excluded_conversations:excluded};
    try{context=(await write('/conversations/'+id+'/context','PATCH',body)).context;target.revision=context.revision;inspectContext();}
    catch(error){if(error.status===409 && live(serial) && target.conversationID===id){showPanel(element('p','Context changed on another device.'),button('Review latest context',async()=>{context=(await call('/conversations/'+id+'/context')).context;target.revision=context.revision;inspectContext();}));}else throw error;}
  }
  function inspectContext(){
    const anchor=context?.anchor||target.cardContext,sources=context?.sources||[];
    const nodes=[element('h3','Selected notes')];
    if(anchor)nodes.push(element('small','Discussion anchor'),sourceButton(anchor,inspectContext));
    for(const ref of sources)nodes.push(sourceButton(ref,inspectContext),button('Remove source',()=>replaceSources(sources.filter(item=>item!==ref))));
    nodes.push(button('Add notes',()=>pickSources(false)));showPanel(...nodes);
  }
  async function pickSources(topic) {
    const {records}=await call('/records?limit=50');
    const form=element('form'),name=element('input'),picked=[];
    if(topic){name.placeholder='Topic title';name.setAttribute('aria-label','Topic title');form.append(name);}
    for(const record of records){
      const ref={record_id:record.id,version:record.version,coordinate:coordinate(record)};
      const anchor=context?.anchor||target?.cardContext;
      if(!topic && [anchor,...(context?.sources||[])].some(item=>item?.record_id===record.id&&item.version===record.version))continue;
      const label=element('label'),check=element('input');check.type='checkbox';label.append(check,document.createTextNode(record.text?.slice(0,100)||'Original attachment'));form.append(label);picked.push([check,ref]);
    }
    const key=crypto.randomUUID();
    form.onsubmit=e=>e.preventDefault();
    form.append(button(topic?'Create topic':'Add selected',async()=>{
      const refs=picked.filter(([check])=>check.checked).map(([,ref])=>ref);
      if(topic){if(!name.value.trim())throw new Error('Enter a topic title.');const result=await write('/conversations','POST',{kind:'topic',title:name.value.trim(),sources:refs,agent_id:selection.agentID||'tormie'},key);await choose(result.conversation);}
      else if(target.conversationID)await replaceSources([...(context?.sources||[]),...refs]);
      else {for(const ref of refs)await chat.reference(ref,{identity:owner});panel.replaceChildren();}
    }));
    shelf.open=false;showPanel(element('h3',topic?'New topic':'Select notes'),form);
  }
  async function inspectResult(message) {
    const cid=message.conversation_id || target?.conversationID;
    const nodes=[element('h3','Reply'),element('p',message.text)];
    const back=()=>inspectResult(message);
    for(const [label,refs] of [['Selected notes',message.sources],['Retrieved notes',message.history_sources]])if(refs?.length)nodes.push(element('h4',label),...refs.map(ref=>sourceButton(ref,back)));
    for(const ref of message.conversation_sources||[])nodes.push(button('Inspect conversation evidence',()=>onEvidence(ref)));
    if(message.memory_manifest?.length){
      const {items}=await call('/messages/'+message.id+'/memory');
      nodes.push(element('h4','Memory used for this reply'));
      for(const item of items)nodes.push(element('p',item.text||'Historical wording unavailable.'));
      nodes.push(button('Review current Memory',()=>onNavigate('agent',{agentID:message.agent_id})));
    }
    const key='derived:'+message.id, id=crypto.randomUUID();
    nodes.push(button('Save as note',async()=>{
      const result=await write('/records','POST',{id,text:message.text,kind:'text',meta:{source:'web',derived_from:{conversation_id:cid,message_id:message.id}}},key+':'+id);
      options.onSaved?.(result,{kind:'record',id});showPanel(element('p','Saved as a separate note.'));
    }));
    showPanel(...nodes);
  }
  async function onEvidence(ref){
    showPanel(element('h3','Conversation evidence'),element('p',ref.quote||ref.excerpt||'Owned conversation reference'),button('Open conversation',()=>choose({id:ref.conversation_id})),...(target?.conversationID?[button('Exclude conversation from context',()=>replaceSources(context.sources,[...new Set([...context.excluded_conversations,ref.conversation_id])]))]:[]));
  }
  async function workView(row){
    const {run}=await call('/runs/'+row.run_id);
    const nodes=[element('h3','Note feedback'),element('small','Version '+row.version+' · '+run.status)];
    if(run.message_id){const result=await call('/messages?conversation_id='+row.conversation_id+'&limit=50');const found=result.messages.find(m=>m.id===run.message_id);if(found)return inspectResult(found);}
    nodes.push(element('p',run.error?.message||run.partial_text||row.text||''));
    if(['pending','running','awaiting_approval'].includes(run.status))nodes.push(button('Stop',async()=>{await write('/runs/'+run.id+'/cancel','POST',{});await open(selection);}));
    if(run.status==='failed' && run.error?.retryable)nodes.push(button('Retry',async()=>{await write('/runs/'+run.id+'/retry','POST',{});await open(selection);}));
    showPanel(...nodes);
  }
  function toolbar(){
    tools.replaceChildren();if(!managed)return;
    tools.append(button('Context',inspectContext));
    if(context?.configuration_changed && (context.anchor || target.kind==='topic'))tools.append(button('Use updated settings',()=>context.anchor?open({card:context.anchor,agentID:selection.agentID,updated:true}):pickSources(true)));
    if(target.conversationID && target.kind && !['daily','primary'].includes(target.kind)){
      tools.append(button(target.archived?'Restore':'Archive',async()=>{await write('/conversations/'+target.conversationID,'PATCH',{archived:!target.archived});target.archived=!target.archived;toolbar();}));
    }
  }
  async function open(detailOptions={}) {
    const token=++serial;++listSerial;chat?.dispose();chat=null;target=null;context=null;
    tools.replaceChildren();panel.replaceChildren();detail.replaceChildren();directory.replaceChildren();shelf.open=false;shelf.hidden=!managed;status.textContent='';
    let value={...detailOptions};
    if(!Object.keys(value).length && managed)value=await drafts.read(remembered)||{daily:true};
    assertLive(token);selection=value;
    const agentID=value.agentID||'tormie';
    let conversation,card=value.card,result;
    if(card){
      if(!managed){status.textContent='Card discussions require an updated service.';return;}
      const ref=exact(card),params=new URLSearchParams({...ref,agent_id:agentID});
      result=await call('/conversations/card-context?'+params,{},token);
      if(value.updated){params.set('space_version',result.latest_space_version);ref.space_version=result.latest_space_version;result=await call('/conversations/card-context?'+params,{},token);}
      conversation=result.conversation;context=result.context;
      target={cardContext:ref,draftScope:conversation?'id:'+conversation.id:'card:'+ref.record_id+':'+ref.version+':'+(ref.coordinate||'auto')+':'+(value.updated?'updated:':'')+result.latest_configuration_key,title:conversation?.title||'Discuss note',kind:'card'};
    }else if(value.conversationID){
      if(!managed){status.textContent='This discussion requires an updated service.';return;}
      const params=new URLSearchParams({conversation_id:value.conversationID,limit:'1'});
      conversation=(await call('/messages?'+params,{},token)).conversation;
      if(conversation?.id!==value.conversationID)throw new Error('Unable to confirm this discussion.');
      context=(await call('/conversations/'+conversation.id+'/context',{},token)).context;
      target={draftScope:conversation.is_primary?'':'id:'+conversation.id,title:conversation.title,kind:conversation.kind};
    }else target={title:agentID==='tormie'?'With Tormie':'Agent conversation'};
    if(conversation){target.conversationID=conversation.id;target.revision=context?.revision;target.archived=!!conversation.archived_at;}
    if(managed && !card && !conversation){conversation=(await call('/agents/'+encodeURIComponent(agentID)+'/conversation',{},token)).conversation;target.conversationID=conversation.id;context=(await call('/conversations/'+conversation.id+'/context',{},token)).context;target.revision=context.revision;}
    toolbar();
    const ref=context?.anchor||card;
    if(ref){
      const original=await call('/records/'+ref.record_id,{},token),snap=snapshot(original,ref.version);
      if(target.cardContext&&!target.cardContext.coordinate)target.cardContext.coordinate=coordinate(snap||{});
      tools.append(button('View source',()=>sourceView(ref)));
      if(original.record.version!==ref.version)tools.append(element('span','Based on an earlier version'),button('Discuss latest',()=>open({card:{record_id:ref.record_id,version:original.record.version,coordinate:coordinate(original.record)},agentID})));
      const {work}=await call('/record-work?record_ids='+ref.record_id,{},token);
      for(const row of work.filter(row=>row.version===ref.version&&row.agent_id===(conversation?.agent_id||agentID)))tools.append(button((row.kind==='feedback'?'Note feedback':'Discussion reply')+' · '+row.status,()=>workView(row)));
    }
    assertLive(token);
    chat=createAccountConversation({...options,root:detail,target,onOriginal:source=>sourceView(source),onInspect:inspectResult,onResolved:row=>{if(live(token)){target.kind='card';target.archived=!!row.archived_at;toolbar();}}});
    await chat.open({agentID:conversation?.agent_id||agentID});
  }
  return {open,reference:(...args)=>chat?.reference(...args),refresh:()=>chat?.refresh(),dispose(){disposed=true;serial++;chat?.dispose();root.replaceChildren();}};
}
