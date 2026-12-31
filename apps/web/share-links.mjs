// The random key remains after '#' and is never part of the HTTP request.
function base64(bytes) {
  let binary='';
  for(let i=0;i<bytes.length;i+=16384)binary+=String.fromCharCode(...bytes.subarray(i,i+16384));
  return btoa(binary);
}
export async function sealText(text) {
  const bytes=new TextEncoder().encode(text);
  if(!bytes.length||bytes.length>65536)throw new Error('Length');
  const key=crypto.getRandomValues(new Uint8Array(32)),iv=crypto.getRandomValues(new Uint8Array(12));
  const secret=await crypto.subtle.importKey('raw',key,'AES-GCM',false,['encrypt']);
  const payload=new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv},secret,bytes));
  const sealed=new Uint8Array(12+payload.length);
  sealed.set(iv);sealed.set(payload,12);
  return {ciphertext:base64(sealed),key:base64(key)};
}

export function installReadingLinks({dialog,signal,controls,request,origin,alive,label,words}){
  if(!request || !crypto.subtle || !origin || !/^https:\/\/|^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/.test(origin))return;
  const entry=document.createElement('button');
  entry.className='quiet-button';entry.dataset.readingLinks='';
  const menu=dialog.querySelector('.share-export-menu');
  menu.querySelector('p')?.remove();menu.append(entry);
  const sheet=document.createElement('dialog');
  sheet.className='edition-reader edition-links';
  sheet.innerHTML=`<div class="edition-row"><strong>${label('links')}</strong><button class="quiet-button" data-exit>${label('done')}</button></div>
    <p>${label('linkConsent')}</p><pre></pre><div class="edition-row">
    <select aria-label="${label('expires')}"><option value="1">${label('hour')}</option><option value="24">${label('day')}</option><option value="168">${label('week')}</option></select>
    <button class="solid-button" data-create>${label('createLink')}</button></div>
    <div data-created hidden><input type="text" readonly aria-label="${label('links')}"><button class="quiet-button" data-link>${label('copyLink')}</button></div>
    <p role="status"></p><div data-active></div>`;
  dialog.append(sheet);
  const $=selector=>sheet.querySelector(selector);
  let generation=0,created,busy=false,pendingCreate=null;
  function connectivity(){
    const offline=navigator.onLine===false;
    entry.textContent=label(offline?'publicLinksUnavailable':'links');
    // Preserve a generated URL across a connection change. Only the open sheet has its key.
    const blocked=offline||busy;
    $('[data-create]').disabled=blocked||!$('pre').textContent.trim()||!!created;
    $('[data-create]').textContent=label(offline?'publicLinksUnavailable':'createLink');
    for(const revoke of sheet.querySelectorAll('[data-active] button'))revoke.disabled=blocked;
  }
  const refresh=()=>{connectivity();controls();};
  window.addEventListener('online',refresh,{signal});
  window.addEventListener('offline',refresh,{signal});
  connectivity();
  const active=stamp=>alive()&&sheet.open&&generation===stamp;
  const run=async work=>{
    if(busy||navigator.onLine===false)return;
    const stamp=++generation;busy=true;
    $('[role=status]').textContent='';
    connectivity();
    try{await work(stamp);}catch{if(active(stamp))$('[role=status]').textContent=label('failed');}
    finally{
      if(active(stamp)){busy=false;connectivity();}
    }
  };
  const post=(path,body,idempotencyKey=crypto.randomUUID())=>request(path,{method:'POST',body,idempotencyKey});
  async function list(stamp){
    if(!active(stamp))return;
    const {links}=await request('/reading-links');
    if(!active(stamp))return;
    const rows=$('[data-active]');rows.replaceChildren();
    for(const item of links){
      const row=document.createElement('div');row.className='edition-row';
      const span=document.createElement('span');span.textContent=label('expires')+' · '+new Date(item.expires).toLocaleString()+' · '+item.id.slice(0,6);
      const revoke=document.createElement('button');revoke.className='quiet-button';revoke.textContent=label('revoke');
      revoke.onclick=()=>run(async token=>{
        if(!active(token))return;
        await post('/reading-links/revoke',{id:item.id});
        if(!active(token))return;
        if(created===item.id){created=null;$('input').value='';$('[data-created]').hidden=true;}
        await list(token);
      });
      row.append(span,revoke);rows.append(row);
    }
  }
  entry.onclick=()=>{
    if(!alive()||entry.disabled||navigator.onLine===false)return;
    menu.parentElement.open=false;
    $('pre').textContent=words();sheet.showModal();void run(list);
  };
  $('[data-exit]').onclick=()=>sheet.close();
  sheet.oncancel=e=>e.stopPropagation();
  sheet.onclose=()=>{generation++;busy=false;created=null;pendingCreate=null;$('[data-created]').hidden=true;$('input').value='';$('pre').textContent='';$('[data-active]').replaceChildren();};
  $('[data-create]').onclick=()=>run(async stamp=>{
    const hours=Number($('select').value),text=$('pre').textContent;
    // Keep one sealed payload and idempotency key until the service answers,
    // so a lost response or retry returns the same link instead of making two.
    if(!pendingCreate||pendingCreate.text!==text||pendingCreate.hours!==hours){
      const {ciphertext,key}=await sealText(text);
      if(!active(stamp))return;
      pendingCreate={text,hours,ciphertext,key,idempotencyKey:crypto.randomUUID()};
    }
    if(navigator.onLine===false)return;
    const {ciphertext,key,idempotencyKey}=pendingCreate;
    const result=await post('/reading-links',{ciphertext,hours},idempotencyKey);
    if(!active(stamp))return;
    pendingCreate=null;
    created=result.id;
    $('input').value=new URL('/api/v1/reading/'+encodeURIComponent(result.id)+'#'+key,origin).href;
    $('[data-created]').hidden=false;
    await list(stamp);
  });
  $('[data-link]').onclick=async()=>{
    if(!alive()||!created)return;
    try{await navigator.clipboard.writeText($('input').value);$('[role=status]').textContent=label('copied');}
    catch{$('input').focus();$('input').select();}
  };
}
