import './device-relay.css';
import { clamp } from './film-motion.mjs';
import { sampleRelay, relayHeading, relayDuration } from './relay-motion.mjs';
import { createFragmentStream } from './fragment-stream.js';

const transcript='A slow morning in Kyoto. The cafe is just opening, and there is soft light by the river. Three photographs, my phone, one unhurried morning.';
const screenshot=(name,alt,extra='')=>`<img src="/assets/platforms/${name}.webp" alt="${alt}" decoding="async" ${extra}>`;
const markup={
  watch:`<div class="relay-watch"><div class="relay-strap"></div><div class="relay-watch-case"><div class="relay-watch-crown"></div>${screenshot('watch','Tormie recording view on watchOS: eight seconds, with live words.')}</div></div>`,
  phone:`<div class="relay-phone">${screenshot('iphone','Tormie on iPhone, inspecting the original Kyoto morning recording and its source version.')}</div>`,
  transcript:`<div class="relay-processing"><div class="relay-processing-path"><span>Original audio</span><i>↗</i><span>Text</span></div><div class="relay-wave" aria-hidden="true">${Array.from({length:32},(_,i)=>`<i style="--bar:${9+((i*17)%27)}px;--delay:${i*-.08}s"></i>`).join('')}</div><p data-relay-stream></p><div class="relay-processing-source"><span>↳ Original recording</span><span>0:08</span></div></div>`,
  web:`<div class="relay-web"><div class="relay-browser-bar"><span>● ● ●</span><span>Tormie</span><span>↗</span></div><picture><source media="(max-width:799px)" srcset="/assets/platforms/web-mobile.webp">${screenshot('web','The actual Tormie Web workspace showing the same recording and multilingual records.')}</picture></div>`,
  mac:`<div class="relay-mac">${screenshot('mac','The native Tormie Mac window showing the same Kyoto morning recording.')}<div class="relay-mac-foot"></div></div>`,
  photo:`<figure class="relay-location-photo"><img src="/assets/photo-essay/river.webp" alt="Morning light along the river in Kyoto." decoding="async"><figcaption>Kyoto <span>京都</span></figcaption></figure>`,
  ...Object.fromEntries(['ja','de','ru','zh'].map((lang,i)=>['card'+i,`<div class="relay-record-crop" lang="${lang}">${screenshot('card-'+lang,`A saved ${({ja:'Japanese',de:'German',ru:'Russian',zh:'Chinese'})[lang]} record in Tormie.`)}</div>`])),
};

export function mountDeviceRelay(root,{paused=false}={}){
  const stage=root.querySelector('.relay-stage'),host=root.querySelector('.relay-objects'),steps=[...root.querySelectorAll('[data-relay-step]')];
  const headings=steps.map(step=>{const el=document.createElement('div');el.className='relay-heading';el.innerHTML=`<div class="relay-heading-title">${step.querySelector('h2').innerHTML}</div><p>${step.querySelector('p').textContent}</p>`;root.querySelector('.relay-headings').append(el);return el;});
  const objects=Object.fromEntries(Object.entries(markup).map(([key,html])=>{const el=document.createElement('div');el.className=`relay-object relay-object-${key}`;el.dataset.relayObject=key;el.innerHTML=html;host.append(el);return [key,el];}));
  const stream=createFragmentStream(objects.transcript.querySelector('[data-relay-stream]'),transcript);
  let quiet=Boolean(paused),animated=false,suspended=false,disposed=false,visible=false,current=0,target=0,raf=0,last=0,start=0,travel=1;
  const listeners=[];
  const on=(node,name,callback)=>{node.addEventListener(name,callback,{passive:true});listeners.push(()=>node.removeEventListener(name,callback));};
  function measure(){start=scrollY+root.getBoundingClientRect().top;travel=Math.max(1,root.offsetHeight-(stage.clientHeight||innerHeight));}
  function paint(){
    if(!animated)return;
    for(const [key,p] of Object.entries(sampleRelay(current,{width:innerWidth,height:innerHeight}))){const el=objects[key];el.style.transform=`translate3d(${p.x}px,${p.y}px,${p.z}px) translate(-50%,-50%) rotateX(${p.rx}deg) rotateY(${p.ry}deg) rotateZ(${p.rz}deg) scale(${p.scale})`;el.style.opacity=String(p.opacity);}
    headings.forEach((el,i)=>{const h=relayHeading(current,i);el.style.opacity=String(h.opacity);el.style.transform=`translateY(${h.y}px)`;});
    if(current<1.4)stream.reset();else if(current>2.8)stream.complete();else if(current>=1.75&&visible&&!document.hidden&&!suspended)stream.start();
    root.querySelectorAll('[data-relay-platform]').forEach(el=>el.classList.toggle('is-current',Math.min(4,Math.round(current))===Number(el.dataset.relayPlatform)||(Number(el.dataset.relayPlatform)===1&&current>=1.5&&current<2.7)));
    root.dataset.relayTime=current.toFixed(4);root.style.setProperty('--relay-progress',String(current/relayDuration));
  }
  function tick(now){raf=0;if(disposed||suspended||!animated||!visible||document.hidden)return;const dt=last?Math.min(50,now-last):16;last=now;current+=(target-current)*(1-Math.exp(-dt/38));if(Math.abs(current-target)<.00015)current=target;paint();if(Math.abs(current-target)>.0001)raf=requestAnimationFrame(tick);}
  function request(){if(!raf&&animated&&visible&&!suspended&&!disposed&&!document.hidden)raf=requestAnimationFrame(tick);}
  function readScroll(){if(animated){target=clamp((scrollY-start)/travel)*relayDuration;request();}}
  function nearestStep(){return steps.reduce((best,step,i)=>Math.abs(step.getBoundingClientRect().top-innerHeight*.3)<Math.abs(steps[best].getBoundingClientRect().top-innerHeight*.3)?i:best,0);}
  function layout(){
    animated=!quiet&&innerHeight>=600;root.classList.toggle('relay-active',animated);root.classList.toggle('relay-static',!animated);stage.hidden=!animated;
    if(animated){Object.values(objects).forEach(el=>host.append(el));}
    else{for(const [key,index] of Object.entries({watch:0,phone:1,transcript:2,web:3,mac:4,card0:5,card1:5,card2:5,card3:5}))steps[index].append(objects[key]);stream.complete();cancelAnimationFrame(raf);raf=0;}
    measure();if(animated){current=target=clamp((scrollY-start)/travel)*relayDuration;paint();}
  }
  function restoreReadingPosition(time){if(time==null)return;measure();if(animated){current=target=time;scrollTo({top:start+time/relayDuration*travel,behavior:'instant'});paint();}else steps[Math.min(5,Math.round(time))].scrollIntoView({block:'center',behavior:'instant'});}
  const observer=new IntersectionObserver(([entry])=>{visible=entry.isIntersecting&&entry.intersectionRect.height>0;if(visible){readScroll();}else{cancelAnimationFrame(raf);raf=0;stream.pause();}},{threshold:[0,.0001]});observer.observe(root);
  on(window,'scroll',readScroll);
  on(document,'visibilitychange',()=>{if(document.hidden){cancelAnimationFrame(raf);raf=0;stream.pause();}else{last=0;readScroll();}});
  layout();
  const api={
    getReadingPosition(resizing=false){const r=root.getBoundingClientRect();return (resizing?visible:r.top<innerHeight*.6&&r.bottom>innerHeight*.3)?(animated?current:[0,1.2,2.2,3.3,4.4,6.6][nearestStep()]):null;},
    restoreReadingPosition,
    setPaused(value){quiet=Boolean(value);layout();},
    resize(){layout();},
    suspend(){suspended=true;stream.pause();cancelAnimationFrame(raf);raf=0;},
    resume(){suspended=false;last=0;measure();readScroll();},
    dispose(){disposed=true;suspended=true;cancelAnimationFrame(raf);observer.disconnect();listeners.forEach(remove=>remove());stream.dispose();},
  };return api;
}
