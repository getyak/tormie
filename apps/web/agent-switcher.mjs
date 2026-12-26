import {agentPortrait} from './agent-identity.mjs';
import {icon} from './desktop-icons.mjs';
import {activeTranslator} from './interface-language.mjs';

function tr(key,args={}){return activeTranslator()(key,args);}

function el(tag,cls,text){
  const item=document.createElement(tag);
  if(cls)item.className=cls;
  if(text)item.textContent=text;
  return item;
}
function action(label,fn,cls=''){
  const item=el('button',cls,label);
  item.type='button';item.onclick=fn;
  return item;
}
function glyph(name,size=16){
  const mark=el('span','asw-glyph');mark.innerHTML=icon(name,size);return mark;
}
function portrait(agent){
  const mark=el('span','asw-portrait');mark.setAttribute('aria-hidden','true');
  mark.innerHTML=agentPortrait(agent,25);return mark;
}
const available=agent=>agent.location!=='mac'||['online','busy'].includes(agent.status);
const normalize=name=>name.normalize('NFKC').trim().toLowerCase();

export function responderRows(contacts,selected,cloud=true,continuous=true){
  const rows=[...new Map(contacts.map(agent=>[agent.id,agent])).values()];
  const seen=new Map();
  return rows.map(agent=>{
    const local=agent.location==='mac',ready=available(agent)&&(agent.status!=='busy'||continuous);
    const source=local?agent.host_name||'Mac':tr('switcher.cloud');
    const kind={codex:'Codex',pi:'Pi',claude:'Claude Code'}[agent.kind];
    const state=!local&&!cloud?tr('switcher.repliesUnavailable'):!ready?(agent.status==='paused'?tr('agent.groupsPaused'):tr('ios.deviceStatusOffline')):agent.status==='busy'?tr('agent.busy'):'';
    const detail=[source,kind&&kind!==agent.name?kind:'',state].filter(Boolean).join(' · ');
    const key=normalize(agent.name)+'/'+normalize(detail);
    const count=(seen.get(key)||0)+1;seen.set(key,count);
    const secondary=agent.id!==selected&&(!ready||agent.id!=='tormie'&&
      (/^synthetic\s+\S+\s+production QA$/i.test(agent.name)||count>1));
    return {agent,ready,secondary,detail:detail+(count>1?' · '+count:'')};
  });
}

export function agentSwitcher({root,bridge,current,select,manage,refresh,report}){
  const trigger=action('',()=>{},'conversation-responder asw-trigger');
  const menu=el('section','asw-menu');
  menu.popover='auto';menu.id='agent-'+crypto.randomUUID();
  menu.setAttribute('aria-label',tr('chat.chooseAgent'));
  trigger.setAttribute('aria-controls',menu.id);
  trigger.setAttribute('aria-expanded','false');
  trigger.popoverTargetElement=menu;
  const dialog=el('dialog','asw-dialog');
  dialog.setAttribute('aria-label',tr('switcher.connectAgent'));
  root.append(menu,dialog);
  let rows=[],selected,session=null,generation=0,poll,opening=false;
  const active=token=>current()&&generation===token&&dialog.open;
  const closeSession=key=>key&&bridge.request('close',{key}).catch(()=>{});
  function reset(){
    generation++;clearTimeout(poll);opening=false;
    void closeSession(session);session=null;
    dialog.replaceChildren();dialog.classList.remove('asw-chat');
  }
  function close(){
    reset();
    if(dialog.open){dialog.close();trigger.focus({preventScroll:true});}
    if(menu.matches(':popover-open'))menu.hidePopover();
  }
  dialog.oncancel=event=>{event.preventDefault();close();};
  dialog.onkeydown=event=>event.stopPropagation();
  function heading(label,back=false){
    const header=el('header');
    if(back){
      const previous=action('',showCatalog);previous.append(glyph('left'));previous.setAttribute('aria-label',tr('switcher.backToAgents'));header.append(previous);
    }
    const exit=action('',close);
    exit.append(glyph('close'));exit.setAttribute('aria-label',tr('notes.close'));
    header.append(el('strong','',label),exit);dialog.append(header);
  }
  function place(){
    if(!menu.matches(':popover-open'))return;
    const box=trigger.getBoundingClientRect();
    const above=box.top>=innerHeight-box.bottom;
    menu.style.maxHeight=Math.max(0,(above?box.top:innerHeight-box.bottom)-18)+'px';
    menu.style.top=(above?box.top-menu.offsetHeight-7:box.bottom+7)+'px';
    menu.style.left=Math.max(8,Math.min(innerWidth-menu.offsetWidth-8,box.right-menu.offsetWidth))+'px';
  }
  const resize=new ResizeObserver(place);resize.observe(menu);resize.observe(root);
  window.addEventListener('resize',place);
  menu.ontoggle=updateShortcuts;
  async function updateShortcuts(){
    const open=menu.matches(':popover-open');
    trigger.setAttribute('aria-expanded',String(open));
    if(!open)return;
    place();menu.querySelector('[aria-pressed=true]:enabled')?.focus({preventScroll:true});
    const insertion=menu.querySelector('.asw-add');
    try{
      const {agents}=await bridge.request('list');
      if(!current()||!menu.matches(':popover-open')||!menu.contains(insertion))return;
      menu.querySelectorAll('.asw-direct').forEach(item=>item.remove());
      for(const agent of agents.filter(agent=>agent.installed)){
        const item=action('',()=>showCatalog(agent.id),'asw-row asw-direct');
        const copy=el('span','asw-copy');
        copy.append(el('span','',agent.name),el('small','',tr('switcher.thisMacNew')));
        item.append(portrait({...agent,kind:agent.id.split('-')[0]}),copy);
        insertion.before(item);
      }
      place();
    }catch{ /* The catalog provides retry and setup details. */ }
  };
  menu.onkeydown=event=>{
    event.stopPropagation();
    if(event.key==='Escape'){event.preventDefault();menu.hidePopover();trigger.focus();return;}
    if(!['ArrowDown','ArrowUp','Home','End'].includes(event.key))return;
    event.preventDefault();
    const list=[...menu.querySelectorAll('button:enabled,summary')].filter(item=>item.getClientRects().length);
    const next=list.indexOf(document.activeElement)+(event.key==='ArrowUp'?-1:1);
    list[event.key==='Home'?0:event.key==='End'?list.length-1:(next+list.length)%list.length]?.focus();
  };
  function render(){
    const extra=el('details'),other=rows.filter(row=>row.secondary);
    extra.append(el('summary','',tr('switcher.otherAgents',{count:other.length})));
    const check=action('',async()=>{
      check.disabled=true;
      try{await refresh();await updateShortcuts();}catch(error){report(error.message,true);}finally{check.disabled=false;}
    });
    check.append(glyph('refresh',14));check.title=tr('switcher.refreshAgents');check.setAttribute('aria-label',check.title);
    const header=el('header');header.append(el('strong','',tr('nav.agent')),check);menu.setAttribute('aria-label',tr('chat.chooseAgent'));menu.replaceChildren(header);
    for(const {agent,detail,secondary,ready} of rows){
      const item=action('',async()=>{
        if(!current()||!ready)return;
        menu.hidePopover();
        try{await select(agent);trigger.focus();}catch(error){report(error.message,true);}
      },'asw-row');
      item.disabled=!ready;
      item.setAttribute('aria-pressed',String(agent.id===selected));
      const copy=el('span','asw-copy');
      copy.append(el('span','',agent.name),el('small','',detail));
      item.append(portrait(agent),copy);
      if(agent.id===selected)item.append(glyph('check'));
      item.title=agent.name+' · '+detail;
      (secondary?extra:menu).append(item);
    }
    if(other.length)menu.append(extra);
    const connect=action(tr('switcher.connectAgent'),showCatalog,'asw-add');
    connect.prepend(glyph('plus'));menu.append(connect);
  }
  function update(agents,id,cloud,continuous){
    const next=responderRows(agents,id,cloud,continuous);
    if(selected===id&&JSON.stringify(next)===JSON.stringify(rows))return;
    selected=id;rows=next;
    const row=rows.find(row=>row.agent.id===id);
    trigger.textContent=row?.agent.name||tr('chat.chooseAgent');
    trigger.title=row?row.agent.name+' · '+row.detail:tr('chat.chooseAgent');
    trigger.setAttribute('aria-label',tr('switcher.chooseAgentLabel',{title:trigger.title}));
    render();place();
  }
  async function showCatalog(shortcut){
    if(!current())return;
    if(menu.matches(':popover-open'))menu.hidePopover();
    reset();heading(tr('switcher.connectAgent'));dialog.setAttribute('aria-label',tr('switcher.connectAgent'));
    const token=generation;
    const body=el('section','asw-body'),status=el('p','asw-status',tr('switcher.checkingThisMac'));
    status.setAttribute('role','status');
    const list=el('div','asw-list');
    body.append(el('p','',tr('switcher.temporaryChatHint')),list,status);
    dialog.append(body);
    if(!dialog.open)dialog.showModal();
    if(!active(token))return;
    async function connect(id,operation){
      if(!active(token)||opening)return;
      opening=true;
      const controls=list.querySelectorAll('button:enabled');
      for(const button of controls)button.disabled=true;
      status.textContent=operation==='install'?tr('switcher.installingAdapter'):tr('switcher.connectingAgent');
      try{
        const result=await bridge.authorize(operation,id);
        if(!active(token)){void closeSession(result?.key);return;}
        if(!result||result.cancelled){await showCatalog();return;}
        if(result.error)throw Error(result.error);
        if(operation==='install'){await showCatalog();return;}
        if(!result.key)throw Error(tr('switcher.agentDidNotStart'));
        startChat(result);
      }catch(error){if(active(token)){status.textContent=error.message;}}
      finally{if(active(token)){opening=false;for(const button of controls)button.disabled=false;}}
    }
    function add(agent,description,label,callback){
      const row=el('div','asw-row'),copy=el('span','asw-copy');
      copy.append(el('span','',agent.name),el('small','',description));
      row.append(agent.kind?portrait(agent):glyph('laptop',20),copy,action(label,callback));list.append(row);
    }
    async function load(){
      const {agents,canInstall}=await bridge.request('list');
      if(!active(token))return;
      if(opening)return;
      const focused=[...list.querySelectorAll('button')].indexOf(document.activeElement);
      list.replaceChildren();
      status.textContent=canInstall?'':tr('switcher.installNode');
      for(const agent of agents){
        const kind=agent.id.split('-')[0];
        add({...agent,kind},agent.installed?tr('switcher.installedAcp'):tr('switcher.registryVersion',{version:agent.version}),
          agent.installed?tr('ios.appsConnect'):agent.installing?tr('switcher.installing'):tr('switcher.install'),()=>connect(agent.id,agent.installed?'open':'install'));
        if(agent.error)status.textContent=agent.name+' · '+agent.error;
        if(!agent.installed&&(!canInstall||agent.installing))list.lastChild.lastChild.disabled=true;
      }
      add({name:tr('switcher.otherAgent')},tr('switcher.chooseExecutable'),tr('switcher.choose'),()=>connect('custom','open'));
      if(focused>=0)list.querySelectorAll('button')[focused]?.focus();
      if(agents.some(agent=>agent.installing)){
        status.textContent=tr('switcher.installingBackground');
        poll=setTimeout(checkProgress,2500);
      }
    }
    async function checkProgress(){
      try{await load();}catch(error){if(active(token))status.textContent=error.message;}
    }
    await checkProgress();
    if(active(token)&&typeof shortcut==='string')await connect(shortcut,'open');
    if(!active(token))return;
    const footer=el('footer');
    if(manage)footer.append(action(tr('switcher.manageMacAgents'),()=>{close();void manage();}));
    footer.append(action(tr('switcher.checkAgain'),showCatalog));body.append(footer);
  }
  function startChat({key,name}){
    reset();session=key;
    const token=generation;
    dialog.classList.add('asw-chat');heading(name,true);
    dialog.setAttribute('aria-label',tr('switcher.chatWith',{name}));
    const badge=el('small','asw-connected',tr('switcher.temporaryChat'));
    badge.title=tr('switcher.connectedHint');
    dialog.querySelector('header strong').after(badge);
    const log=el('div','asw-log'),status=el('small','asw-status');
    status.setAttribute('role','status');log.setAttribute('role','log');
    const empty=el('div','asw-empty');
    empty.append(glyph('laptop',24),el('strong','',name),el('small','',tr('switcher.newChatNoNotes')));
    log.append(empty);
    const form=el('form'),input=el('textarea');
    input.placeholder=tr('ios.chatTo',{name});input.setAttribute('aria-label',input.placeholder);input.maxLength=32000;input.rows=2;
    const submit=el('button');submit.type='submit';submit.disabled=true;
    let running=false;
    function paint(){
      const label=running?tr('switcher.stopAndEnd'):tr('chat.send');
      submit.title=label;submit.setAttribute('aria-label',label);
      submit.replaceChildren(glyph(running?'stop':'upArrow',18));submit.disabled=!running&&!input.value.trim();
    }
    paint();input.oninput=paint;
    input.onkeydown=event=>{
      if(event.key==='Enter'&&!event.isComposing&&!event.shiftKey&&!event.repeat&&!running){event.preventDefault();form.requestSubmit();}
    };
    function ended(reason){
      clearTimeout(poll);badge.remove();status.textContent=reason;
      void closeSession(session);session=null;
      form.replaceChildren(action(tr('switcher.backToAgents'),showCatalog));
    }
    form.onsubmit=event=>{
      event.preventDefault();
      if(running){ended(tr('switcher.sessionEnded'));return;}
      if(!input.value.trim()||!active(token))return;
      const message=input.value;input.value='';input.disabled=true;running=true;paint();
      empty.remove();
      const reply=el('p','asw-answer');
      log.append(el('p','asw-question',message),reply);log.scrollTop=log.scrollHeight;
      status.textContent=tr('switcher.waitingFor',{name});
      async function receive(operation){
        if(!active(token)||session!==key)return;
        try{
          const result=await bridge.request(operation,operation==='send'?{message,key}:{key});
          if(!active(token)||session!==key)return;
          const follow=log.scrollHeight-log.scrollTop-log.clientHeight<48;
          reply.textContent=result.text;
          if(result.text)status.textContent='';
          if(follow)log.scrollTop=log.scrollHeight;
          if(result.state==='closed'){ended(result.error);return;}
          if(result.state==='complete'){
            running=false;input.disabled=false;paint();input.focus();
            if(result.denied)log.append(el('small','',tr('switcher.toolDeclined')));
            if(follow)log.scrollTop=log.scrollHeight;
          }else poll=setTimeout(()=>receive('read'),180);
        }catch(error){if(active(token)&&session===key)ended(error.message);}
      }
      void receive('send');
    };
    form.append(input,submit);dialog.append(log,status,form);input.focus();
  }
  return {trigger,update,close,dispose(){
    close();resize.disconnect();window.removeEventListener('resize',place);menu.remove();dialog.remove();
  }};
}
