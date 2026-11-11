import { sampleMemoryField } from './memory-motion.mjs';
import { creativeSources, creativeCaptions } from './creative-package.mjs';

// Authored synthetic records. Posters reuse the public generated Kyoto scenes;
// no personal records, media playback, device location or API calls are involved.
const examples = {
  voice: [
    { lang: 'en', title: 'A slow morning in Kyoto', time: '07:42', duration: '0:18' },
    { lang: 'fr', title: 'Une idée avant de dormir', time: '22:14', duration: '0:26' },
    { lang: 'ja', title: '帰り道のメモ', time: '19:08', duration: '0:21' },
    { lang: 'zh', title: '清晨散步时想到的', time: '07:36', duration: '0:14' },
  ],
  text: [
    { lang: 'ja', text: '今日は、少しだけ\n遠回りして帰った。', time: '18:42' },
    { lang: 'zh', text: '门口的光、刚开门的咖啡馆、清晨的河。', time: '07:38' },
    { lang: 'es', text: 'Volver a ese café,\nsin mirar la hora.', time: '11:32' },
    { lang: 'ar', text: 'ضوء الصباح على النافذة.', time: '08:20' },
    { lang: 'en', text: 'The light stayed on the kitchen wall a little longer today.', time: '17:06' },
    { lang: 'ko', text: '오늘은 한 정거장\n먼저 내려서 걸었다.', time: '18:12' },
  ],
  photo: [
    { scene: 'light', place: 'Kyoto · 京都', time: '07:24' },
    { scene: 'cafe', place: 'A café around the corner', time: '08:16' },
    { scene: 'river', place: 'By the river', time: '06:45' },
  ],
  video: [
    { scene: 'river', place: 'A quiet morning', duration: '0:12' },
    { scene: 'light', place: 'The light at the door', duration: '0:08' },
    { scene: 'cafe', place: 'Before the city wakes', duration: '0:16' },
  ],
  place: [
    { lang: 'en', title: 'Along the Kamo River', detail: 'A small detour · Kyoto' },
    { lang: 'ja', title: 'いつもの喫茶店', detail: '京都 · 08:16' },
    { lang: 'zh', title: '河边的小路', detail: '京都 · 走慢一点' },
  ],
};

const paths = {
  voice: '<rect x="8" y="2" width="8" height="13" rx="4"/><path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3m-4 0h8"/>',
  text: '<path d="M4 5h16M4 10h13M4 15h16M4 20h9"/>',
  pin: '<path d="M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.5"/>',
  play: '<path d="m9 5 11 7-11 7Z"/>',
};
const icon = name => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name]}</svg>`;
const escape = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));

function markup(kind, item) {
  if (kind === 'voice') {
    const heights = [6,9,5,14,20,11,7,18,26,15,9,18,12,23,28,17,11,20,13,8,15,21,11,6];
    return `<div class="memory-card" lang="${item.lang}" dir="auto"><div class="memory-meta">${icon('voice')}<span>${escape(item.title)}</span></div><div class="memory-wave">${heights.map(height=>`<i style="height:${height}px"></i>`).join('')}</div><div class="memory-audio-meta"><span>${item.time}</span><span>${item.duration}</span></div></div>`;
  }
  if (kind === 'photo' || kind === 'video') {
    return `<div class="memory-card memory-photo"><div class="memory-image"><img src="/assets/photo-essay/${item.scene}.webp" alt="" width="1200" height="800" decoding="async">${kind === 'video' ? `<span class="memory-play">${icon('play')}</span><span class="memory-duration">${item.duration}</span>` : ''}</div><div class="memory-meta">${icon('pin')}<span>${escape(item.place)}</span></div></div>`;
  }
  if (kind === 'place') return `<div class="memory-card memory-place" lang="${item.lang}" dir="auto"><span class="memory-pin">${icon('pin')}</span><div><p>${escape(item.title)}</p><small>${escape(item.detail)}</small></div></div>`;
  return `<div class="memory-card" lang="${item.lang}" dir="auto"><div class="memory-meta">${icon('text')}<span>${item.time}</span></div><p>${escape(item.text).replaceAll('\n', '<br>')}</p></div>`;
}

/** Scroll-linked record cards. A short local replacement runs only during a pause. */
export function mountMemoryField(host) {
  const field = document.createElement('div');
  field.className = 'memory-field';
  field.setAttribute('aria-hidden', 'true');
  field.dataset.content = 'synthetic';
  const slots = Object.keys(examples).map(kind => {
    const node = document.createElement('div');
    node.className = `memory-slot memory-slot-${kind}`;
    const face = document.createElement('div');
    face.className = 'memory-face';
    face.innerHTML = markup(kind, examples[kind][0]);
    node.append(face);field.append(node);
    return { node, face, kind, index: 0 };
  });
  host.append(field);
  let visible = true, disposed = false, timer = 0, swapTimer = 0, turn = 0, progress = 0, chapter = 0;
  let selection = null;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const order = [0, 3, 1, 4, 2];
  const active = () => visible && !document.hidden && !reduced.matches && !disposed;
  function stop() {
    clearTimeout(timer);clearTimeout(swapTimer);timer=swapTimer=0;
    slots.forEach(slot=>slot.node.classList.remove('memory-changing'));
  }
  function schedule(delay = 1550 + turn % 3 * 200) {
    if (active() && !timer) timer = setTimeout(replace, delay);
  }
  function swap(slot, index, item=examples[slot.kind][index]) {
    slot.node.classList.add('memory-changing');
    swapTimer = setTimeout(() => {
      swapTimer = 0;
      if (!active()) return;
      slot.index = index;
      slot.face.innerHTML = markup(slot.kind, item);
      if(item.sourceID){slot.node.dataset.sourceRecord=item.sourceID;slot.node.dataset.sourceVersion=String(item.version);}
      else {delete slot.node.dataset.sourceRecord;delete slot.node.dataset.sourceVersion;}
      slot.node.classList.remove('memory-changing');
      if(selection?.slot===slot && selection.item===item)selection=null;
      field.dataset.memoryTurn = String(++turn);
      schedule(1550 + turn % 3 * 200 - 160);
    }, 160);
  }
  function replace() {
    timer = 0;
    if (!active() || swapTimer) return;
    const focused=sampleMemoryField(progress).focus;
    const slot = order.map((_,i)=>slots[order[(turn+i)%order.length]]).find(item=>item.kind!==focused);
    swap(slot, (slot.index + 1) % examples[slot.kind].length);
  }
  function paint() {
    const result=sampleMemoryField(progress,{width:host.clientWidth,height:host.clientHeight});
    for(const slot of slots){
      const pose=result.poses[slot.kind];
      slot.node.style.transform=`translate3d(${pose.x}px,${pose.y}px,0) translate(-50%,-50%) rotate(${pose.rz}deg) scale(${pose.scale})`;
      slot.node.style.opacity=String(pose.opacity);
      slot.node.dataset.focused=String(slot.kind===result.focus);
    }
    field.dataset.memoryChapter=String(result.chapter);
    return result;
  }
  function sync() {
    field.classList.toggle('memory-paused', !active());
    if(!active())stop();
    else if(selection){if(!swapTimer)swap(selection.slot,selection.index,selection.item);}
    else schedule();
  }
  document.addEventListener('visibilitychange', sync);
  reduced.addEventListener('change', sync);
  const observer=new ResizeObserver(paint);observer.observe(host);
  paint();
  sync();
  return {
    setProgress(value) {
      const previous=progress;
      progress=Math.max(0,Math.min(7,Number.isFinite(value)?value:0));
      const result=paint();
      if(result.chapter!==chapter){
        chapter=result.chapter;stop();
        const slot=slots.find(item=>item.kind===result.focus);
        let index=chapter%examples[slot.kind].length;
        let item=examples[slot.kind][index];
        if(slot.kind==='text'){
          const source=creativeSources[chapter===1?0:chapter===2?1:2];
          item={lang:'en',text:source.text,time:`${source.date} · Original · v${source.version}`,sourceID:source.id,version:source.version};
        }else if(slot.kind==='photo'){
          const scene=creativeCaptions[chapter===5?0:1].scene;
          index=examples.photo.findIndex(photo=>photo.scene===scene);item=examples.photo[index];
        }
        selection={slot,index,item};
        if(active())swap(slot,index,item);
      }else if(Math.abs(previous-progress)>.004 && !swapTimer){
        clearTimeout(timer);timer=0;schedule();
      }
    },
    setVisible(value) { visible = Boolean(value);sync(); },
    dispose() {
      if (disposed) return;
      disposed = true;stop();
      selection=null;
      observer.disconnect();
      document.removeEventListener('visibilitychange', sync);
      reduced.removeEventListener('change', sync);
      field.remove();
    },
  };
}
