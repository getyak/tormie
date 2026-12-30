import {activeTranslator} from './interface-language.mjs';
import {escapeHTML as esc} from './api.mjs';

const fields=['name','relationship','tags','notes','alias','company','phone','email'];
const value=x=>Array.isArray(x)?x.join(', '):x||'';
const words=(key,args)=>activeTranslator()('contact.'+key,args);
export function renderContact(card,request,{editing=false,cancel,saved}={}){
  const root=document.createElement('section');
  root.className='people-card';
  let profile={...card.profile},busy=false,key=crypto.randomUUID();
  const draw=()=>{
    root.dataset.contactState=card.state;
    const done=card.state!=='pending',prior=done?null:card.previous;
    const title=done?card.state:card.target?'update':'create';
    const data=fields.filter(k=>k!=='name'&&(value(profile[k])||value(prior?.[k])));
    const markup=k=>{
      const old=value(prior?.[k]),v=value(profile[k]),label=esc(words(k));
      const change=old&&old!==v?'<small>'+esc(words('previous',{value:old}))+'</small>':'';
      if(!editing)return '<div><dt>'+label+'</dt><dd>'+esc(v)+change+'</dd></div>';
      return '<label>'+label+(k==='notes'?'<textarea name="notes" rows="2" maxlength="1200">'+esc(v)+'</textarea>':
        '<input name="'+k+'" autocomplete="off" maxlength="'+(k==='email'?254:k==='tags'?1200:160)+'" value="'+esc(v)+'" '+
        (k==='name'?'required':k==='tags'?'placeholder="'+esc(words('tagHint'))+'"':'')+'>')+change+'</label>';
    };
    const name=profile.name||words('name');
    const extra=fields.slice(4);
    const actions=done?'':`<footer>
      <button type="button" data-contact="dismiss">${esc(cancel?activeTranslator()('ios.cancel'):words('dismiss'))}</button>
      ${editing?'':'<button type="button" data-contact="edit">'+esc(words('edit'))+'</button>'}
      <button type="submit" class="people-primary">${esc(words('save'))}</button></footer>`;
    root.innerHTML=`<form><header><span aria-hidden="true">${esc(Array.from(profile.name||'＋')[0].toUpperCase())}</span>
      <div><small>${esc(words(title))}</small>${card.state!=='dismissed'?'<strong>'+esc(name)+'</strong>':''}</div></header>
      ${editing?fields.slice(0,4).map(markup).join('')+
        '<details '+(extra.some(k=>profile[k])?'open':'')+'><summary>'+esc(words('more'))+'</summary>'+extra.map(markup).join('')+'</details>':
        '<dl>'+data.map(markup).join('')+'</dl>'}
      <p role="status"></p>${actions}</form>`;
    const form=root.querySelector('form');
    form.oninput=()=>{key=crypto.randomUUID();};
    form.onsubmit=e=>{e.preventDefault();e.stopPropagation();void submit('save');};
    form.onclick=e=>{
      const control=e.target.closest('[data-contact]');
      if(!control||busy)return;
      if(control.dataset.contact==='edit'){editing=true;draw();root.querySelector('input').focus();}
      else if(cancel)cancel();else void submit('dismiss');
    };
  };
  async function submit(action){
    if(busy)return;
    const form=root.querySelector('form');
    if(editing){
      profile=Object.fromEntries([...new FormData(form)].map(([k,v])=>[k,v.trim()]));
      profile.tags=profile.tags.split(/[,，、]/u).map(x=>x.trim()).filter(Boolean);
    }
    if(action==='save'&&!profile.name){editing=true;draw();root.querySelector('input').focus();return;}
    const body=card.id?{card_id:card.id}:card.target?{target:card.target}:{};
    if(action==='save')body.profile=profile;
    busy=true;
    for(const el of form.elements)el.disabled=true;
    try{
      const result=await request('/library/contacts/'+action,{method:'POST',body,idempotencyKey:key});
      Object.assign(card,{previous:null,profile:null,target:null},result);
      profile=result.profile||{};
      editing=false;draw();
      saved?.(result);
    }catch(error){
      form.querySelector('[role=status]').textContent=error.status===409?words('conflict'):error.message||words('error');
      for(const el of form.elements)el.disabled=false;
    }finally{busy=false;}
  }
  if(card.state==='pending'&&!profile.name)editing=true;
  draw();
  return root;
}
