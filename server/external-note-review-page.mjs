import { randomBytes } from 'node:crypto';

export function noteReviewPage(response) {
  const nonce = randomBytes(18).toString('base64');
  response.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`,
    'Referrer-Policy': 'no-referrer',
  }).end(`<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Review note · Tormie</title>
<style nonce="${nonce}">
*{box-sizing:border-box}
body{font:16px/1.5 system-ui,sans-serif;max-width:660px;margin:4rem auto;padding:0 1.25rem;color:#22251f;background:#fff}
h1{font-size:1.75rem;line-height:1.2}p{margin:.6rem 0 1rem}label,summary{display:block;margin:1rem 0 .35rem;font-weight:550}
input,textarea,pre{display:block;width:100%;border:1px solid #d5ded2;border-radius:.5rem;padding:.75rem;font:inherit}
textarea{min-height:12rem;resize:vertical}pre{font-size:.9rem;white-space:pre-wrap;overflow-wrap:anywhere;background:#f5f7f4}
button{min-height:2.75rem;margin:.75rem .5rem 0 0;padding:0 .9rem;border:1px solid #d5ded2;border-radius:.5rem;background:#fff;color:inherit;font:inherit;cursor:pointer}
button[type=submit]{background:#426853;color:#fff;border-color:#426853}button:disabled{opacity:.55}
button:focus-visible,a:focus-visible,input:focus-visible,textarea:focus-visible,summary:focus-visible{outline:2px solid #426853;outline-offset:3px}
#account,#requester{color:#535d52}#status{color:#924321}a{color:#426853}
@media(max-width:480px){body{margin-top:2rem}}
</style>
<h1>Review note</h1><p id="account"></p><p id="status" role="status" aria-live="polite"></p><main id="review"></main>
<script nonce="${nonce}">
const root=document.querySelector('#review'), status=document.querySelector('#status'), account=document.querySelector('#account');
const path=location.pathname.slice(0,-'/review'.length);
let user;
function add(parent,tag,text=''){const node=document.createElement(tag);node.textContent=text;parent.append(node);return node;}
function field(form,id,title,tag){
  const label=add(form,'label',title);label.htmlFor=id;
  const input=add(form,tag);input.id=id;input.required=true;return input;
}
async function api(url, body){
  const response=await fetch(url,{method:body?'POST':'GET',headers:{
    ...(user?{'X-Tormie-User-ID':user.id}:{}),...(body?{'Content-Type':'application/json'}:{})
  },...(body?{body:JSON.stringify(body)}:{})});
  const value=await response.json();
  if(!response.ok){const error=Error(value.error?.message||'Tormie could not finish the request.');error.code=value.error?.code;throw error;}
  return value;
}
function submit(form,action){
  let pending=false;
  return async event=>{
    event?.preventDefault();
    if(pending)return;
    pending=true;
    const controls=Array.from(form.elements);
    controls.forEach(control=>control.disabled=true);
    status.textContent='';
    try{await action();}
    catch(error){
      if(error.code==='version_conflict'||error.code==='note_request_closed'){
        try{await load();}catch{}
      }
      status.textContent=error.message;
    }
    finally{pending=false;controls.forEach(control=>control.disabled=false);}
  };
}
async function load(){
  const {request}=await api(path);
  root.replaceChildren();
  const requester=add(root,'p','Requested by '+request.requested_by);requester.id='requester';
  if(request.status==='saved'){
    add(root,'p','Saved as note version '+request.result.version+'.');
    const link=add(root,'a','Open saved note');link.href=request.result.url;return;
  }
  const closed={declined:'Request declined.',expired:'This request expired.',revoked:'The requesting Agent no longer has access.'};
  if(closed[request.status]){add(root,'p',closed[request.status]);return;}
  const form=add(root,'form');
  const stale=request.action==='update'&&request.current_version!==request.expected_version;
  if(request.action==='update'){
    const details=add(form,'details');details.open=true;
    add(details,'summary','Current note · version '+request.current_version);
    add(details,'pre',request.current_text);
  }
  const text=field(form,'note-text',request.action==='update'?'Proposed replacement':'Note text','textarea');
  text.value=request.text;
  if(stale){
    text.readOnly=true;
    add(form,'p','This update was drafted for version '+request.expected_version+'. Ask the Agent for a new proposal.');
  }else{
    const save=add(form,'button',request.action==='update'?'Save new version':'Save note');save.type='submit';
  }
  const decision=async input=>{await api(path+'/decision',input);await load();};
  const decline=add(form,'button','Decline');decline.type='button';
  decline.onclick=submit(form,()=>decision({decision:'reject'}));
  form.onsubmit=submit(form,()=>stale?undefined:decision({decision:'approve',text:text.value}));
}
async function start(){
  const session=await api('/api/v1/auth/session');
  if(session.user){
    user=session.user;
    account.textContent='Signed in as '+user.email;
    try { await load(); }
    catch(error) {
      if(error.code!=='not_found')throw error;
      root.replaceChildren();
      add(root,'p','This note request was not found in the currently signed-in account.');
      const switchAccount=add(root,'button','Switch account');switchAccount.type='button';
      switchAccount.onclick=async()=>{
        switchAccount.disabled=true;
        try{await api('/api/v1/auth/logout',{});user=null;account.textContent='';await start();}
        catch(failure){status.textContent=failure.message;switchAccount.disabled=false;}
      };
    }
    return;
  }
  root.replaceChildren();
  add(root,'p','Sign in to the Tormie account that owns this request.');
  const form=add(root,'form');
  const email=field(form,'email','Email','input');email.type='email';email.autocomplete='username';
  const password=field(form,'password','Password','input');password.type='password';password.autocomplete='current-password';
  const signIn=add(form,'button','Sign in');signIn.type='submit';
  form.onsubmit=submit(form,async()=>{
    await api('/api/v1/auth/email/login',{email:email.value,password:password.value});
    password.value='';
    await start();
  });
  const config=await api('/api/v1/config');
  const reviewId=path.split('/').at(-1);
  for(const [provider,label] of [['google','Continue with Google'],['apple','Continue with Apple']]){
    if(config.auth?.providers?.[provider]!==true)continue;
    const link=add(root,'a',label);link.href='/api/v1/auth/'+provider+'/start?review_note='+encodeURIComponent(reviewId);
    add(root,'br');
  }
}
start().catch(error=>status.textContent=error.message);
</script></html>`);
}
