import { agentMark, agentRibbon } from './agent-marks.mjs';
import { createFragmentStream } from './fragment-stream.js';
import { creativeSources, creativeReply, creativeCaptions, buildCreativePackage, galleryMarkup, landscape, photoScenes, escapeHTML as esc } from './creative-package.mjs';
import { sampleFilm, sampleHeading, clamp } from './film-motion.mjs';

const labels = ['Import', 'A new thought', 'Connections', 'Selected context', 'Tormie', 'Claude', 'Codex'];
const smooth = (a, b, value) => {const x=clamp((value-a)/(b-a));return x*x*(3-2*x);};
function sourceCard(source, extra='') {
  return `<div class="film-paper ${extra}"><div class="film-paper-meta"><span>${esc(source.date)}</span><span>Original · v${source.version}</span></div><p>${esc(source.text)}</p><span class="film-paper-fold" aria-hidden="true"></span></div>`;
}
function objectMarkup() {
  return {
    import: `<div class="import-folder"><div class="import-folder-back"></div><div class="envelope-flap"></div><div class="import-folder-front"><svg viewBox="0 0 28 28" aria-hidden="true"><path d="M14 3v14m-5-5 5 5 5-5M5 18v6h18v-6" fill="none" stroke="currentColor" stroke-width="1.5"/></svg><strong>Your notes</strong><span>2 originals, brought along.</span></div><div class="import-file">what-caught-my-eye.md</div><div class="import-file">keep-it-small.md</div></div>`,
    original: sourceCard(creativeSources[0], 'new-thought'),
    prior0: sourceCard(creativeSources[1]),
    prior1: sourceCard(creativeSources[2]),
    packet: `<div class="film-packet"><div class="film-paper-meta"><span>Selected context</span><span>3 originals · v1</span></div><h3>Slow mornings</h3><dl><div><dt>The idea</dt><dd>A small photo essay for the weekend.</dd></div><div><dt>The thread</dt><dd>Doorway light. A café opening. The river.</dd></div><div><dt>Your limits</dt><dd>Three photos. Your phone. One morning.</dd></div></dl><div class="packet-originals"><span>The idea</span><span>The walk</span><span>Keep it small</span></div></div>`,
    reply: `<div class="film-reply"><div class="film-agent"><img src="/assets/companion-small.webp" width="38" height="38" alt=""><div><strong>Tormie</strong><span>From your own words</span></div></div><p data-film-reply>${esc(creativeReply)}</p><div class="film-source-tags"><span>The idea</span><span>The walk</span><span>Keep it small</span></div></div>`,
    captions: `<div class="film-captions"><div class="film-agent">${agentMark('claude',34)}<strong>Claude</strong><span>Captions</span></div>${creativeCaptions.map((caption,i)=>`<div class="film-caption"><span>0${i+1}</span><p data-caption="${i}">${esc(caption.text)}</p></div>`).join('')}</div>`,
    gallery: `<div class="film-gallery"><div class="film-gallery-bar">${agentMark('claude',25)}<span class="agent-join">+</span>${agentMark('codex',25)}<strong>Claude + Codex</strong><span>A small gallery</span></div><div class="film-gallery-inputs">Original context <span>+</span> Outline <span>+</span> Captions</div><div class="gallery-browser"><div class="gallery-browser-bar"><span aria-hidden="true">● ● ●</span><span>slow-mornings.html</span><span aria-hidden="true">↗</span></div>${galleryMarkup()}</div></div>`,
    ...Object.fromEntries(creativeCaptions.map((caption,i)=>[`print${i}`,`<figure class="film-print">${landscape(caption.scene)}<figcaption>${esc(caption.title)}<span class="print-place">Kyoto · 京都</span></figcaption></figure>`])),
  };
}

/** A single camera-like stage; every foreground object keeps its DOM identity. */
export function mountScrollStory(root, { paused = false } = {}) {
  if (!root) return {setPaused(){},suspend(){},resume(){},dispose(){}};
  const stage=root.querySelector('.film-stage'), objectsHost=root.querySelector('.film-objects');
  const steps=[...root.querySelectorAll('[data-film-step]')], headingHost=root.querySelector('.film-headings');
  const headings=steps.map((step,i)=>{const el=document.createElement('div');el.className=`film-heading film-heading-${i}`;el.innerHTML=`<div class="film-heading-title">${step.querySelector('h1,h2').innerHTML}</div><p>${esc(step.querySelector('p').textContent)}</p>`;if(i===5)el.insertAdjacentHTML('beforeend',agentRibbon());headingHost.append(el);return el;});
  stage.removeAttribute('aria-hidden');
  [...stage.children].forEach(child=>child.setAttribute('aria-hidden','true'));
  const objects=Object.fromEntries(Object.entries(objectMarkup()).map(([key,html])=>{const el=document.createElement('div');el.className=`film-object film-object-${key}`;el.dataset.filmObject=key;el.innerHTML=html;objectsHost.append(el);return [key,el];}));
  const alternate=[creativeSources.slice(1).map(item=>item.text).join('\n\n'),creativeSources[0].text,'The current original connects to the two earlier original versions.','Three originals form selected context. Your original words are preserved.',creativeReply,creativeCaptions.map(item=>item.text).join('\n\n'),'A standalone gallery made from the same outline and captions.'];
  steps.forEach((step,i)=>{const text=document.createElement('p');text.className='film-alt';text.textContent=alternate[i];step.append(text);});
  const artifact=root.querySelector('.film-artifact'), download=root.querySelector('.gallery-download');
  let galleryURL=null, galleryPromise=null;
  download.href='#';
  function prepareGallery(){
    if(!galleryPromise)galleryPromise=Promise.all(Object.entries(photoScenes).map(async ([key,photo])=>{
      const response=await fetch(photo.src,{cache:'force-cache'});if(!response.ok)throw new Error('Gallery photo unavailable');
      const bytes=new Uint8Array(await response.arrayBuffer());let binary='';for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));return [key,'data:image/webp;base64,'+btoa(binary)];
    })).then(entries=>{if(disposed)return null;const html=buildCreativePackage(undefined,undefined,Object.fromEntries(entries)).html;galleryURL=URL.createObjectURL(new Blob([html],{type:'text/html'}));download.href=galleryURL;return galleryURL;}).catch(()=>{galleryPromise=null;return null;});
    return galleryPromise;
  }
  download.addEventListener('click',async event=>{if(galleryURL)return;event.preventDefault();const url=await prepareGallery();if(url)download.click();});
  const input=objects.original.querySelector('p'), reply=objects.reply.querySelector('[data-film-reply]');
  const streams=[createFragmentStream(reply,creativeReply),...creativeCaptions.map((caption,i)=>createFragmentStream(objects.captions.querySelector(`[data-caption="${i}"]`),caption.text))];
  const threads=[...root.querySelectorAll('[data-thread]')];
  let quiet=Boolean(paused), animated=false, disposed=false, suspended=false, visible=true;
  let current=0,target=0,raf=0,last=0,start=0,travel=1,width=innerWidth,height=innerHeight,world=null,worldLoading=false,epoch=0;
  const listeners=[];
  const on=(node,name,callback)=>{node.addEventListener(name,callback,{passive:true});listeners.push(()=>node.removeEventListener(name,callback));};
  function measure(){width=innerWidth;height=innerHeight;start=scrollY+root.getBoundingClientRect().top;travel=Math.max(1,root.offsetHeight-height);stage.querySelector('svg.film-threads').setAttribute('viewBox',`0 0 ${width} ${height}`);}
  function pose(el,p){el.style.transform=`translate3d(${p.x}px,${p.y}px,${p.z}px) translate(-50%,-50%) rotateX(${p.rx}deg) rotateY(${p.ry}deg) rotateZ(${p.rz}deg) scale(${p.scale})`;el.style.opacity=String(p.opacity);}
  function words(el,text,progress){const all=text.split(' ');const value=all.slice(0,Math.max(1,Math.ceil(clamp(progress)*all.length))).join(' ');if(el.textContent!==value)el.textContent=value;}
  function paint(){
    if(!animated)return;
    const poses=sampleFilm(current,{width,height});
    for(const [key,p] of Object.entries(poses))pose(objects[key],p);
    headings.forEach((el,i)=>{
      const heading=sampleHeading(current,i);el.style.opacity=String(heading.opacity);el.style.transform=`translate3d(0,${heading.y}px,0)`;
    });
    words(input,creativeSources[0].text,(current-.55)/.65);
    const updateStream=(stream,from,to)=>{if(!visible||document.hidden||suspended){stream.pause();return;}if(current<from-.25)stream.reset();else if(current>to)stream.complete();else if(current>=from&&!quiet)stream.start();else stream.pause();};
    updateStream(streams[0],3.55,4.95);streams.slice(1).forEach((stream,i)=>updateStream(stream,4.78+i*.14,6.2));
    root.style.setProperty('--envelope-open',String(smooth(0,.85,current)));
    const edgeOpacity=smooth(1.6,2.15,current)*(1-smooth(2.85,3.45,current));
    threads.slice(0,2).forEach((path,i)=>{const a=poses.original,b=poses[`prior${i}`],x=width/2,y=height/2;path.setAttribute('d',`M${x+a.x+90} ${y+a.y} C${x+a.x+230} ${y+a.y},${x+b.x-200} ${y+b.y},${x+b.x-80} ${y+b.y}`);path.style.opacity=String(edgeOpacity);path.style.strokeDashoffset=String(1000*(1-smooth(1.55+i*.15,2.6,current)));});
    const a=poses.packet,b=poses.captions;threads[2].setAttribute('d',`M${width/2+a.x} ${height/2+a.y} C${width/2+a.x+180} ${height/2+a.y-100},${width/2+b.x-180} ${height/2+b.y+100},${width/2+b.x} ${height/2+b.y}`);threads[2].style.opacity=String(smooth(4.5,4.95,current)*(1-smooth(5.75,6.15,current)));threads[2].style.strokeDashoffset=String(1000*(1-smooth(4.6,5.6,current)));
    root.style.setProperty('--film-progress',String(current/7));
    const done=smooth(6.45,6.85,current);artifact.style.opacity=String(done);artifact.style.pointerEvents=done>.8?'auto':'none';
    root.dataset.filmTime=current.toFixed(4);root.dataset.filmBeat=String(Math.min(6,Math.round(current)));
    root.querySelector('.film-current-label').textContent=labels[Math.min(6,Math.round(current))];
    world?.setProgress(current);
  }
  function tick(now){
    raf=0;if(disposed||suspended||!animated||!visible||document.hidden)return;
    const delta=last?Math.min(50,now-last):16;last=now;
    current+=(target-current)*(1-Math.exp(-delta/85));if(Math.abs(current-target)<.00015)current=target;
    paint();if(Math.abs(current-target)>.0001)raf=requestAnimationFrame(tick);
  }
  function request(){if(!raf&&animated&&!suspended&&!disposed&&visible&&!document.hidden)raf=requestAnimationFrame(tick);}
  function readScroll(){if(animated){target=clamp((scrollY-start)/travel)*7;request();}}
  async function loadWorld(){
    if(quiet||!animated||suspended||world||worldLoading||disposed)return;
    const generation=epoch;worldLoading=true;
    try{const {mountPaperWorld}=await import('./film-world.js');if(generation!==epoch||quiet||suspended||disposed)return;world=mountPaperWorld(root.querySelector('.film-world'));world.setProgress(current);world.setVisible(visible);}catch{root.dataset.webglFallback='true';}finally{if(generation===epoch)worldLoading=false;}
  }
  function layout(preserve=false){
    const was=animated;
    let keep=current;
    if(preserve&&!was){
      const center=innerHeight*.5;
      const index=steps.reduce((best,step,i)=>{const rect=step.getBoundingClientRect(),prior=steps[best].getBoundingClientRect();return Math.abs(rect.top+Math.min(rect.height,innerHeight)/2-center)<Math.abs(prior.top+Math.min(prior.height,innerHeight)/2-center)?i:best;},0);
      keep=[0,1.2,2.4,3.3,4.4,5.4,6.9][index];
    }
    animated=!quiet&&innerHeight>=600;
    root.classList.toggle('film-active',animated);root.classList.toggle('film-static',!animated);stage.hidden=!animated;
    if(animated){Object.values(objects).forEach(el=>objectsHost.append(el));stage.append(artifact);}
    else {
      for(const [key,index] of Object.entries({import:0,prior0:0,prior1:0,original:1,packet:3,reply:4,captions:5,gallery:6}))steps[index].append(objects[key]);
      steps[6].append(artifact);input.textContent=creativeSources[0].text;reply.textContent=creativeReply;objects.captions.querySelectorAll('[data-caption]').forEach((el,i)=>el.textContent=creativeCaptions[i].text);
      streams.forEach(stream=>stream.complete());
      artifact.style.opacity='1';artifact.style.pointerEvents='auto';cancelAnimationFrame(raf);raf=0;
    }
    measure();
    if(!animated){world?.dispose();world=null;epoch++;worldLoading=false;if(preserve&&was)steps[Math.min(6,Math.round(keep))].scrollIntoView({block:'center',behavior:'instant'});}
    else {if(preserve&&!was)scrollTo({top:start+keep/7*travel,behavior:'instant'});target=clamp((scrollY-start)/travel)*7;current=target;paint();loadWorld();}
  }
  const observer=new IntersectionObserver(([entry])=>{visible=entry.isIntersecting&&entry.intersectionRect.height>0;world?.setVisible(visible);if(visible){readScroll();request();}else{cancelAnimationFrame(raf);raf=0;streams.forEach(stream=>stream.pause());}},{threshold:[0,.0001]});observer.observe(root);
  on(window,'scroll',readScroll);
  on(document,'visibilitychange',()=>{if(document.hidden){cancelAnimationFrame(raf);raf=0;streams.forEach(stream=>stream.pause());}else{last=0;readScroll();}});
  // Keyboard access to the artifact moves the film to its complete, visible outcome.
  on(download,'focus',()=>{if(animated&&current<6.7){target=current=7;scrollTo({top:start+travel,behavior:'instant'});paint();}});
  layout();
  prepareGallery();
  return {
    getReadingPosition(resizing=false){const r=root.getBoundingClientRect();if(resizing?!visible:r.top>=innerHeight*.6||r.bottom<=innerHeight*.3)return null;if(animated)return current;const index=steps.reduce((best,step,i)=>Math.abs(step.getBoundingClientRect().top-innerHeight*.3)<Math.abs(steps[best].getBoundingClientRect().top-innerHeight*.3)?i:best,0);return [0,1.2,2.4,3.3,4.4,5.4,6.9][index];},
    restoreReadingPosition(time){if(time==null)return;measure();if(animated){current=target=time;scrollTo({top:start+time/7*travel,behavior:'instant'});paint();}else steps[Math.min(6,Math.round(time))].scrollIntoView({block:'center',behavior:'instant'});},
    setPaused(value){quiet=Boolean(value);layout();},
    resize(){const shouldAnimate=!quiet&&innerHeight>=600;if(shouldAnimate!==animated)layout();else{measure();readScroll();paint();}},
    selectCase(key){const time=({walk:1.2,read:2.4,make:7})[key]??0;if(animated)scrollTo({top:start+time/7*travel,behavior:quiet?'instant':'smooth'});else steps[Math.min(6,Math.floor(time))].scrollIntoView({block:'start'});},
    suspend(){suspended=true;streams.forEach(stream=>stream.pause());epoch++;worldLoading=false;cancelAnimationFrame(raf);raf=0;world?.dispose();world=null;},
    resume(){suspended=false;last=0;measure();readScroll();loadWorld();},
    dispose(){disposed=true;suspended=true;epoch++;cancelAnimationFrame(raf);observer.disconnect();listeners.forEach(remove=>remove());streams.forEach(stream=>stream.dispose());world?.dispose();if(galleryURL)URL.revokeObjectURL(galleryURL);},
  };
}
