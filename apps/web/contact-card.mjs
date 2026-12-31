import {activeTranslator} from './interface-language.mjs';
import {escapeHTML as esc} from './api.mjs';

const fields=['name','relationship','tags','notes','alias','company','phone','email'];
const value=x=>Array.isArray(x)?x.join(', '):x||'';
const words=(key,args)=>activeTranslator()('contact.'+key,args);
export function renderContact(card,request,{editing=false,cancel,saved}={}){
  const root=document.createElement('section');
  root.className='people-card';
  root.tabIndex=-1;
  let profile={...card.profile},busy=false,key=crypto.randomUUID();
  const draw=()=>{
    root.dataset.contactState=card.state;
    const done=card.state!=='pending',prior=done?null:card.previous;
    const title=done?card.state:card.target?'update':'create';
    const data=fields.filter(k=>k!=='name'&&(done||k!=='notes')&&(value(profile[k])||value(prior?.[k])));
    const markup=k=>{
      const old=value(prior?.[k]),v=value(profile[k]),label=esc(words(k==='notes'?'memory':k));
      if(k==='notes'&&(editing||!done)){
        const original=old&&old!==v?'<details><summary>'+esc(words('oldMemory'))+'</summary><div>'+esc(old)+'</div></details>':'';
        return `<div class="people-memory"><label>${label}<textarea name="notes" rows="3" maxlength="8000"
          placeholder="${esc(words('memoryHint'))}">${esc(v)}</textarea></label>${original}</div>`;
      }
      const change=old&&old!==v?'<small>'+esc(words('previous',{value:old}))+'</small>':'';
      if(!editing)return '<div><dt>'+label+'</dt><dd>'+esc(v)+change+'</dd></div>';
      return '<label>'+label+'<input name="'+k+'" autocomplete="off" maxlength="'+(k==='email'?254:k==='tags'?1200:160)+'" value="'+esc(v)+'" '+
        (k==='name'?'required':k==='tags'?'placeholder="'+esc(words('tagHint'))+'"' :'')+'>'+change+'</label>';
    };
    const name=profile.name||words('name');
    const extra=fields.slice(4);
    // The People detail page provides its own editor with a versioned target.
    const readOnly=done&&!(card.state==='saved'&&card.id&&card.target);
    const actions=readOnly?'':done?`<footer>
      ${editing?'<button type="button" data-contact="cancel">'+esc(activeTranslator()('ios.cancel'))+'</button>'
        :card.previous?'<button type="button" data-contact="undo">'+esc(activeTranslator()('trash.undo'))+'</button>'
        :'<span class="people-spacer" aria-hidden="true"></span>'}
      ${editing?'':'<button type="button" data-contact="edit">'+esc(words('edit'))+'</button>'}
      ${editing?'<button type="submit" class="people-primary">'+esc(words('save'))+'</button>':''}</footer>`:`<footer>
      <button type="button" data-contact="dismiss">${esc(cancel?activeTranslator()('ios.cancel'):words('dismiss'))}</button>
      ${editing?'':'<button type="button" data-contact="edit">'+esc(words('edit'))+'</button>'}
      <button type="submit" class="people-primary">${esc(words('save'))}</button></footer>`;
    root.innerHTML=`<form><header><span aria-hidden="true">${esc(Array.from(profile.name||'＋')[0].toUpperCase())}</span>
      <div><small>${esc(words(title))}</small>${card.state!=='dismissed'?'<strong>'+esc(name)+'</strong>':''}</div></header>
      ${editing?fields.slice(0,4).map(markup).join('')+
        '<details '+(extra.some(k=>profile[k])?'open':'')+'><summary>'+esc(words('more'))+'</summary>'+extra.map(markup).join('')+'</details>':
        '<dl>'+data.map(markup).join('')+'</dl>'+(done?'':markup('notes'))}
      <p role="status"></p>${actions}</form>`;
    const form=root.querySelector('form');
    form.oninput=e=>{
      key=crypto.randomUUID();
      if(e.target.name==='notes')profile.notes=e.target.value;
    };
    form.onsubmit=e=>{e.preventDefault();e.stopPropagation();if(!readOnly)void submit('save');};
    form.onclick=e=>{
      const control=e.target.closest('[data-contact]');
      if(!control||busy)return;
      if(control.dataset.contact==='edit'){
        editing=true;profile={...card.profile};key=crypto.randomUUID();draw();root.querySelector('input').focus();
      }else if(control.dataset.contact==='cancel'&&card.state==='saved'){
        editing=false;profile={...card.profile};key=crypto.randomUUID();draw();
      }else if(control.dataset.contact==='undo'){
        void submit('undo');
      }else if(cancel)cancel();else void submit('dismiss');
    };
  };
  async function submit(action){
    if(busy)return;
    const form=root.querySelector('form');
    if(action==='save')profile.notes=form.elements.namedItem('notes').value.trim();
    if(action==='save'&&editing){
      profile=Object.fromEntries([...new FormData(form)].map(([k,v])=>[k,v.trim()]));
      profile.tags=profile.tags.split(/[,，、]/u).map(x=>x.trim()).filter(Boolean);
    }
    if(action==='save'&&!profile.name){editing=true;draw();root.querySelector('input').focus();return;}
    const body=action==='undo'?{card_id:card.id}:card.id?{card_id:card.id}:card.target?{target:card.target}:{};
    if(card.id&&card.state==='saved')body.expected_revision=card.target.revision;
    if(action==='save')body.profile=profile;
    busy=true;
    for(const el of form.elements)el.disabled=true;
    try{
      const result=await request('/library/contacts/'+action,{method:'POST',body,idempotencyKey:key});
      Object.assign(card,{previous:null,profile:null,target:null},result);
      profile=result.profile||{};
      editing=false;key=crypto.randomUUID();draw();
      saved?.(result);
    }catch(error){
      form.querySelector('[role=status]').textContent=error.status===409?words('conflict'):error.message||words('error');
      for(const el of form.elements)el.disabled=false;
    }finally{busy=false;}
  }
  root.addEventListener('keydown',event=>{
    if(event.isComposing)return;
    if(event.key==='Escape'){
      if(!editing||card.state!=='saved')return;
      event.preventDefault();event.stopPropagation();
      if(busy)return;
      editing=false;profile={...card.profile};key=crypto.randomUUID();draw();
      return;
    }
    if(event.key!=='Enter'||!(event.metaKey||event.ctrlKey)||busy)return;
    const save=root.querySelector('button[type=submit]');
    if(!save)return;
    event.preventDefault();event.stopPropagation();
    save.click();
  });
  if(card.state==='pending'&&!profile.name)editing=true;
  draw();
  return root;
}
