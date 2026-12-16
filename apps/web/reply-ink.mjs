// Apply a reading rhythm to the rendered suffix. Never reparse an incomplete
// prefix of Markdown, delay a service receipt, or keep a second hidden reply.
const graphemes = typeof Intl.Segmenter === 'function' && new Intl.Segmenter(undefined, {granularity:'grapheme'});
const word = /^[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{Number}’']/u;
const rise = 130;
const settle = 85;

function beatsFor(value, offset) {
  const beats = [];
  let lastWord = false;
  for (const {segment, index} of graphemes.segment(value)) {
    const end = offset + index + segment.length;
    const isWord = word.test(segment);
    if ((isWord && lastWord) || (/^\s+$/u.test(segment) && beats.length)) {
      beats.at(-1).end = end;
    } else {
      const pace = /[。！？.!?…]/u.test(segment) ? 118 : /[，、；：,;:]/u.test(segment) ? 88 : isWord ? 76 : 48;
      beats.push({start:offset+index, end, pace});
    }
    lastWord = isWord;
  }
  return beats;
}

export function revealReply(body, previous, final = false) {
  const text = body.textContent;
  const state = {text, beats:[], gap:previous?.gap ?? 135, received:previous?.received};
  // History, corrections (including a Markdown reinterpretation), controls
  // and large pastes should be readable immediately.
  if (!previous || !graphemes || !text.startsWith(previous.text) || document.hidden ||
      matchMedia('(prefers-reduced-motion: reduce)').matches ||
      body.querySelector('pre, code, table, input, button, .agent-note-surface')) return state;
  const from = previous.text.length;
  const now = performance.now();
  // Carry an unfinished stroke across a fragment or the switch to a saved row.
  const beats = state.beats = previous.beats.filter(beat => beat.at + (final?settle:rise) > now);
  if (text.length > from) {
    const suffix = text.slice(from);
    // If the transport split a grapheme, allow the browser to join its
    // pieces in a single text node instead of lifting half of an emoji.
    if (suffix.length > 1200 || (from && graphemes.segment(text).containing(from)?.index !== from)) return state;
    const added = beatsFor(suffix, from);
    const total = added.reduce((sum, beat) => sum + beat.pace, 0);
    // Track packet cadence, not provider token count. Start the first
    // glyph immediately. Preserve small punctuation pauses as bursts vary.
    if (previous.received!=null) {
      const gap=Math.max(50,Math.min(now-previous.received,320));
      state.gap=0.65*state.gap+0.35*gap;
    }
    state.received=now;
    const step = Math.ceil(added.length / 48);
    const sweep = final ? 56 : Math.min(245,state.gap*1.05);
    const scale = Math.min(1, sweep / total);
    let time = Math.max(now, (beats.at(-1)?.at ?? -Infinity) + 20);
    for (let i = 0; i < added.length; i++) {
      if (i % step === 0) beats.push({...added[i], at:time});
      else beats.at(-1).end = added[i].end;
      time += added[i].pace * scale;
    }
  }
  if (!beats.length) return state;
  // Bound the whole pending tail, even if several chunks and the final
  // receipt arrived in one frame. Never restart a glyph already on screen.
  const ahead=beats.at(-1).at-now;
  const budget=final ? 56 : 245;
  if(ahead>budget){
    for(let i=0;i<beats.length;i++)if(beats[i].at>now)
      beats[i]={...beats[i],at:now+(beats[i].at-now)*budget/ahead};
  }
  const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
  const nodes = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) nodes.push(node);
  let start = 0, index = 0;
  const marks = [];
  for (const node of nodes) {
    const end = start + node.length;
    const fragment = document.createDocumentFragment();
    let pos = start;
    while (index < beats.length && beats[index].start < end) {
      const beat = beats[index];
      if (beat.start > pos) fragment.append(node.data.slice(pos-start, beat.start-start));
      const mark = document.createElement('span');
      mark.className = 'reply-ink';
      if(final)mark.style.animationDuration=settle+'ms';
      mark.style.animationDelay = (beat.at-now)+'ms';
      mark.textContent = node.data.slice(Math.max(pos,beat.start)-start, beat.end-start);
      fragment.append(mark);
      marks.push(mark);
      pos = Math.min(end,beat.end);
      if (beat.end > end) break;
      index++;
    }
    if (fragment.childNodes.length) {
      if (pos < end) fragment.append(node.data.slice(pos-start));
      node.replaceWith(fragment);
    }
    start = end;
    if (index === beats.length) break;
  }
  // A tap also makes the full answer immediately available for selection.
  const finish = () => {
    clearTimeout(fallback);
    state.beats = [];
    body.removeEventListener('pointerdown', finish);
    for (const mark of marks) mark.replaceWith(...mark.childNodes);
    body.normalize();
  };
  // A CSS change or a backgrounded view can cancel animation events.
  const fallback=setTimeout(finish,Math.max(0,beats.at(-1).at-now)+(final?settle:rise)+18);
  const last = marks.at(-1);
  if (last) {
    last.addEventListener('animationend', finish, {once:true});
    last.addEventListener('animationcancel', finish, {once:true});
    body.addEventListener('pointerdown', finish, {once:true});
  }
  return state;
}
