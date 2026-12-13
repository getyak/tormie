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
  close.textContent='Close';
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
    catch(error){status.textContent=error.message||'Refresh to check the connection.';}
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
        throw Error('Invalid sign-in handoff.');
      if(openExternal){
        action('Sign in with the service',()=>openExternal(url.href));
        return;
      }
      const link=add('a','Sign in with the service');
      link.href=url.href;link.target='_blank';link.rel='noopener noreferrer';
    }
  }
  function render(request){
    if(!dialog.open)return;
    if(request.kind!=='setup'||request.agent_id!==agent||request.id!==id)throw Error('Review unavailable.');
    clearTimeout(timer);content.replaceChildren();
    title.textContent=request.service_name;
    const {connection,status:state,revision}=request;
    add('p',request.proposal.url||request.proposal.preset_id||'Existing connection');
    if(['awaiting_review','creating'].includes(state)){
      add('p','Connect to inspect available tools. No tools are granted yet.');
      const token=request.requires_credential?input('Service token','password'):null;
      if(token)token.autocomplete='off';
      action('Connect',()=>{
        const credential=token?.value;
        if(token)token.value='';
        return decide('decision',{expected_revision:revision,approved:true,credential});
      });
      action('Decline',()=>decide('decision',{expected_revision:revision,approved:false}));
    }else if(state==='connection_created'&&connection){
      const check={expected_revision:revision,expected_generation:connection.generation};
      if(connection.status==='connected'){
        add('p','Choose the full set of tools for '+request.agent_name+'. This replaces access for this service and requires approval for each call.');
        const fields=connection.tools.map(tool=>{
          const box=input(tool.name,'checkbox');
          if(tool.description)add('small',tool.description);
          return {box,tool};
        });
        action('Grant selected tools',()=>{
          const tools=fields.filter(f=>f.box.checked).map(f=>f.tool);
          if(!tools.length)throw Error('Select at least one tool.');
          return decide('grant',{...check,expected_agent_revision:request.agent_revision,
            tools:tools.map(t=>t.name),schema_hashes:Object.fromEntries(tools.map(t=>[t.name,t.schemaHash]))});
        });
      }else{
        add('p',connection.status.replaceAll('_',' '));
        if(['authorization_required','connecting'].includes(connection.status))followAuthorization(request);
        action('Continue connection',()=>decide('connect',check));
      }
    }else add('p',state==='complete'?'Access saved. You can continue in chat.':state.replaceAll('_',' '));
    if(state!=='complete')action('Refresh',refresh);
  }
  if(id){
    title.textContent='Review connection';
    void run(refresh);
  }else{
    title.textContent='Add an MCP server';
    const name=input('Name'),url=input('Public HTTPS endpoint','url');
    const auth=add('select','',add('label','Authentication'));
    for(const [value,text] of [['none','None'],['oauth','OAuth'],['bearer','Bearer token']])add('option',text,auth).value=value;
    add('p','Keep credentials out of chat and URLs. Enter any required token during review.');
    action('Review connection',async()=>{
      const result=await post('/connection-requests',{agent_id:agent,name:name.value,url:url.value,auth_type:auth.value});
      id=result.request.id;
      await refresh();
    });
  }
  return dialog;
}
