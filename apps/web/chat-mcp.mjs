import { activeTranslator } from './interface-language.mjs';
const say = (key, args) => activeTranslator()(key, args);
// Recognise the server's own review link so an in-app click can open the signed-in
// review dialog instead of sending the person to the standalone browser page.
const reviewPath=/^\/api\/v1\/connection-requests\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/review$/i;
export function connectionReviewID(href,origin){
  let url,base;
  try{url=new URL(href);base=new URL(origin);}catch{return null;}
  if(url.origin!==base.origin||url.username||url.password||url.search||url.hash)return null;
  const match=url.pathname.match(reviewPath);
  return match?match[1].toLowerCase():null;
}

// Only service receipts can open an existing review. Chat text never supplies a credential.
export function openMcpReview({call,origin,id,openExternal,agent='tormie'}){
  const dialog=document.createElement('dialog');
  dialog.className='chat-mcp-review';
  const content=document.createElement('section');
  const status=document.createElement('p');
  status.setAttribute('role','status');
  const title=document.createElement('h2');
  title.id='chat-mcp-title';
  dialog.setAttribute('aria-labelledby',title.id);
  const close=document.createElement('button');
  close.textContent=say('notes.close');
  close.onclick=()=>dialog.close();
  dialog.append(title,content,status,close);
  document.body.append(dialog);
  let timer;
  dialog.onclose=()=>{clearTimeout(timer);dialog.remove();};
  dialog.showModal();
  const add=(tag,text='',parent=content)=>{
    const el=document.createElement(tag);el.textContent=text;parent.append(el);return el;
  };
  const input=(label,type='text')=>{
    const field=add('input','',add('label',label));
    field.type=type;
    return field;
  };
  let busy=false;
  async function run(work){
    if(busy)return;
    busy=true;status.textContent='';
    try{await work();}
    catch(error){status.textContent=error.message||say('mcp.refreshConnection');}
    finally{busy=false;}
  }
  function action(text,work){
    const button=add('button',text);
    button.onclick=()=>run(work);
  }
  const post=(path,body)=>call(path,{method:'POST',idempotencyKey:crypto.randomUUID(),body});
  const path=()=>'/connection-requests/'+id;
  const refresh=async()=>render((await call(path())).request);
  // Poll only while a reviewed OAuth handoff is active. Keep the sign-in link
  // and any form input intact until the connection actually changes.
  function followAuthorization(previous){
    clearTimeout(timer);
    timer=setTimeout(async()=>{
      if(!dialog.open)return;
      if(!busy&&!document.hidden){
        try{
          await call('/connections');
          const {request}=await call(path());
          if(!busy&&(request.status!==previous.status||request.connection?.status!==previous.connection.status||
              request.connection?.generation!==previous.connection.generation))return render(request);
        }catch{/* A manual refresh remains available while offline. */}
      }
      if(dialog.open&&!busy)followAuthorization(previous);
    },3000);
  }
  async function decide(kind,body){
    const result=await post(path()+'/'+kind,body);
    if(!dialog.open)return;
    render(result.request);
    if(result.authorization_url){
      const url=new URL(result.authorization_url,origin);
      if(url.origin!==new URL(origin).origin||url.pathname!=='/api/v1/connections/oauth/start'||url.username||url.password||url.hash)
        throw Error(say('mcp.invalidHandoff'));
      if(openExternal){
        action(say('mcp.signInService'),()=>openExternal(url.href));
        return;
      }
      const link=add('a',say('mcp.signInService'));
      link.href=url.href;link.target='_blank';link.rel='noopener noreferrer';
    }
  }
  function render(request){
    if(!dialog.open)return;
    if(request.kind!=='setup'||request.agent_id!==agent||request.id!==id)throw Error(say('mcp.reviewUnavailable'));
    clearTimeout(timer);content.replaceChildren();
    title.textContent=request.service_name;
    const {connection,status:state,revision}=request;
    add('p',request.proposal.url||request.proposal.preset_id||say('mcp.existingConnection'));
    if(['awaiting_review','creating'].includes(state)){
      add('p',say('mcp.inspectHint'));
      const token=request.requires_credential?input(say('mcp.serviceToken'),'password'):null;
      if(token)token.autocomplete='off';
      action(say('ios.appsConnect'),()=>{
        const credential=token?.value;
        if(token)token.value='';
        return decide('decision',{expected_revision:revision,approved:true,credential});
      });
      action(say('approval.decline'),()=>decide('decision',{expected_revision:revision,approved:false}));
    }else if(state==='connection_created'&&connection){
      const check={expected_revision:revision,expected_generation:connection.generation};
      if(connection.status==='connected'){
        add('p',say('mcp.grantPrompt',{name:request.agent_name}));
        const fields=connection.tools.map(tool=>{
          const box=input(tool.name,'checkbox');
          if(tool.description)add('small',tool.description);
          return {box,tool};
        });
        action(say('mcp.grantSelected'),()=>{
          const tools=fields.filter(f=>f.box.checked).map(f=>f.tool);
          if(!tools.length)throw Error(say('mcp.selectTool'));
          return decide('grant',{...check,expected_agent_revision:request.agent_revision,
            tools:tools.map(t=>t.name),schema_hashes:Object.fromEntries(tools.map(t=>[t.name,t.schemaHash]))});
        });
      }else{
        add('p',connection.status.replaceAll('_',' '));
        if(['authorization_required','connecting'].includes(connection.status))followAuthorization(request);
        action(say('mcp.continueConnection'),()=>decide('connect',check));
      }
    }else add('p',state==='complete'?say('mcp.accessSaved'):state.replaceAll('_',' '));
    if(state!=='complete')action(say('chat.refresh'),refresh);
  }
  if(id){
    title.textContent=say('chat.reviewConnection');
    void run(refresh);
  }else{
    title.textContent=say('mcp.addServer');
    const name=input(say('agent.name')),url=input(say('mcp.publicEndpoint'),'url');
    const auth=add('select','',add('label',say('ios.appsAuthentication')));
    for(const [value,text] of [['none',say('ios.appsAuthNone')],['oauth','OAuth'],['bearer',say('ios.appsBearerToken')]])add('option',text,auth).value=value;
    add('p',say('mcp.keepCredentialsHint'));
    action(say('chat.reviewConnection'),async()=>{
      const result=await post('/connection-requests',{agent_id:agent,name:name.value,url:url.value,auth_type:auth.value});
      id=result.request.id;
      await refresh();
    });
  }
  return dialog;
}
