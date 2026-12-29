import { clock, composeEdition, pickStyle, privateWords, redact, samplesFor, waveform } from './share-editions.mjs';
import { shareProjection } from './share-markdown.mjs';
import { readRecording, voiceMovie, proofPDF } from './share-output.mjs';

export function mountComposer({dialog,source,t,options,alive,signal,ownerID,scope,audioURL,save,paint,refresh,state,status,selectPage,photoOCR,decodePhoto}) {
  const $=selector=>dialog.querySelector(selector);
  const label=key=>t('share.'+(key==='poster'?'dataPoster':key));
  const choices=keys=>keys.map(key=>`<option value="${key}">${label(key)}</option>`).join('');
  const button=(key,caption=label(key))=>`<button type="button" class="quiet-button" data-do="${key}">${caption}</button>`;
  const note = source.kind==='note', audio = source.audio;
  const original = source.blocks.map((block,index)=>({...block,date:note?source.date:undefined,origin:index,derived:note?source.derived:block.derived}));
  const ownsRecording=()=>draft.items.some(item=>item.origin===0);
  const hasPhoto=original.some(i=>i.images?.length);
  const audioOnly=audio?.length && !hasPhoto && !original[0]?.text.trim();
  const initial = {mode:audioOnly?'voice':'continuous',items:original,anonymous:false,replacements:{},arrangement:'stacked',clips:[],edited:false};
  let draft = initial, history=[], future=[], buffer, start=0, end=0, playing, loading=false;
  let voiceArt, artRevision=0, pendingAudio;
  const clearArt=()=>{artRevision++;voiceArt?.bitmap.close?.();voiceArt=null;};
  signal.addEventListener('abort',clearArt,{once:true});
  const presetKey=scope && 'tormie.edition.v1:'+scope+':'+samplesFor(source);
  let preset;
  try {if (presetKey) preset=JSON.parse(localStorage.getItem(presetKey));}catch{}
  const metrics = note && (original[0].text.match(/^[•·*\s-]*\d[\d.,%]*[^\n]{1,34}$/gmu)||[]).length>=2;
  const modeKeys=['continuous','carousel','book',...(metrics?['poster']:[]),...(source.candidates?['compare','collection']:[]),...(audio?['voice']:[])];
  $('.share-settings').insertAdjacentHTML('afterbegin',`
    <div class="edition-head">
      <select data-edition aria-label="${label('edition')}">${choices(modeKeys)}</select>
      <button type="button" class="quiet-button" data-do="undo" aria-label="${label('undo')}">↶</button>
      <button type="button" class="quiet-button" data-do="redo" aria-label="${label('redo')}">↷</button>
      ${button('reader')}
    </div>
    <div class="edition-voice" hidden>
      <select data-recording aria-label="${label('voice')}" ${audio?.length>1?'':'hidden'}></select>
      ${button('loadVoice')}
      ${audio&&!hasPhoto?'<input type="file" hidden data-postcard accept="image/jpeg,image/png,image/webp">'+button('voicePhoto'):''}
      <div data-trim hidden>
        <div class="edition-row">
          <label>${label('clipStart')} <input type="number" min="0" step=".1" data-start></label>
          <label>${label('clipEnd')} <input type="number" min="0" step=".1" data-end></label>
          ${button('listen')}
        </div>
        <p class="share-scope">${label('clipHint')}</p>
        ${button('movie')}
      </div>
    </div>
    <div data-bindings hidden>
      <select data-arrangement aria-label="${label('compare')}">${choices(['stacked','columns','letters'])}</select>
      <select data-nearby aria-label="${label('addRecord')}"></select>
    </div>
    <div class="edition-warning" hidden>${label('smallPhoto')} ${button('ownPages')}</div>`);
  $('.share-theme-picker').insertAdjacentHTML('afterend',`
    <details class="edition-compose"><summary><span>${label('arrange')}</span><span data-items></span></summary>
      <div data-parts></div>
      <div class="edition-row">${button('chronological')}${button('startOver')}</div>
    </details>
    <details class="edition-privacy"><summary><span>${label('privacy')}</span><span data-risk-count></span></summary>
      <label class="share-toggle"><input type="checkbox" data-anonymous>${label('anonymous')}</label>
      <div data-risks></div>
      <div data-check-photos hidden>${button('scan')}<p data-scan class="share-scope">${label('inspect')}</p></div>
      <p class="share-scope">${label('privacyHint')}</p>
    </details>`);
  $('.share-refinements').insertAdjacentHTML('beforeend',`<div class="edition-row" ${presetKey?'':'hidden'}>${button('preset')}${button('restoreStyle')}</div>`);
  $('.share-export-menu').insertAdjacentHTML('afterbegin',button('pdf')+button('markdown'));
  $('.share-text-proof').insertAdjacentHTML('beforeend',`<div class="edition-row">${button('shortCopy')}${button('quote')}</div>`);
  const action=key=>$('button[data-do="'+key+'"]');
  const stop=()=>{if (playing) {void playing.close();playing=null;}action('listen').textContent=label('listen');};
  signal.addEventListener('abort',()=>{stop();cancelRecording();buffer=null;history=[];future=[];},{once:true});
  const controls=$('.edition-compose');
  const excerptSource=source.transcript;
  if(excerptSource){
    controls.querySelector('summary').insertAdjacentHTML('afterend',button('transcriptSource'));
    action('transcriptSource').onclick=()=>{
      if(!ownsRecording())return;
      replace({items:[{...original[0],text:excerptSource,derived:true}],simple:false,cover:'',clips:[]});
    };
  }
  const styles=['plain','large','bold','marker','underline'];
  const snapshot=()=>({draft,style:pickStyle(options),excluded:original.flatMap(i=>i.images||[]).map(a=>a.excluded)});
  const originalState=snapshot();
  function remember() {
    history.push(snapshot()); if (history.length>40) history.shift();
    future=[];
  }
  function replace(next, keep=false) {
    if (!alive()||state().busy) return;
    remember();
    if(next.items && (next.items.length<draft.items.length || draft.items.some(v=>!next.items.some(i=>i.origin===v.origin)))){
      next={...next,cover:'',clips:[]};
    }
    draft={...draft,...next};
    sync(keep);
  }
  function restore(saved) {
    draft=saved.draft;
    Object.assign(options,saved.style);
    original.flatMap(i=>i.images||[]).forEach((a,i)=>a.excluded=saved.excluded[i]);
    sync();
  }
  function sync(keep=false) {
    stop();
    if(audio){
      $('[data-edition] option[value=voice]').disabled=!ownsRecording();
      if(!ownsRecording() && draft.mode==='voice')draft={...draft,mode:'continuous'};
    }
    const voice=draft.mode==='voice';
    if(!voice){clearArt();cancelRecording();}
    if(!ownsRecording())buffer=null;
    if(action('voicePhoto'))action('voicePhoto').textContent=label(voiceArt?'removeVoicePhoto':'voicePhoto');
    if(excerptSource)action('transcriptSource').hidden=!ownsRecording();
    const comparison=draft.mode==='compare', collection=draft.mode==='collection';
    $('[data-edition]').value=draft.mode;
    $('[data-anonymous]').checked=draft.anonymous;
    $('[data-arrangement]').value=draft.arrangement;
    $('[data-arrangement]').hidden=!comparison;
    $('[data-bindings]').hidden=!comparison&&!collection;
    $('.edition-voice').hidden=!voice;
    $('[data-trim]').hidden=!buffer;
    action('loadVoice').hidden=!!buffer;
    if (buffer) {
      $('[data-start]').value=start; $('[data-end]').value=end;
      $('[data-start]').max=$('[data-end]').max=buffer.duration;
      action('movie').textContent=label('movie')+' · '+clock(Math.ceil(end-start));
      action('movie').hidden=!window.MediaRecorder || !HTMLCanvasElement.prototype.captureStream;
      if(action('movie').hidden) $('[data-trim] p').textContent=label('noMovie');
    }
    options.edition=draft.mode;
    options.wave=voice && buffer ? {bins:waveform(buffer,start,end),duration:end-start} : null;
    options.bookTitle=label(draft.mode==='poster'?'dataPoster':'bookTitle');options.bookEnd=label('bookEnd');
    options.cover=shareProjection({text:redact(draft.cover||'',draft.replacements)},note).text;
    if (!keep) parts();
    refresh(keep);
  }
  function project() {
    const value=projectText();
    if(!voiceArt || draft.mode!=='voice' || !ownsRecording())return value;
    const index=draft.items.findIndex(i=>i.origin===0);
    return {...value,blocks:value.blocks.map((item,i)=>index===i?{...item,images:[voiceArt]}:item)};
  }
  function projectText() {
    if (draft===initial || (draft.simple && !draft.anonymous && !Object.keys(draft.replacements).length && draft.items.length===1)) {
      return draft.items[0]?.text===original[0]?.text ? source : {...source,title:source.derived?label('editedTranscript'):source.title,blocks:draft.items};
    }
    const result=composeEdition(source,{...draft,dates:options.showsDate},t);
    if (result.blocks.length===1 && !result.date && !note && !draft.anonymous) result.date=source.date;
    return result;
  }
  function renderOptions() {
    if (!draft.anonymous) return draft.items.length===1 && ownsRecording() ? options : {...options,tags:[],showsLocation:false};
    return {...options,showsDate:false,showsTime:false,showsLocation:false,showsNotes:false,showsDays:false,
      showsCount:false,showsName:false,showsSignature:false,tags:[]};
  }
  function arrange(from,to) {
    const items=draft.items.slice(); items.splice(to,0,...items.splice(from,1)); replace({items,simple:false});
  }
  const byDate=(a,b)=>Date.parse(a.date)-Date.parse(b.date);
  function parts() {
    const list=$('[data-parts]');list.replaceChildren();
    if(!controls.open)return;
    action('chronological').hidden=draft.items.length<2 || !draft.items.every(i=>i.date);
    draft.items.forEach((item,index)=>{
      const node=document.createElement('section');node.className='edition-part';
      node.innerHTML=`<div class="edition-row"><span draggable="true">⋮⋮  ${index+1}</span>
        <input type="text" maxlength="32" placeholder="${label('section')}" aria-label="${label('section')}">
        <button class="quiet-button" aria-label="${label('moveUp')}">↑</button><button class="quiet-button" aria-label="${label('moveDown')}">↓</button>
        <button class="quiet-button" aria-label="${label('omit')}">×</button></div>
        <textarea rows="3" aria-label="${label('cardText')} ${index+1}" spellcheck="false"></textarea>
        <div class="edition-row"><select aria-label="${label('emphasis')}">${choices(styles)}</select>
        <label class="share-toggle"><input type="checkbox">${label('newPage')}</label></div>
        <div class="edition-row excerpt-tools">${button('excerpt')}${button('clip')}${button('split')}${button('paragraphs')}${button('cover')}${button('quote')}</div>`;
      const handle=node.querySelector('span');
      handle.ondragstart=e=>e.dataTransfer.setData('application/tormie-part',String(index));
      node.ondragover=e=>e.preventDefault();
      node.ondrop=e=>{e.preventDefault();const from=e.dataTransfer.getData('application/tormie-part');if(from && draft.items[+from])arrange(+from,index);};
      const [up,down,remove]=node.querySelectorAll('button');
      up.disabled=!index; down.disabled=index===draft.items.length-1; remove.disabled=draft.items.length===1;
      up.onclick=()=>arrange(index,index-1);down.onclick=()=>arrange(index,index+1);
      remove.onclick=()=>replace({items:draft.items.filter((_,i)=>i!==index),simple:false});
      const set=(values,keep=false)=>replace({items:draft.items.map((v,i)=>i===index?{...v,...values}:v),edited:true,simple:false},keep);
      const area=node.querySelector('textarea'), title=node.querySelector('input'), emphasis=node.querySelector('select'), page=node.querySelector('[type=checkbox]');
      title.value=redact(item.heading||"",draft.replacements);title.oninput=()=>set({heading:title.value},true);
      area.value=redact(item.text,draft.replacements);area.oninput=()=>set({text:area.value},true);
      emphasis.value=item.emphasis||'plain';emphasis.onchange=()=>set({emphasis:emphasis.value},true);
      page.checked=!!item.startPage;page.disabled=!index;page.onchange=()=>set({startPage:page.checked},true);
      const selected=()=>area.value.slice(area.selectionStart,area.selectionEnd);
      const find=key=>node.querySelector('[data-do="'+key+'"]');
      find('excerpt').onclick=()=>{if(selected())set({text:selected()});else area.focus();};
      find('cover').onclick=()=>replace({mode:'book',cover:selected()||area.value.split('\n')[0]});
      find('quote').onclick=()=>copyQuote(redact(selected()||area.value,draft.replacements));
      find('clip').onclick=()=>{
        if(!selected())return area.focus();
        replace({clips:[...draft.clips,{...draft.items[index],text:selected(),images:[]}],simple:false});
      };
      find('paragraphs').onclick=()=>{
        const paragraphs=area.value.split(/(?<=\n)\s*\n/u).filter(part=>part.trim());
        if(paragraphs.length<2)return;
        const items=draft.items.slice(),v=items[index];
        items.splice(index,1,...paragraphs.map((text,i)=>({...v,text,heading:i?'':v.heading,images:i===paragraphs.length-1?v.images:[],startPage:i===0&&v.startPage})));
        replace({items,simple:false,mode:draft.mode==='compare'?'carousel':draft.mode});
      };
      find('split').onclick=()=>{
        const at=area.selectionStart;
        if(!at||at===area.value.length)return area.focus();
        const items=draft.items.slice(),v=items[index];
        items.splice(index,1,{...v,text:area.value.slice(0,at),images:[]},{...v,text:area.value.slice(at),heading:'',startPage:true});
        replace({items,simple:false,mode:draft.mode==='compare'?'carousel':draft.mode});
      };
      list.append(node);
    });
    if(draft.clips.length) {
      list.insertAdjacentHTML('afterbegin',button('useClips',label('useClips')+' · '+draft.clips.length));
      action('useClips').onclick=()=>replace({items:draft.clips,clips:[],edited:true,mode:'continuous',simple:false,cover:''});
    }
  }
  const nearby=$('[data-nearby]');
  $('[data-edition]').onchange=e=>{
    const mode=e.target.value;
    if(['collection','compare'].includes(mode)){
      const records=source.candidates();
      if(mode==='compare'&&draft.items.length>2){$('[data-edition]').value=draft.mode;controls.open=true;status(label('pickRecord'));return;}
      nearby.replaceChildren(new Option(label(mode==='compare'?'pickRecord':'addRecord'),''));
      records.forEach(({date,text},i)=>nearby.add(new Option(new Date(date).toLocaleDateString(options.language)+'  '+text.slice(0,45),String(i))));
      nearby.onchange=()=>{
        if(!nearby.value)return;
        const origin='extra'+nearby.value;
        const row={...records[+nearby.value],origin};
        const items=(draft.mode==='compare'?[draft.items.find(i=>i.origin===0)||draft.items[0]]:draft.items).filter(i=>i.origin!==origin);
        nearby.value='';replace({items:[...items,row].sort(byDate),simple:false});
      };
    }
    replace({mode,simple:false,items: mode==='compare'?draft.items.slice().sort(byDate):draft.items});
  };
  $('[data-arrangement]').onchange=e=>replace({arrangement:e.target.value});
  action('chronological').onclick=()=>replace({items:draft.items.slice().sort(byDate)});
  action('startOver').onclick=()=>{remember();clearArt();cancelRecording();buffer=null;recording.selectedIndex=0;restore(originalState);};
  action('undo').onclick=()=>{if(history.length){future.push(snapshot());restore(history.pop());}};
  action('redo').onclick=()=>{if(future.length){history.push(snapshot());restore(future.pop());}};
  action('preset').onclick=()=>{
    try{const value=pickStyle(options);localStorage.setItem(presetKey,JSON.stringify(value));preset=value;status(label('preset')+' ✓');action('restoreStyle').hidden=false;}catch{status(label('failed'));}
  };
  action('restoreStyle').onclick=()=>{if(preset){remember();Object.assign(options,pickStyle(preset));sync();}};
  $('[data-anonymous]').onchange=e=>replace({anonymous:e.target.checked});
  function privacy(){
    const risks=$('[data-risks]');
    const words=privateWords(draft.items.flatMap(item=>[item.author,item.heading,item.text]).concat(draft.cover).join('\n'));
    $('[data-risk-count]').textContent=words.length?String(words.length):'';
    risks.replaceChildren();
    for(const word of words) {
      const row=document.createElement('label');row.className='edition-row';
      const value=document.createElement('span');value.textContent=word;
      const select=document.createElement('select');select.innerHTML=choices(['keep','mask','hide']);
      select.value=draft.replacements[word]||'keep';
      select.onchange=()=>replace({replacements:{...draft.replacements,[word]:select.value},clips:[],cover:''});
      row.append(value,select);risks.append(row);
    }
  }
  const visiblePhotos=()=>project().blocks.flatMap(b=>b.images||[]).filter(i=>!i.excluded && options.includesImages);
  action('scan').onclick=async()=>{
    const box=$('[data-scan]');box.textContent=label('inspect');
    for(const image of visiblePhotos()) {
      if(!image.bitmap||image.excluded)continue;
      try{
        const detector=window.TextDetector && new TextDetector();
        const text=detector?(await detector.detect(image.bitmap)).map(v=>v.rawValue).join('\n'):await photoOCR?.(image);
        if(!alive())return;
        if(text!=null&&!privateWords(text).length)continue;
      }catch{ /* Always allow manual review when on-device OCR isn't available. */ }
      if(!alive() || !visiblePhotos().includes(image))continue;
      const omit=document.createElement('button');omit.className='quiet-button';
      omit.textContent=label('hide')+' · '+image.number;
      omit.onclick=()=>{if(image===voiceArt)clearArt();else{remember();image.excluded=true;}sync();omit.remove();};box.append(omit);
    }
  };
  const file=$('[data-postcard]');
  if(file){
    action('voicePhoto').onclick=()=>{
      if(voiceArt){clearArt();sync();return;}
      file.click();
    };
    file.onchange=async()=>{
      const chosen=file.files[0]; file.value='';
      if(!chosen)return;
      const version=++artRevision;
      try{
        const photo=await decodePhoto(chosen,signal);
        if(!alive()||version!==artRevision||state().busy||draft.mode!=='voice'){photo.bitmap.close?.();return;}
        voiceArt={...photo,number:1};sync();
      }catch{if(alive())status(label('photoLoadFailed'));}
    };
  }
  const recording=$('[data-recording]');
  audio?.forEach((item,i)=>recording.add(new Option(label('voice')+' '+(i+1),item.id)));
  // A reset can leave the same note and mode visible while switching from
  // recording B to A. Only the latest request for the selected asset may win.
  function cancelRecording(){
    pendingAudio?.abort();
    pendingAudio=null;
    loading=false;
    action('loadVoice').disabled=false;
  }
  recording.onchange=()=>{cancelRecording();buffer=null;sync();};
  action('loadVoice').onclick=async()=>{
    if(loading || !alive() || !ownsRecording() || draft.mode!=='voice')return;
    const request=pendingAudio=new AbortController(), id=recording.value;
    const valid=()=>request===pendingAudio && id===recording.value && alive() && draft.mode==='voice' && ownsRecording();
    loading=true;recording.disabled=action('loadVoice').disabled=true;
    try{
      const value=await readRecording(audioURL(id),ownerID,request.signal);
      if(!valid())return;
      buffer=value;start=0;end=Math.min(30,buffer.duration);sync();
    }catch{if(valid())status(label('failed'));}
    finally{
      if(request===pendingAudio){
        pendingAudio=null;loading=false;
        recording.disabled=action('loadVoice').disabled=state().busy;
      }
    }
  };
  $('[data-start]').onchange=e=>{
    start=Math.max(0,Math.min(buffer.duration-.1,Number(e.target.value)||0));
    end=Math.min(buffer.duration,start+30,end>start?end:buffer.duration);sync();
  };
  $('[data-end]').onchange=e=>{end=Math.min(buffer.duration,start+30,Math.max(start+.1,Number(e.target.value)||0));sync();};
  action('listen').onclick=()=>{
    if(playing)return stop();
    if(!alive()||!buffer)return;
    const ctx=playing=new AudioContext(),source=ctx.createBufferSource();source.buffer=buffer;
    source.connect(ctx.destination);source.onended=()=>{if(playing===ctx)stop();};
    source.start(0,start,end-start);action('listen').textContent=label('stopAudio');
  };
  action('movie').onclick=()=>{stop();void save(async()=>{
    const movie=await voiceMovie($('canvas'),buffer,start,end,signal);
    return [movie,movie.type==='video/mp4'?'mp4':'webm'];
  });};
  action('pdf').onclick=()=>save(async current=>[await proofPDF(state().pages.length,paint,current),'pdf']);
  action('markdown').onclick=()=>save(async()=>[new Blob([state().text],{type:'text/markdown;charset=utf-8'}),'md']);
  async function copyQuote(words){
    if(!alive())return;
    try{await navigator.clipboard.writeText(words.split('\n').map(value=>'> '+value).join('\n'));status(label('copiedSelectedText'),true);}
    catch{status(label('copyManualSelected'),true);}
  }
  const textProof=$('.share-text-proof textarea');
  action('quote').onclick=()=>copyQuote(textProof.value.slice(textProof.selectionStart,textProof.selectionEnd)||textProof.value);
  action('shortCopy').onclick=()=>{
    const words=state().text;
    if(textProof.value===words){
      const characters=Array.from(words.trim());
      textProof.value=characters.slice(0,140).join('')+(characters.length>140?'…':'');
      action('shortCopy').textContent=label('textMode');
    }else{textProof.value=words;action('shortCopy').textContent=label('shortCopy');}
  };
  const reader=document.createElement('dialog');reader.className='edition-reader';
  reader.innerHTML=`<div class="edition-row"><select aria-label="${label('reader')}">${choices(['phone','thumbnail','crop','nine'])}</select>${button('done')}</div><div class="edition-sheets"></div>`;
  dialog.append(reader);
  const grid=reader.lastElementChild;
  function preview(){
    const {pages,index}=state();
    grid.className='edition-sheets '+reader.querySelector('select').value;
    grid.replaceChildren();
    const group=grid.classList.contains('nine'),first=group?Math.floor(index/9)*9:index;
    pages.slice(first,first+(group?9:1)).forEach((page,i)=>{
      const thumb=document.createElement('canvas'),scale=(group?180:680)/page.geometry.width;
      thumb.width=page.geometry.width*scale;thumb.height=page.geometry.height*scale;
      const full=paint(first+i);thumb.getContext('2d').drawImage(full,0,0,thumb.width,thumb.height);full.width=1;
      const image=document.createElement('img');image.src=thumb.toDataURL();image.alt=String(first+i+1);
      const item=document.createElement('button');item.onclick=()=>{reader.close();selectPage(first+i);};item.append(image);grid.append(item);
    });
  }
  action('reader').onclick=()=>{preview();reader.showModal();};
  reader.onclose=()=>grid.replaceChildren();
  reader.querySelector('select').onchange=preview;
  reader.querySelector('button').onclick=()=>reader.close();
  reader.oncancel=e=>e.stopPropagation();
  action('ownPages').onclick=()=>{remember();options.photoLayout='pages';sync();};
  function updateUI(disabled){
    const {busy,pages}=state();
    const unpaired=draft.mode==='compare'&&draft.items.length!==2;
    action('reader').disabled=disabled;
    action('undo').disabled=!history.length||busy;action('redo').disabled=!future.length||busy;
    action('restoreStyle').hidden=!preset; action('movie').disabled=disabled;
    $('[data-items]').textContent=draft.items.length>1?String(draft.items.length):'';
    $('.edition-warning').hidden=options.photoLayout==='pages'||!pages.some(p=>p.images.some(i=>i.width<610||i.bitmap?.width<i.width*.65));
    $('.share-details').hidden=draft.anonymous;
    $('[data-check-photos]').hidden=!visiblePhotos().length;
    const tags=$('.share-tag-picker');
    if(tags) tags.hidden=draft.anonymous||!ownsRecording()||draft.items.length>1;
    $('.share-photo-picker').style.display=draft.items.some(i=>i.images?.length)?'':'none';
    if(unpaired||draft.mode==='voice'&&!buffer) for(const b of dialog.querySelectorAll('.share-actions button,[data-all]')) b.disabled=true;
    if(draft.mode==='voice') $('[data-share]').textContent=label('still');
    if($('[data-edit-text]')) $('[data-edit-text]').hidden=draft.items.length!==1||draft.items[0].origin!==0;
    for(const node of dialog.querySelectorAll('.share-settings textarea,.share-settings button[data-do]'))node.inert=busy;
    recording.disabled=loading||busy;
  }
  function edit(text){
    remember();draft={...draft,edited:true,simple:draft===initial||draft.simple,items:[{...draft.items[0],text}]};parts();privacy();
    return project();
  }
  function focusPart(index){
    controls.open=true;parts();
    const area=controls.querySelectorAll('textarea')[index];
    area?.focus();area?.select();
  }
  controls.ontoggle=parts;
  parts();privacy();
  return {start:()=>{if(audioOnly)sync();},edit,project,renderOptions,updateUI,privacy,focusPart,remember,
    needsCompose:()=>draft.items.length!==1||draft.items[0].origin!==0,
    resetText:()=>redact(original[0].text,draft.replacements),
    get draft(){return draft;},
    get firstText(){return redact(draft.items[0]?.text||'',draft.replacements);}};
}
