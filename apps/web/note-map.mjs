import { icon } from './desktop-icons.mjs';
import { activeTranslator, documentLanguage } from './interface-language.mjs';
import { desktopCard } from './desktop-view.mjs';

const idOf = n => n.id+'@'+n.version;
const esc = value => String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const clamp = (value,low,high) => Math.max(low,Math.min(value,high));
const svgNS='http://www.w3.org/2000/svg';


// One graph per reading session. The camera is the only transform shared by every card and edge.
export function openNoteMap({note,api,current,opener,onOriginal,onClose,caption=''}) {
  const t=activeTranslator(), lang=documentLanguage();
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  const date=new Intl.DateTimeFormat(lang,{year:'numeric',month:'short',day:'numeric'});
  const time=new Intl.DateTimeFormat(lang,{hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
  const stamped = (node,full=false) => {
    const value=new Date(node.date);
    return Number.isFinite(value.valueOf()) ? date.format(value)+(full?'  ·  '+time.format(value):'') : t('desktop.savedNote');
  };
  const title = node => (node.excerpt||node.text||'').replace(/\s+/g,' ').trim() || t('desktop.savedNote');
  const dialog=document.createElement('dialog');
  dialog.className='note-map';
  dialog.setAttribute('aria-label',t('map.explore'));
  const tool=(action,symbol,label,word='')=>`<button type="button" data-nm="${action}" aria-label="${esc(label)}" title="${esc(label)}">${icon(symbol,18)}${esc(word)}</button>`;
  dialog.innerHTML=`<div class="nm-shell">
    <header class="nm-top">
      <div class="nm-name">${icon('network',21)}<strong>${t('card.related')}</strong></div>
      <div class="nm-direction">${tool('back','left',t('library.back'))}${tool('forward','right',t('map.next'))}${tool('trail','history',t('map.path'))}</div>
      <div class="nm-path" role="navigation" aria-label="${t('map.path')}"></div>
      ${api.change?tool('link','plus',t('map.add'),t('map.add')):''}
      ${tool('close','close',t('notes.close'))}
    </header>
    <div class="nm-space" tabindex="0" role="region" aria-label="${esc(t('map.explore'))}">
      <div class="nm-world">
        <svg width="1" height="1" class="nm-lines" aria-hidden="true"></svg>
        <div class="nm-nodes"></div>
      </div>
    </div>
    <button type="button" data-nm="overview" class="nm-overview" aria-label="${esc(t('agent.overview'))}" title="${esc(t('agent.overview'))}">
      <svg viewBox="0 0 166 100" aria-hidden="true"><g></g><rect class="nm-viewport" rx="5"/></svg>
    </button>
    <div class="nm-message"  role="status"></div>
    <footer class="nm-foot">
      <div class="nm-legend">${['all','links','similar'].map(name=>`<button type="button" data-filter="${name}">${t('map.'+name)}</button>`).join('')}</div>
      <div class="nm-pages"></div>
      <div class="nm-camera">${tool('smaller','minus',t('map.smaller'))}<button type="button" data-nm="fit" title="${t('map.now')}" aria-label="${t('map.now')}">100%</button>${tool('larger','plus',t('map.larger'))}${tool('reset','frame',t('map.fit'))}</div>
    </footer>
    ${caption?`<small class="nm-caption">${esc(caption)}</small>`:''}
  </div>`;
  const $=selector=>dialog.querySelector(selector);
  const nodes=$('.nm-nodes'), world=$('.nm-world'), space=$('.nm-space'), lines=$('.nm-lines');
  const message=$('.nm-message'), path=$('.nm-path'), pages=$('.nm-pages');
  const papers=new Map(), edges=new Map(), history=[{node:note,filter:'all'}];
  const frame=()=>history[index];
  const action=name=>$('[data-nm="'+name+'"]');
  const mini=action('overview'), miniGraph=mini.querySelector('g'), viewport=mini.querySelector('.nm-viewport');
  const percentage=action('fit'),smaller=action('smaller'),larger=action('larger');
  const signal=new AbortController();
  let index=0,results=[],disposed=false,loading=false,failed=false,limited=false;
  let focus=note,load,picker,notice,flight,resize,miniView,travel,view={x:0,y:0,z:1};
  let width=0,height=0,visible=[],links=[],walking=new Set();
  const active=()=>!disposed&&current();
  const small=()=>width<760;
  const here=()=>papers.get(idOf(focus));
  const normalZoom=()=>small()?Math.min(.92,width/548):clamp(Math.min(width/1390,height/926),.68,1.12);
  const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
  const lerp=(a,b,u)=>a+(b-a)*u;
  const pair=(a,b)=>a.key<b.key?a.key+'|'+b.key:b.key+'|'+a.key;
  const reason=n=>n.kind==='similar'?n.terms?.slice(0,2).join(' · ')||t('map.match'):t('map.'+n.kind);
  function announce(text='',retry=false) {
    clearTimeout(notice);
    message.textContent=text;
    if(retry)message.insertAdjacentHTML('beforeend',tool('retry','refresh',t('auth.retry'),t('auth.retry')));
  }
  function close() {
    if(disposed)return;
    disposed=true;stop();load?.abort();signal.abort();picker?.close();
    observer.disconnect();clearInterval(guard);clearTimeout(notice);cancelAnimationFrame(resize);
    dialog.close();dialog.remove();
    if(current()&&opener?.isConnected)opener.focus({preventScroll:true});
    onClose?.();
  }
  function toolbar() {
    action('back').disabled=index===0;action('forward').disabled=index===history.length-1;
    action('trail').hidden=history.length<2;
    if(api.change)action('link').disabled=loading||limited||failed;
    path.replaceChildren();
    history.slice(0,index+1).forEach(({node},i)=>{
      const step=document.createElement('button');
      step.type='button';step.textContent=title(node).slice(0,70);
      step.title=stamped(node)+' · '+title(node).slice(0,150);
      if(i===index)step.setAttribute('aria-current','step');
      if(!i&&index)step.setAttribute('aria-label',t('map.start')+' · '+step.title);
      step.onclick=()=>go(i);
      if(i)path.insertAdjacentHTML('beforeend',icon('right',13));
      path.append(step);
    });
    path.hidden=index===0;path.scrollLeft=path.scrollWidth;
    for(const button of dialog.querySelectorAll('[data-filter]'))button.setAttribute('aria-pressed',button.dataset.filter===frame().filter);
  }

  // Coordinates are in paper space. Only new arrivals look for an empty slot.
  // A dragged card, an incoming link and a second route to the same revision
  // all reuse its original element and position.
  function position(parent,i) {
    if(!parent)return {x:0,y:0};
    const vacant=p=>![...papers.values()].some(q=>Math.abs(q.x-p.x)<365&&Math.abs(q.y-p.y)<305);
    // Choose a starting orientation once. Rotating or resizing later only
    // changes the camera, never the landmarks already laid out.
    const portrait=small()&&width<height;
    const initial=portrait
      ? [[24,-351],[-55,342],[-392,-181],[390,169],[-420,179],[405,-191]]
      : [[-461,-276],[455,-284],[-495,35],[484,29],[-426,349],[430,340]];
    if(!portrait&&parent.key===idOf(note)&&results.length<4&&i<3){
      const x=i===1?465:-465,y=i===2?318:0;
      const p={x:parent.x+x,y:parent.y+y};
      if(vacant(p))return p;
    }
    if(parent.key===idOf(note)&&initial[i]){
      const [x,y]=initial[i],p={x:parent.x+x,y:parent.y+y};
      if(vacant(p))return p;
    }
    const base=parent.bearing??(i%2?0:Math.PI);
    for(let level=1;;level++){
      const choices=[];
      for(let col=-level;col<=level;col++)for(let row=-level;row<=level;row++){
        if(Math.max(Math.abs(col),Math.abs(row))!==level)continue;
        const p={x:parent.x+col*469+row*17,y:parent.y+row*333+col*14};
        const bearing=Math.atan2(row*.72,col);
        const alignment=Math.cos(bearing-base);
        choices.push({...p,score:distance(p,parent)-alignment*175});
      }
      const found=choices.sort((a,b)=>a.score-b.score).find(vacant);
      if(found)return found;
    }
  }
  function place(p) {
    p.el.style.left=p.x+'px';p.el.style.top=p.y+'px';
    p.el.dataset.x=String(p.x);p.el.dataset.y=String(p.y);
  }
  function content(p) {
    const n=p.node;
    const layer=n.coordinate==='derived_transcript'?t('map.transcript')+' · ':'';
    const heading=`<time>${esc(stamped(n))}</time><span class="nm-ver">${layer}${n.version>1||layer?'v'+n.version:''}</span>`;
    const photo=n.photo?`<img src="${esc(n.photo)}" alt="" draggable="false" decoding="async">`:'';
    const writing=photo+`<div class="nm-copy">${esc((n.excerpt||n.text||t('desktop.savedNote')).slice(0,1200))}</div>`;
    const details='<div class="nm-reason"></div>';
    const markup=desktopCard({timestamp:n.date,label:stamped(n),heading,writing,details});
    if(p.markup===markup)return;
    p.markup=markup;p.description=null;
    p.el.innerHTML=markup+'<span class="nm-step"></span>';
    p.el.classList.toggle('nm-photo',!!n.photo);
    p.h=n.photo?292:188;
    const img=p.el.querySelector('img');
    if(img)img.onerror=()=>{if(!active()||!img.isConnected)return;img.remove();p.h=188;p.el.classList.remove('nm-photo');draw();};
  }
  function ensure(n,parent,i) {
    const key=idOf(n);
    if(papers.has(key))return papers.get(key);
    const el=document.createElement('button');
    el.type='button';el.className='nm-paper';el.dataset.key=key;
    const p={key,el,node:n,...position(parent,i),w:320,connections:new Set(),expanded:false};
    if(parent)p.bearing=Math.atan2(p.y-parent.y,p.x-parent.x);
    papers.set(key,p);place(p);content(p);nodes.append(el);
    el.onclick=()=>{
      if(!active())return;
      if(p!==here())return visit(p);
      if(!loading&&!failed)read();
    };
    el.onpointerenter=()=>light(p,true);
    el.onpointerleave=()=>light(p,false);
    el.onfocus=()=>{
      if(!el.matches(':focus-visible'))return;
      light(p,true);
      if(Math.abs(p.x-view.x)*view.z>width/2-40||Math.abs(p.y-view.y)*view.z>height/2-40)
        move({x:p.x,y:p.y,z:view.z});
    };
    el.onblur=()=>light(p,false);
    if(parent&&!reduced.matches)el.animate([{opacity:0},{opacity:1}],{duration:320,easing:'ease-out'});
    return p;
  }
  const other=(e,p)=>e.a===p?e.b:e.a;
  function relation(e,from) {
    const n=e.refs.get(from.key);
    const reverse=e.refs.get(other(e,from).key);
    if(n&&(n.kind!=='similar'||!reverse||reverse.kind==='similar'))return n;
    const kind=({parent:'child',child:'parent',incoming:'outgoing',outgoing:'incoming'})[reverse.kind]||reverse.kind;
    return {...reverse,kind,anchorVersion:undefined};
  }
  function light(p,on) {
    p.el.classList.toggle('nm-lit',on);
    for(const edge of p.connections)edge.group.classList.toggle('nm-lit',on);
  }
  function connect(a,b,n) {
    const key=pair(a,b);
    let e=edges.get(key);
    if(!e) {
      const group=document.createElementNS(svgNS,'g');
      group.innerHTML='<path/><circle r="4"/><circle r="4"/><path class="nm-hit"/>';
      group.dataset.line=key;
      const [wire,start,end,hit]=group.children;
      e={key,a,b,group,wire,start,end,hit,refs:new Map()};
      a.connections.add(e);b.connections.add(e);edges.set(key,e);
      lines.append(group);
      hit.onpointerenter=()=>{
        group.classList.add('nm-lit');
        for(const p of [a,b])p.el.classList.add('nm-lit');
      };
      hit.onpointerleave=()=>{
        group.classList.remove('nm-lit');
        for(const p of [a,b])p.el.classList.remove('nm-lit');
      };
      hit.onclick=event=>{
        const target=here()===a?b:here()===b?a:distance(point(event),a)<distance(point(event),b)?a:b;
        visit(target);
      };
      if(!reduced.matches)group.animate([{opacity:0},{opacity:1}],{duration:360});
    }
    e.refs.set(a.key,n);
  }
  function removeEdge(e) {
    e.group.remove();edges.delete(e.key);
    e.a.connections.delete(e);e.b.connections.delete(e);
  }
  function merge(p,items,preview=false) {
    const incoming=new Set(items.map(idOf));
    if(!preview) {
      for(const edge of p.connections) {
        if(incoming.has(other(edge,p).key))continue;
        // Similarity can be asymmetric. A removed manual link must disappear
        // from both sides, even when the opposite node was already visited.
        edge.refs.delete(p.key);
        const reverse=edge.refs.get(other(edge,p).key);
        if(!reverse||reverse.kind==='manual')removeEdge(edge);
      }
      p.expanded=true;
    }
    items.forEach((n,i)=>{
      if(n.id===p.node.id)return;
      const neighbor=ensure(n,p,i);
      const edge=edges.get(pair(p,neighbor));
      if(preview&&edge?.refs.has(p.key))return;
      connect(p,neighbor,n);
      if(!preview&&n.kind!=='manual'&&edge?.refs.get(neighbor.key)?.kind==='manual')edge.refs.delete(neighbor.key);
    });
  }
  function describe(p,steps) {
    const el=p.el,n=p.node,selected=here()===p;
    const direct=edges.get(pair(here(),p));
    const info=direct?relation(direct,here()):null;
    const label=selected?t('map.open'):info?reason(info)+(info.anchorVersion&&info.anchorVersion!==focus.version?' · v'+info.anchorVersion:''):t('map.explore');
    const mark=steps.get(p.key);
    const description=[mark,selected,info?.kind,label].join('|');
    if(p.description===description)return;
    p.description=description;
    el.classList.toggle('nm-focus',selected);
    el.classList.toggle('nm-visited',!!mark);
    el.classList.toggle('nm-neighbor',!!direct);
    el.setAttribute('aria-pressed',String(selected));
    el.setAttribute('aria-label',label+' · '+stamped(n)+' · '+title(n).slice(0,170));
    const step=el.querySelector('.nm-step');
    step.hidden=!mark;step.textContent=mark||'';
    const detail=el.querySelector('.nm-reason');
    detail.innerHTML=`${icon(selected?'open':!info?'network':info.kind==='similar'?'hash':'link',14)}<span>${esc(label)}</span>${selected?'':icon('right',14)}`;
  }

  // Model-space cubic curves remain attached through every pan and zoom.
  function curve(e) {
    const {a,b}=e,dx=b.x-a.x,dy=b.y-a.y;
    const geometry=[a.x,a.y,a.h,b.x,b.y,b.h].join('|');
    if(e.geometry===geometry)return;
    e.geometry=geometry;
    const vertical=Math.abs(dx)<Math.min(360,Math.abs(dy)*.86);
    const side=Math.sign(dx)||1,down=Math.sign(dy)||1;
    const start={x:a.x+(vertical?0:side*a.w/2),y:a.y+(vertical?down*a.h/2:0)};
    const end={x:b.x-(vertical?0:side*b.w/2),y:b.y-(vertical?down*b.h/2:0)};
    const c1={x:vertical?start.x:lerp(start.x,end.x,.51),y:vertical?lerp(start.y,end.y,.51):start.y};
    const c2={x:vertical?end.x:lerp(start.x,end.x,.49),y:vertical?lerp(start.y,end.y,.49):end.y};
    const d=`M${start.x} ${start.y} C${c1.x} ${c1.y} ${c2.x} ${c2.y} ${end.x} ${end.y}`;
    for(const el of [e.wire,e.hit])el.setAttribute('d',d);
    for(const [dot,pt] of [[e.start,start],[e.end,end]]) {
      dot.setAttribute('cx',pt.x);dot.setAttribute('cy',pt.y);
    }
    e.vertical=vertical;
  }
  function draw() {
    const filter=frame().filter;
    const passes=e=>filter==='all'||(filter==='similar')===[...e.refs.values()].every(n=>n.kind==='similar');
    const reachable=new Set([here()]);
    for(const p of reachable)for(const e of p.connections)if(passes(e))reachable.add(other(e,p));
    const steps=new Map();
    walking=new Set();
    for(let i=0;i<=index;i++){
      const p=papers.get(idOf(history[i].node));
      if(!p)continue;
      if(index)steps.set(p.key,i+1);
      if(i)walking.add(pair(p,papers.get(idOf(history[i-1].node))));
    }
    visible=[...reachable];links=[];
    for(const p of papers.values()) {
      if(!reachable.has(p)){
        if(p.el.isConnected)p.el.remove();
        continue;
      }
      if(!p.el.isConnected)nodes.append(p.el);
      describe(p,steps);
    }
    for(const e of edges.values()){
      const show=reachable.has(e.a)&&reachable.has(e.b)&&passes(e);
      e.group.style.display=show?'':'none';
      if(!show)continue;
      links.push(e);curve(e);
      const similar=[...e.refs.values()].every(n=>n.kind==='similar');
      const adjacent=here()===e.a||here()===e.b;
      const state='nm-wire'+(similar?' nm-dash':'')+(adjacent?' nm-near':'')+(walking.has(e.key)?' nm-walked':'');
      if(e.state!==state) {
        e.state=state;
        e.group.setAttribute('class',state+(e.group.classList.contains('nm-lit')?' nm-lit':''));
      }
    }
    // Never replace a card on a focus change. The extra layer contains only
    // the overview, which is independent of the canvas's pointer targets.
    miniature();paint();
  }
  function bounds() {
    const b={left:Infinity,right:-Infinity,top:Infinity,bottom:-Infinity};
    for(const p of visible) {
      b.left=Math.min(b.left,p.x-p.w/2);b.right=Math.max(b.right,p.x+p.w/2);
      b.top=Math.min(b.top,p.y-p.h/2);b.bottom=Math.max(b.bottom,p.y+p.h/2);
    }
    return {x:(b.left+b.right)/2,y:(b.top+b.bottom)/2,w:b.right-b.left,h:b.bottom-b.top};
  }
  function miniature() {
    const b=bounds();
    const k=Math.min(148/(b.w+200),82/(b.h+180));
    const px=x=>83+(x-b.x)*k,py=y=>50+(y-b.y)*k;
    miniView={...b,k};mini.hidden=visible.length<3;
    miniGraph.innerHTML=links.map(e=>`<line class="nm-mini-line${walking.has(e.key)?' nm-mini-walked':''}" x1="${px(e.a.x)}" x2="${px(e.b.x)}" y1="${py(e.a.y)}" y2="${py(e.b.y)}" stroke-width="1.1"/>`).join('')+
      visible.map(p=>`<rect class="nm-mini-node${p===here()?' nm-mini-here':p.el.classList.contains('nm-visited')?' nm-mini-visited':''}" x="${px(p.x)-6}" y="${py(p.y)-3.5}" width="12" height="7" rx="2"/>`).join('');
    links.forEach((e,i)=>e.mini=miniGraph.children[i]);
    visible.forEach((p,i)=>p.mini=miniGraph.children[links.length+i]);
  }
  function dragMiniature(p) {
    // Keep the overview scale steady until release, even at the outer edge.
    const x=83+(p.x-miniView.x)*miniView.k,y=50+(p.y-miniView.y)*miniView.k;
    p.mini.setAttribute('x',x-6);p.mini.setAttribute('y',y-3.5);
    for(const e of p.connections) {
      const side=e.a===p?'1':'2';
      e.mini?.setAttribute('x'+side,x);e.mini?.setAttribute('y'+side,y);
    }
  }

  function paint() {
    const {x,y,z}=view;
    const tx=width/2-x*z,ty=height/2-y*z;
    world.style.transform=`translate3d(${tx}px,${ty}px,0) scale(${z})`;
    // Let the paper grain travel with the graph, including during gestures.
    const pitch=18+8*z;
    const compact=z<.60;
    if(space.classList.contains('nm-far')!==compact)space.classList.toggle('nm-far',compact);
    lines.style.setProperty('--unit',String(1/z));
    space.style.backgroundSize=`${pitch}px ${pitch}px`;
    space.style.backgroundPosition=`${tx%pitch}px ${ty%pitch}px`;
    const pct=Math.round(z*100)+'%';
    if(percentage.textContent!==pct)percentage.textContent=pct;
    smaller.disabled=z<=.08;
    larger.disabled=z>=2.5;
    if(!miniView)return;
    const {k}=miniView,w=width/z*k,h=height/z*k;
    viewport.setAttribute('x',83+(x-miniView.x)*k-w/2);
    viewport.setAttribute('y',50+(y-miniView.y)*k-h/2);
    viewport.setAttribute('width',w);viewport.setAttribute('height',h);
  }
  function stop() {
    cancelAnimationFrame(flight);
    flight=undefined;
    travel?.remove();travel=null;
    space.classList.remove('nm-moving');
  }
  function move(target,edge) {
    stop();
    if(reduced.matches){view=target;paint();return;}
    flightZoom=target.z;
    const start={...view},dx=target.x-start.x,dy=target.y-start.y;
    const span=distance(start,target)*Math.min(start.z,target.z)/Math.max(320,Math.min(width,height));
    const duration=clamp(370+span*520+Math.abs(Math.log(target.z/start.z))*145,360,1170);
    const depth=edge?Math.min(.56,span*.25):Math.min(.42,span*.16);
    const now=performance.now();
    let len,reverse;
    if(edge) {
      travel=document.createElementNS(svgNS,'circle');
      travel.setAttribute('r','5');travel.setAttribute('class','nm-runner');
      edge.group.append(travel);
      len=edge.wire.getTotalLength();reverse=edge.a===here();
    }
    space.classList.add('nm-moving');
    function animate(stamp) {
      const u=clamp((stamp-now)/duration,0,1),v=u*u*(3-2*u);
      const z=Math.exp(lerp(Math.log(start.z),Math.log(target.z),v)-depth*Math.sin(Math.PI*v)**2);
      // Bend with the link. A long trip pulls back enough to include the
      // surroundings, then lands at the user's reading scale.
      const bend=edge?.vertical ? v*v*(3-2*v) : v;
      view={x:start.x+dx*(edge?bend:v),y:start.y+dy*(edge&&!edge.vertical?v*v*(3-2*v):v),z};
      if(travel){
        const pt=edge.wire.getPointAtLength((reverse?1-v:v)*len);
        travel.setAttribute('cx',pt.x);travel.setAttribute('cy',pt.y);
      }
      if(u>=1){view=target;stop();paint();return;}
      paint();flight=requestAnimationFrame(animate);
    }
    flight=requestAnimationFrame(animate);
  }
  function home() {
    const p=here();
    move({x:p.x,y:p.y,z:normalZoom()});
  }
  function fit() {
    const b=bounds(),padding=small()?26:54;
    move({x:b.x,y:b.y,z:Math.min(1.12,(width-2*padding)/b.w,(height-2*padding)/b.h)});
  }
  function point(e) {
    const rect=space.getBoundingClientRect();
    return {x:view.x+(e.clientX-rect.left-width/2)/view.z,y:view.y+(e.clientY-rect.top-height/2)/view.z};
  }
  function zoom(next,at=view,smooth=false) {
    const z=clamp(next,Math.min(view.z,.08),2.5);
    const target={x:at.x+(view.x-at.x)*view.z/z,y:at.y+(view.y-at.y)*view.z/z,z};
    if(smooth)move(target);
    else {stop();view=target;paint();}
  }

  // Read ahead only through explicit relationships at the visible frontier.
  // Nothing in this queue can take camera control or replace the selected note.
  async function previews(p,items,abort) {
    if(!api.preview||limited||frame().filter==='similar')return;
    const pending=items.map(n=>papers.get(idOf(n))).filter(q=>q&&q!==p&&!q.expanded&&!q.previewed);
    async function worker() {
      while(!abort.aborted&&active()&&pending.length) {
        const q=pending.shift();
        try {
          const children=await api.preview(q.node,abort);
          if(abort.aborted||!active()||q.expanded)return;
          q.previewed=true;
          // Show two new directions per unopened card. Keep known cross-links
          // too, so a second route joins the same card.
          let fresh=0;
          const incoming=children.filter(n=>papers.has(idOf(n))||fresh++<2);
          merge(q,incoming,true);draw();
        }catch { /* A preview is optional. An explicit visit has retry UI. */ }
      }
    }
    await Promise.all([worker(),worker()]);
  }
  function expand(p) {
    p.revealed=Math.min(results.length,(p.revealed||0)+8);
    const batch=results.slice(0,p.revealed);
    merge(p,batch.concat(results.slice(p.revealed).filter(n=>papers.has(idOf(n)))));
    pages.innerHTML=p.revealed<results.length?tool('more','plus',t('map.more'),t('map.more')):'';
    draw();
    void previews(p,batch,load.signal);
  }
  async function refresh({feedback,added}={}) {
    load?.abort();load=new AbortController();
    const abort=load.signal,p=here();
    loading=true;failed=false;limited=false;results=[];
    pages.replaceChildren();announce();toolbar();
    const hint=setTimeout(()=>{if(!abort.aborted&&active())announce(t('related.looking'));},440);
    try {
      const data=await api.load(focus,abort);
      if(!active()||abort.aborted)return;
      if(idOf(data.focus)!==p.key)throw Error();
      frame().node=p.node=focus=data.focus;
      content(p);
      results=data.items;limited=!!data.limited;
      if(added)results.sort((a,b)=>Number(idOf(b)===idOf(added))-Number(idOf(a)===idOf(added)));
      p.revealed=Math.max(0,(p.revealed||0)-8);
      expand(p);
      if(added){
        const linked=papers.get(idOf(added));
        if(linked&&(Math.abs(linked.x-view.x)+linked.w/2>width/(2*view.z)||
            Math.abs(linked.y-view.y)+linked.h/2>height/(2*view.z)))fit();
      }
      announce(feedback||(limited?t('map.offline'):visible.length===1?t('map.empty'):''));
      if(feedback)notice=setTimeout(()=>announce(),2000);
    } catch(error) {
      if(!active()||abort.aborted)return;
      failed=true;
      if([401,403,404].includes(error.status)){
        // Never leave a stale preview in a workspace that lost access.
        close();return;
      }
      announce(t('map.failed'),true);
    } finally {
      clearTimeout(hint);
      if(!abort.aborted&&active()){loading=false;toolbar();}
    }
  }
  function visit(p) {
    if(!active()||p===here())return;
    const e=edges.get(pair(here(),p));
    const via=e?reason(relation(e,here())):null;
    history.splice(index+1,Infinity,{node:p.node,filter:frame().filter,via});
    go(index+1);
  }
  function go(next) {
    if(!active()||next<0||next>=history.length)return;
    if(next===index){home();return;}
    const from=here();
    frame().view=flight?{x:from.x,y:from.y,z:flightZoom}:({...view});
    index=next;focus=frame().node;
    const p=here(),edge=edges.get(pair(from,p));
    const target=frame().view||{x:p.x,y:p.y,z:clamp(flight?flightZoom:view.z,normalZoom(),1.38)};
    draw();
    move({...target},edge);
    if(nodes.contains(document.activeElement))space.focus({preventScroll:true});
    void refresh();
  }
  function sheet(label) {
    const panel=document.createElement('dialog');
    panel.className='nm-sheet';
    panel.setAttribute('aria-label',label);
    panel.innerHTML=`<header><strong>${esc(label)}</strong>${tool('dismiss','close',t('notes.close'))}</header>`;
    panel.querySelector('button').onclick=()=>panel.close();
    panel.onclose=()=>{panel.remove();if(picker===panel)picker=null;};
    panel.onclick=e=>{if(e.target===panel) {
      const box=panel.getBoundingClientRect();
      if(e.clientX<box.left||e.clientX>box.right||e.clientY<box.top||e.clientY>box.bottom)panel.close();
    }};
    dialog.append(panel);picker=panel;
    return panel;
  }
  function read() {
    const panel=sheet(stamped(focus,true)+' · v'+focus.version);
    const article=document.createElement('article');
    if(focus.photo){
      const img=new Image();img.alt='';img.src=focus.photo;article.append(img);
    }
    if(focus.coordinate==='derived_transcript')article.append(t('map.transcript')+'\n');
    article.append(focus.text||t('desktop.savedNote'));panel.append(article);
    if(onOriginal) {
      panel.insertAdjacentHTML('beforeend',tool('original','open',t('library.openOriginal'),t('library.openOriginal')));
      action('original').onclick=()=>{const ref=focus;close();if(current())onOriginal(ref);};
    }
    panel.showModal();
  }
  function trail() {
    const panel=sheet(t('map.path'));
    const steps=document.createElement('ol');
    steps.className='nm-trail';
    history.forEach(({node,via},i)=>{
      const li=document.createElement('li');
      const step=document.createElement('button');
      step.type='button';
      if(i===index)step.setAttribute('aria-current','step');
      const photo=node.photo?`<img src="${esc(node.photo)}" alt="">`:'';
      const status=[stamped(node),via,i===index?t('map.now'):null].filter(Boolean).join(' · ');
      step.innerHTML=`<span><time>${esc(status)}</time><span class="nm-copy">${esc(title(node).slice(0,170))}</span></span>${photo}`;
      step.onclick=()=>{panel.close();go(i);};
      li.append(step);steps.append(li);
    });
    panel.append(steps);panel.showModal();
    steps.querySelector('[aria-current]').scrollIntoView({block:'nearest'});
  }
  function linkPicker() {
    if(!api.change||loading||failed||limited)return;
    const panel=sheet(t('map.add'));
    panel.insertAdjacentHTML('beforeend',`<label>${icon('search',17)}<input type="search" autofocus placeholder="${t('map.search')}" aria-label="${t('map.search')}"></label>
      <div class="nm-results"></div><p role="status"></p>`);
    const input=panel.querySelector('input'), list=panel.querySelector('.nm-results'), status=panel.querySelector('p');
    const manual=results.filter(n=>n.kind==='manual');
    let timer, query, saving=false;
    panel.addEventListener('close',()=>{clearTimeout(timer);query?.abort();});
    async function change(target,remove) {
      if(!active()||saving||picker!==panel)return;
      saving=true;query?.abort();input.disabled=true;list.inert=true;status.textContent=t('library.loading');
      try {
        const origin=frame();
        await api.change(focus,target,remove,signal.signal);
        if(!active()||origin!==frame()||(picker&&picker!==panel))return;
        panel.close();if(!remove)frame().filter='all';
        await refresh({added:remove?null:target,feedback:t(remove?'map.removed':'map.connected')});
      }catch {
        if(!active())return;
        status.textContent=t('map.failed');saving=false;input.disabled=false;list.inert=false;
      }
    }
    function row(target,remove) {
      const button=document.createElement('button');button.type='button';
      button.innerHTML=`<span><time>${esc(stamped(target))} · v${target.version}</time>${esc(title(target).slice(0,160))}</span>${icon(remove?'minus':'plus',18)}`;
      button.setAttribute('aria-label',t(remove?'map.remove':'map.add')+' · '+title(target).slice(0,120));
      button.onclick=()=>{
        if(!remove)return change(target,false);
        status.textContent=t('map.removeHint');
        const confirm=document.createElement('button');
        confirm.textContent=t('map.remove');confirm.onclick=()=>change(target,true);status.append(confirm);
      };
      list.append(button);
    }
    async function find(cursor) {
      query?.abort();query=new AbortController();
      const {signal}=query, text=input.value.trim();
      if(!cursor) {
        list.replaceChildren();
        if(!text && manual.length){
          const label=document.createElement('small');label.textContent=t('map.edit');list.append(label);
          manual.forEach(item=>row(item,true));
        }
      }
      status.textContent=t('notes.loading');
      try {
        const page=await api.search(text,cursor,signal);
        if(!active()||signal.aborted||saving||!panel.open)return;
        for (const target of page.items) if(target.id!==focus.id && !manual.some(n=>n.id===target.id))row(target,false);
        status.textContent=list.childElementCount?'':t('map.noResults');
        if(page.cursor){
          const show=document.createElement('button');
          show.textContent=t('map.moreResults');show.onclick=()=>{show.remove();void find(page.cursor);};list.append(show);
        }
      }catch {if(!signal.aborted)status.textContent=t('related.loadFailed');}
    }
    input.oninput=()=>{clearTimeout(timer);query?.abort();list.replaceChildren();status.textContent='';timer=setTimeout(()=>find(),160);};
    panel.showModal();input.focus();void find();
  }

  const fingers=new Map();
  let drag,pinch,swallow=false,flightZoom=1;
  function pinchStart() {
    const [a,b]=fingers.values();
    const center={clientX:(a.x+b.x)/2,clientY:(a.y+b.y)/2};
    pinch={span:Math.max(1,distance(a,b)),z:view.z,origin:point(center)};
    swallow=true;drag=null;
  }
  space.onpointerdown=e=>{
    if(e.button!==0||!active())return;
    stop();
    fingers.set(e.pointerId,{x:e.clientX,y:e.clientY});
    if(fingers.size===2){finishDrag();pinchStart();return;}
    if(fingers.size>2)return;
    swallow=false;
    const el=e.target.closest('.nm-paper');
    const p=el?papers.get(el.dataset.key):null;
    drag={id:e.pointerId,x:e.clientX,y:e.clientY,origin:{...(p||view)},paper:p};
  };
  space.onpointermove=e=>{
    if(!fingers.has(e.pointerId))return;
    const currentPoint={x:e.clientX,y:e.clientY};
    fingers.set(e.pointerId,currentPoint);
    if(pinch&&fingers.size>=2){
      const [a,b]=fingers.values(),box=space.getBoundingClientRect();
      const z=clamp(pinch.z*distance(a,b)/pinch.span,.08,2.5);
      view={x:pinch.origin.x-((a.x+b.x)/2-box.left-width/2)/z,
        y:pinch.origin.y-((a.y+b.y)/2-box.top-height/2)/z,z};
      paint();return;
    }
    if(!drag||drag.id!==e.pointerId)return;
    const dx=e.clientX-drag.x,dy=e.clientY-drag.y;
    if(!swallow&&Math.hypot(dx,dy)<5)return;
    if(!swallow){
      swallow=true;space.setPointerCapture(e.pointerId);
      space.classList.add('nm-grabbing');
      drag.paper?.el.classList.add('nm-drag');
    }
    const p=drag.paper;
    if(p) {
      p.x=drag.origin.x+dx/view.z;p.y=drag.origin.y+dy/view.z;
      place(p);
      for(const edge of p.connections)curve(edge);
      dragMiniature(p);
    } else {
      view.x=drag.origin.x-dx/view.z;view.y=drag.origin.y-dy/view.z;paint();
    }
  };
  function finishDrag() {
    if(drag?.paper&&swallow) {
      const p=drag.paper;
      for(const h of history)if(idOf(h.node)===p.key)delete h.view;
      p.el.classList.remove('nm-drag','nm-lit');
      light(p,false);miniature();paint();
    }
    drag=null;space.classList.remove('nm-grabbing');
  }
  function release(e) {
    if(!fingers.delete(e.pointerId))return;
    if(fingers.size<2)pinch=null;
    finishDrag();
  }
  // Pointer capture starts only after drag intent. Ordinary taps keep their
  // native button target, including keyboard and assistive clicks.
  window.addEventListener('pointerup',release,{signal:signal.signal});
  window.addEventListener('pointercancel',release,{signal:signal.signal});
  space.addEventListener('click',e=>{
    if(swallow&&e.detail){e.stopImmediatePropagation();e.preventDefault();swallow=false;}
  },true);
  // WebKit sends scale relative to the beginning of a trackpad gesture.
  // Direct touch has its own pair of pointers, so only one handler owns zoom.
  let gesture;
  space.addEventListener('gesturestart',e=>{
    e.preventDefault();
    if(fingers.size||!active())return;
    stop();
    gesture={z:view.z,at:Number.isFinite(e.clientX)&&Number.isFinite(e.clientY)?point(e):{...view}};
  },{passive:false});
  space.addEventListener('gesturechange',e=>{
    e.preventDefault();
    if(gesture&&!fingers.size&&e.scale>0)zoom(gesture.z*e.scale,gesture.at);
  },{passive:false});
  window.addEventListener('gestureend',()=>gesture=null,{signal:signal.signal});
  space.onwheel=e=>{
    if(!active())return;
    e.preventDefault();
    if(gesture||pinch)return;
    const unit=e.deltaMode===1?18:e.deltaMode===2?height:1;
    if(!e.ctrlKey&&!e.metaKey&&(e.shiftKey||Math.abs(e.deltaX)>0)) {
      stop();
      view.x+=(e.deltaX||e.deltaY)*unit/view.z;
      if(!e.shiftKey)view.y+=e.deltaY*unit/view.z;
      paint();
    }else zoom(view.z*Math.exp(-e.deltaY*unit*(e.ctrlKey?.009:.002)),point(e));
  };
  space.ondblclick=e=>{
    if(!e.target.closest('button,.nm-wire'))zoom(view.z*1.35,point(e),true);
  };
  let navigatorDrag;
  function miniPoint(e) {
    const b=mini.getBoundingClientRect();
    return {x:miniView.x+((e.clientX-b.left)/b.width-.5)*166/miniView.k,
      y:miniView.y+((e.clientY-b.top)/b.height-.5)*100/miniView.k,z:view.z};
  }
  mini.onpointerdown=e=>{
    if(e.button!==0)return;
    stop();mini.setPointerCapture(e.pointerId);
    navigatorDrag={id:e.pointerId,at:miniPoint(e),view:{...view}};
  };
  mini.onpointermove=e=>{
    if(navigatorDrag?.id!==e.pointerId)return;
    const p=miniPoint(e),{at,view:origin}=navigatorDrag;
    if(!navigatorDrag.moved&&distance(p,at)*miniView.k<2)return;
    navigatorDrag.moved=true;
    view.x=origin.x+p.x-at.x;view.y=origin.y+p.y-at.y;paint();
  };
  mini.onpointerup=e=>{
    if(navigatorDrag?.id===e.pointerId&&!navigatorDrag.moved)move(miniPoint(e));
    navigatorDrag=null;
  };
  mini.onpointercancel=()=>navigatorDrag=null;
  mini.onclick=e=>{if(!e.detail)fit();};
  dialog.addEventListener('click',e=>{
    if(picker?.open||!active())return;
    const el=e.target.closest('button');
    if(!el)return;
    if(el.dataset.filter) {
      frame().filter=el.dataset.filter;toolbar();draw();
      if(!loading&&!failed)announce(visible.length===1?t('map.empty'):limited?t('map.offline'):'');
      return;
    }
    switch(el.dataset.nm) {
      case 'more':expand(here());fit();break;
      case 'back':go(index-1);break;
      case 'forward':go(index+1);break;
      case 'trail':trail();break;
      case 'link':linkPicker();break;
      case 'close':close();break;
      case 'smaller':zoom(view.z/1.22,view,true);break;
      case 'larger':zoom(view.z*1.22,view,true);break;
      case 'reset':fit();break;
      case 'fit':home();break;
      case 'retry':void refresh();break;
    }
  });
  dialog.oncancel=e=>{e.preventDefault();close();};
  dialog.onclose=close;
  dialog.onkeydown=e=>{
    e.stopPropagation();
    if(picker?.open||e.ctrlKey||e.metaKey||e.isComposing)return;
    if(e.key==='ArrowLeft'||e.key==='ArrowRight'){
      e.preventDefault();go(index+(e.key==='ArrowLeft'?-1:1));
    }else if(e.key==='Home'){e.preventDefault();go(0);}
    else if(e.key==='0')fit();
    else if(e.key==='1')home();
    else if(['+','=','-'].includes(e.key))zoom(view.z*(e.key==='-'?1/1.22:1.22),view,true);
  };
  const observer=new ResizeObserver(()=>{
    if(!active()||width===space.clientWidth&&height===space.clientHeight)return;
    cancelAnimationFrame(resize);
    resize=requestAnimationFrame(()=>{
      if(!active())return;
      const wasWide=!small();
      stop();width=space.clientWidth;height=space.clientHeight;
      if(wasWide&&small()&&visible.length>1)fit();
      else paint();
    });
  });
  const guard=setInterval(()=>{if(!active())close();},250);
  document.body.append(dialog);dialog.showModal();
  width=space.clientWidth;height=space.clientHeight;observer.observe(space);
  view.z=normalZoom();
  ensure(note);draw();void refresh();
  return {close};
}
