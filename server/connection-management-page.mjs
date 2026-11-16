import {randomBytes} from 'node:crypto';

/** A credential-free shell. Owned content is fetched only after account readback;
 * external descriptions and tool arguments are always rendered as text. */
export function connectionReviewPage(response){
 const nonce=randomBytes(18).toString('base64');
 response.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Content-Security-Policy':`default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`,'Referrer-Policy':'no-referrer'}).end(`<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Review connection request · Tormie</title>
<style nonce="${nonce}">
*{box-sizing:border-box}body{font:15px/1.55 system-ui,-apple-system,sans-serif;color:#20211f;max-width:660px;margin:56px auto;padding:0 24px 48px;background:#fff;overflow-wrap:anywhere}
.brand{font-size:14px;font-weight:650;color:#426853;letter-spacing:.02em;margin:0 0 24px}h1{font-size:28px;line-height:1.2;font-weight:650;letter-spacing:-.025em;margin:0 0 12px}h2{font-size:21px;line-height:1.35;font-weight:600;letter-spacing:-.015em;margin:24px 0 6px}p{margin:10px 0}.muted,#identity{font-size:13px;color:#6a6c66}#identity{margin-bottom:28px}#message:empty{display:none}#message{padding:12px 14px;border-radius:8px;background:#f7f3ec;color:#684421}#status{font-size:13px;font-weight:550;color:#426853;margin-top:0}
button,.authorization{font:inherit;font-weight:550;border:1px solid #dce0d9;border-radius:8px;padding:10px 16px;background:#fff;color:#30382f;margin:12px 8px 0 0;cursor:pointer;display:inline-block;text-decoration:none}button:hover{background:#f4f5f1}button.primary,.authorization{background:#426853;color:#fff;border-color:#426853}button.primary:hover,.authorization:hover{background:#355440}button:disabled{opacity:.55;cursor:wait}button:focus-visible,a:focus-visible,input:focus-visible,summary:focus-visible{outline:2px solid #426853;outline-offset:3px}.refresh{font-size:13px;font-weight:400;border:0;padding:8px 0;color:#6a6c66;background:transparent;display:block;margin-top:24px}
label{display:block;margin:18px 0 7px}input:not([type=checkbox]){display:block;width:100%;border:1px solid #dce0d9;border-radius:8px;padding:11px 12px;font:inherit;margin-top:6px}input[type=checkbox]{width:17px;height:17px;vertical-align:middle;margin:0 9px 2px 0;accent-color:#426853}.tool{padding:16px 0;border-top:1px solid #edf0e9}.tool label{margin:0;font-weight:550}.tool p{margin:6px 0 8px 26px;font-size:13px;color:#6a6c66}.tool details{margin-left:26px}
details{margin:18px 0;color:#6a6c66}summary{font-size:13px;cursor:pointer;width:fit-content}pre{color:#30382f;white-space:pre-wrap;overflow-wrap:anywhere;font:12px/1.55 ui-monospace,SFMono-Regular,monospace;background:#f5f6f2;border-radius:8px;padding:14px;margin:10px 0 0}.arguments summary{font-size:15px;font-weight:550;color:#30382f}.arguments{margin:20px 0}a{color:#426853}.divider{margin-top:24px;padding-top:16px;border-top:1px solid #edf0e9}@media(max-width:480px){body{margin-top:32px;padding:0 20px 32px}h1{font-size:26px}.brand{margin-bottom:20px}}
</style>
<p class="brand">Tormie</p><h1>Review connection request</h1><p id="identity"></p><p id="message" role="status" aria-live="polite"></p><main id="review"></main>
<script nonce="${nonce}">
const root=document.getElementById('review'),message=document.getElementById('message'),identity=document.getElementById('identity');
const path=location.pathname.replace(/\\/review$/,''),account={id:null};let receipt;
const node=(tag,text,parent=root)=>{const el=document.createElement(tag);el.textContent=text;parent.append(el);return el;};
function disclosure(title,value,{parent=root,open=false,className=''}={}){const detail=node('details','',parent);detail.open=open;detail.className=className;node('summary',title,detail);node('pre',typeof value==='string'?value:JSON.stringify(value,null,2),detail);return detail;}
async function api(target,input){
 const response=await fetch(target,{method:input?'POST':'GET',headers:{...(account.id?{'X-Tormie-User-ID':account.id}:{}),...(input?{'Content-Type':'application/json','Idempotency-Key':crypto.randomUUID()}:{})},...(input?{body:JSON.stringify(input)}:{})});
 const result=await response.json();if(!response.ok)throw Error(result.error?.message||'This request could not finish.');return result;
}
function button(text,action,{primary=false,refresh=false}={}){const el=node('button',text);el.className=primary?'primary':refresh?'refresh':'';el.onclick=async()=>{el.disabled=true;message.textContent='';try{await action();}catch(error){message.textContent=error.message;}finally{el.disabled=false;}};return el;}
async function action(suffix,input){
 const result=await api(path+'/'+suffix,input);await load();
 if(result.authorization_url){const link=node('a','Continue service sign-in');link.className='authorization';link.href=result.authorization_url;link.target='_blank';link.rel='noopener noreferrer';message.textContent='Complete sign-in with the service, then refresh this review.';}
}
const statusNames={awaiting_review:'Awaiting your review',creating:'Setting up connection',connection_created:'Ready for the next step',complete:'Completed',declined:'Declined',denied:'Declined',expired:'This review has expired',revoked:'The requesting session has ended',uncertain:'Outcome needs checking',cancelled:'Cancelled',dispatching:'Running the approved call'};
async function load(){
 const result=await api(path);receipt=result.request;root.replaceChildren();root.dataset.status=receipt.status;
 const status=node('p',statusNames[receipt.status]||receipt.status);status.id='status';
 node('h2',receipt.service_name||receipt.proposal.name||'Service connection');
 node('p','Requested by '+receipt.requested_by+' for '+receipt.agent_name+'.');
 if(receipt.kind==='setup'){
  node('p',receipt.status==='complete'?'The tools you selected are now available to '+receipt.agent_name+'.':'Connect this service to your account, then choose the tools '+receipt.agent_name+' may use.');
  disclosure('Connection details',receipt.proposal);
 }else{
  node('p','Review this exact '+receipt.proposal.name+' call before allowing it to run once.');
  disclosure('Call arguments',receipt.proposal.arguments,{open:true,className:'arguments'});
  if(receipt.review)disclosure(receipt.review.type==='email'?'Full email preview':'Action preview',receipt.review,{open:true,className:'arguments'});
 }
 if(['awaiting_review','creating'].includes(receipt.status)){
  let credential;
  if(receipt.kind==='setup'&&(receipt.proposal.auth_type==='bearer'||['github','context7'].includes(receipt.proposal.preset_id))){const label=node('label','Service token');credential=node('input','',label);credential.type='password';credential.autocomplete='off';}
  button(receipt.kind==='setup'?'Create connection':'Approve exact call',()=>action('decision',{approved:true,expected_revision:receipt.revision,...(credential?{credential:credential.value}:{}),...(receipt.review_digest?{confirmation:{type:'email_send',review_digest:receipt.review_digest}}:{})}),{primary:true});
  button('Decline',()=>action('decision',{approved:false,expected_revision:receipt.revision}));
 }
 if(receipt.connection&&receipt.kind==='setup'){
  if(receipt.status!=='complete'){const state=node('p',receipt.connection.status==='connected'?'Connection verified.':receipt.connection.status==='authorization_required'?'Service sign-in is still needed.':'Connection status: '+receipt.connection.status);state.className='muted divider';}
  if(receipt.status==='connection_created'&&receipt.connection.status!=='connected')button('Continue connection',()=>action('connect',{expected_revision:receipt.revision,expected_generation:receipt.connection.generation}),{primary:true});
  if(receipt.status==='connection_created'&&receipt.connection.status==='connected'){
   node('h2','Choose tools for '+receipt.agent_name);node('p','Each call will still ask for approval. Your other selected tools and Skills are kept.').className='muted';
   const selected=[];
   for(const tool of receipt.connection.tools){const item=node('div','');item.className='tool';const label=node('label','',item);const box=node('input','',label);box.type='checkbox';label.append(document.createTextNode(tool.name));if(tool.description)node('p',tool.description,item);disclosure('Input details',tool.inputSchema,{parent:item});selected.push({box,tool});}
   node('p','This saves a Custom setup for this Agent. Workspace defaults stay separate.').className='muted';
   button('Grant selected tools',()=>{const tools=selected.filter(x=>x.box.checked).map(x=>x.tool);return action('grant',{expected_revision:receipt.revision,expected_generation:receipt.connection.generation,expected_agent_revision:receipt.agent_revision,tools:tools.map(t=>t.name),schema_hashes:Object.fromEntries(tools.map(t=>[t.name,t.schemaHash]))});},{primary:true});
  }
 }
 if(receipt.result)disclosure('Confirmed result',receipt.result,{open:true,className:'arguments'});
 if(receipt.status==='uncertain')node('p','The service may have completed this action. Check it before submitting another request.');
 if(['expired','revoked'].includes(receipt.status))node('p','Ask the Agent to submit a new request when you are ready.');
 button('Refresh status',load,{refresh:true});
}
async function start(){
 const session=await api('/api/v1/auth/session');
 if(!session.user){root.replaceChildren();node('p','Sign in to the account that owns this request.');const emailLabel=node('label','Email'),email=node('input','',emailLabel);email.type='email';email.placeholder='Email';email.autocomplete='username';const passwordLabel=node('label','Password'),password=node('input','',passwordLabel);password.type='password';password.placeholder='Password';password.autocomplete='current-password';button('Sign in',async()=>{await api('/api/v1/auth/email/login',{email:email.value,password:password.value});password.value='';await start();},{primary:true});return;}
 account.id=session.user.id;identity.textContent='Signed in as '+session.user.email;await load();
}
start().catch(error=>message.textContent=error.message);
</script></html>`);
}
