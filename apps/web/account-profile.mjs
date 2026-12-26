import {escapeHTML as esc} from './api.mjs';
import {icon} from './desktop-icons.mjs';

// Owner-bound cache. Display names stay local, including on legacy profiles.
const key='account-profile-v1';
const tones=['sage','lake','clay','iris','ink'];
export function profileValue(value){
  return {
    revision:Number.isSafeInteger(value?.revision)&&value.revision>0?value.revision:0,
    name:typeof value?.name==='string'?Array.from(value.name.trim()).slice(0,60).join(''):'',
    tone:tones.includes(value?.tone)?value.tone:tones[0],
    photo:typeof value?.photo==='string'&&value.photo.length<240000&&/^data:image\/jpeg;base64,[a-zA-Z0-9+/]+=*$/.test(value.photo)?value.photo:''
  };
}
function checkedAvatar(value,userId){
  const clean=profileValue(value);
  if(!userId||value?.user_id!==userId||clean.revision!==value.revision||
     clean.photo!==value.photo||clean.tone!==value.tone)throw Error('Invalid account avatar');
  return {photo:clean.photo,tone:clean.tone,revision:clean.revision};
}
export async function readProfile(storage,request,userId){
  let local=profileValue();
  try{local=profileValue(await storage.read(key));}catch{}
  try{
    const avatar=checkedAvatar(await request('/account/avatar'),userId);
    // No server history yet. Keep the old device-only image until explicit Save.
    if(!avatar.revision||avatar.revision<=local.revision)return local;
    const next={...local,...avatar};
    try{await storage.save(key,next);}catch{}
    return next;
  }catch{return local;}
}
export function portrait(profile,name){
  const initial=Array.from(name?.trim()||'T')[0].toLocaleUpperCase();
  return `<span aria-hidden="true" class="ac-portrait" data-tone="${profile.tone}">${esc(initial)}${profile.photo?`<img alt="" src="${profile.photo}">`:''}</span>`;
}

export function renderAccountAvatar(avatar,profile,label){
  avatar.innerHTML=portrait(profile,label);
  const photo=avatar.querySelector('img');
  photo?.addEventListener('error',()=>photo.remove(),{once:true});
}

// A two-ink landscape in the right margin of the card. The paper fades behind long names.
const hills=`<svg class="ac-hills" viewBox="0 0 320 150" preserveAspectRatio="xMaxYMax slice" aria-hidden="true">
 <circle fill="#d69666" opacity=".86" cx="231" cy="45" r="19"/>
 <g fill="currentColor">
 <path opacity=".15" d="M0 128 Q66 105 121 89T200 64Q220 60 247 69T320 53V150H0Z"/>
 <path opacity=".23" d="M0 132Q70 125 123 98T197 85Q227 89 250 81T320 59V150H0Z"/>
 <path opacity=".33" d="M0 150Q72 126 118 118T179 98Q205 86 241 91T320 79V150Z"/>
 <path opacity=".55" d="M65 150Q122 135 190 118T266 102T320 87V150Z"/>
 <path opacity=".81" d="M147 150Q197 132 224 134T278 122T320 113V150Z"/>
 </g>
 <path d="M142 48q4-1 8 3q2-5 8-6m9-10q4 0 6 3q2-4 6-5" stroke="currentColor" stroke-width="1.5" fill="none" stroke-linecap="round"/>
</svg>`;

export function profileCard({profile,name,email,user,t}){
  const verified=user?.email_verified===true;
  return `<section class="as-profile" data-tone="${profile.tone}" aria-label="${t('prefs.yourAccount')}">
    ${hills}
    <button type="button" id="ac-photo" class="ac-photo" data-edit-profile aria-label="${t('profile.change')}" title="${t('profile.change')}">
      ${portrait(profile,name)}<span class="ac-camera">${icon('camera',15)}</span>
    </button>
    <div class="ac-byline">
      <h3>${esc(name)}</h3>
      ${email?`<p>${esc(email)}</p>`:''}
      <div class="ac-actions"><button type="button" id="ac-edit" data-edit-profile>${t('profile.edit')}</button>
      ${verified?`<span class="ac-verified">${icon('check',14)}${t('prefs.verifiedEmail')}</span>`:''}</div>
    </div>
  </section>`;
}

export function editProfile({root,profile,fallback,storage,request,userId,t,valid,finish}){
  const dialog=document.createElement('dialog');
  dialog.className='ac-editor';
  dialog.setAttribute('aria-labelledby','ac-editor-title');
  dialog.innerHTML=`<form>
    <h3 id="ac-editor-title">${t('profile.edit')}</h3>
    <div class="ac-preview"></div>
    <input type="file" hidden accept="image/jpeg,image/png,image/webp,image/heic,image/heif" aria-label="${t('profile.choose')}">
    <label class="ac-zoom" hidden>${t('profile.zoom')}<input type="range" min="1" max="3" value="1" step=".01"></label>
    <div class="ac-media"><button type="button" data-choose>${t('profile.choose')}</button>
    <button type="button" data-clear>${t('profile.remove')}</button></div>
    <div class="ac-palette" role="group" aria-label="${t('profile.color')}">${tones.map(tone=>`<button type="button" data-tone="${tone}" aria-label="${t('profile.'+tone)}"></button>`).join('')}</div>
    <label class="ac-name">${t('profile.name')}<input type="text" autocomplete="off" maxlength="60" placeholder="${esc(fallback)}"></label>
    <p class="as-note">${t('profile.local')}</p>
    <p class="as-error" role="alert" hidden></p>
    <div class="as-form-actions"><button type="button" data-cancel>${t('prefs.cancel')}</button>
      <button class="as-primary" type="submit">${t('profile.save')}</button></div>
  </form>`;
  root.append(dialog);
  const at=selector=>dialog.querySelector(selector);
  const input=at('[type=text]'),preview=at('.ac-preview'),picker=at('[type=file]'),zoom=at('[type=range]'),error=at('[role=alert]');
  let value={...profile},saving=false,version=0;
  const active=()=>dialog.isConnected&&valid();
  const showError=key=>{error.hidden=!key;error.textContent=key?t(key):'';};
  input.value=value.name;
  function paint(){
    preview.innerHTML=portrait(value,input.value.trim()||fallback);
    at('[data-clear]').hidden=!value.photo;
    at('.ac-zoom').hidden=true;
    indicateTone();
  }
  function indicateTone(){
    for(const button of dialog.querySelectorAll('.ac-palette button')){
      button.setAttribute('aria-pressed',String(button.dataset.tone===value.tone));
    }
  }
  function done(saved,conflict=false){
    version++;dialog.close();dialog.remove();finish(saved,conflict);
  }
  dialog.oncancel=e=>{e.preventDefault();if(!saving)done();};
  at('[data-cancel]').onclick=()=>done();
  input.oninput=()=>{if(!value.photo&&!at('canvas'))paint();};
  paint();
  for(const button of dialog.querySelectorAll('.ac-palette button'))button.onclick=()=>{
    value.tone=button.dataset.tone;
    if(!at('canvas'))paint();
    else indicateTone();
  };
  at('[data-choose]').onclick=()=>picker.click();
  at('[data-clear]').onclick=()=>{version++;at('[type=submit]').disabled=false;value.photo='';zoom.oninput=null;paint();showError();};
  picker.onchange=async()=>{
    const file=picker.files[0];picker.value='';
    if(!file||saving)return;
    const run=++version;
    showError();
    at('[type=submit]').disabled=false;
    if(!/^image\/(jpeg|png|webp|heic|heif)$/i.test(file.type)){showError('profile.invalid');return;}
    const url=URL.createObjectURL(file),image=new Image();
    at('[type=submit]').disabled=true;
    try{
      image.src=url;await image.decode();
      if(!active()||version!==run)return;
      const canvas=document.createElement('canvas');
      canvas.width=canvas.height=320;
      canvas.tabIndex=0;
      canvas.setAttribute('aria-label',t('profile.move'));
      const context=canvas.getContext('2d');
      let x=image.naturalWidth/2,y=image.naturalHeight/2,size,drag;
      zoom.value='1';
      function draw(dx=0,dy=0){
        size=Math.min(image.naturalWidth,image.naturalHeight)/Number(zoom.value);
        x=Math.max(size/2,Math.min(image.naturalWidth-size/2,x+dx));
        y=Math.max(size/2,Math.min(image.naturalHeight-size/2,y+dy));
        context.fillStyle='#fff';context.fillRect(0,0,320,320);
        context.drawImage(image,x-size/2,y-size/2,size,size,0,0,320,320);
      }
      draw();
      zoom.oninput=()=>draw();
      canvas.onpointerdown=e=>{canvas.setPointerCapture(e.pointerId);drag=e;};
      canvas.onpointermove=e=>{
        if(!drag||!canvas.hasPointerCapture(e.pointerId))return;
        const k=size/canvas.getBoundingClientRect().width;
        draw((drag.clientX-e.clientX)*k,(drag.clientY-e.clientY)*k);drag=e;
      };
      canvas.onkeydown=e=>{
        const delta={ArrowLeft:[1,0],ArrowRight:[-1,0],ArrowUp:[0,1],ArrowDown:[0,-1]}[e.key];
        if(delta){e.preventDefault();draw(delta[0]*size/30,delta[1]*size/30);}
      };
      preview.replaceChildren(canvas);
      at('[data-clear]').hidden=at('.ac-zoom').hidden=false;
    }catch{if(active()&&run===version)showError('profile.invalid');}
    finally{URL.revokeObjectURL(url);if(active()&&run===version)at('[type=submit]').disabled=false;}
  };
  at('form').onsubmit=async e=>{
    e.preventDefault();
    if(!active()||saving||at('[type=submit]').disabled)return;
    saving=true;
    for(const el of e.target.elements)el.disabled=true;
    try{
      const canvas=at('canvas');
      const next=profileValue({revision:profile.revision,name:input.value,tone:value.tone,photo:canvas?canvas.toDataURL('image/jpeg',.89):value.photo});
      if(canvas&&!next.photo)throw Error();
      const {photo,tone,revision}=next;
      if(photo!==profile.photo||tone!==profile.tone||(!revision&&(photo||tone!=='sage'||profile.photo||profile.tone!=='sage'))){
        const result=checkedAvatar(await request('/account/avatar',{method:'PUT',body:{photo,tone,revision}}),userId);
        if(!result.revision||result.photo!==photo||result.tone!==tone)throw Error();
        next.revision=result.revision;
      }
      if(!active())return;
      await storage.save(key,next);
      if(active())done(next);
    }catch(error){
      if(active()&&error.status===409){done(null,true);return;}
      if(active()){showError('profile.failed');saving=false;for(const el of e.target.elements)el.disabled=false;}
    }
  };
  dialog.showModal();
}
