import { compileWords } from '../packages/knowledge/word-matcher.mjs';
import { discover, latinCandidate, segmentedTerms, tokenize } from '../packages/knowledge/word-stats.mjs';

const isHan = term => /^\p{Script=Han}/u.test(term);
const day = 86400000;
const latest = (a,b) => b.captured_at.localeCompare(a.captured_at) || b.id.localeCompare(a.id);
const frequency = (a,b) => b.notes-a.notes || b.days-a.days || a.term.localeCompare(b.term);

// This instance belongs to one authorization boundary. Only normalized terms,
// counts and immutable source coordinates survive a scan. Never retain bodies.
export class WordEngine {
  docs = new Map();
  postings = new Map();
  fresh = new Set();
  dirty = false;
  synchronize(manifest, read, now) {
    const today = now.slice(0,10);
    const incoming = new Map(manifest.map(r => [r.id,r]));
    const changed = manifest.filter(row => this.docs.get(row.id)?.hash !== row.hash);
    const removed = [...this.docs.values()].filter(doc => incoming.get(doc.id)?.hash !== doc.hash);
    this.dirty ||= !!(changed.length || removed.length);
    // Empty initial views and a bulk import should not postpone first discovery.
    const rebuild = !this.scan || (!manifest.length && this.docs.size>0) || (!this.docs.size && changed.length) ||
      (this.dirty && today !== this.discovered) || (changed.length >= 100 && changed.length >= this.docs.size);
    if (rebuild) {
      this.fresh.clear();
      const runs = [];
      for (const row of manifest) {
        for (const part of tokenize(read(row).text)) if (isHan(part)) runs.push([...part]);
      }
      this.vocab = discover(runs,4);
      this.scan = compileWords(this.vocab.keys());
      this.docs.clear();
      this.postings.clear();
      this.discovered = today;
      this.dirty = false;
    } else {
      for (const doc of removed) {
        for (const term of doc.terms) {
          const list = this.postings.get(term);
          list.delete(doc.id);
          if (!list.size) this.postings.delete(term);
        }
        this.docs.delete(doc.id);
      }
    }
    const updates = rebuild ? manifest : changed;
    if(rebuild || updates.length || removed.length)this.calendar=null;
    for (const row of updates) {
      const {text,coordinate,captured_at} = read(row);
      const parts = tokenize(text);
      if(!rebuild){
        for(const word of segmentedTerms(parts.filter(isHan).map(part=>[...part])).keys()){
          if(!this.vocab.has(word))this.fresh.add(word);
        }
      }
      const counts = this.scan(parts);
      for (const part of parts) if (latinCandidate(part)) counts.set(part,(counts.get(part)||0)+1);
      const doc = {...row,coordinate,captured_at,terms:[...counts.keys()],written:!!text.trim()};
      this.docs.set(doc.id, doc);
      for (const [term,hits] of counts) {
        if (!this.postings.has(term)) this.postings.set(term,new Map());
        this.postings.get(term).set(doc.id,hits);
      }
    }
    return {rebuild:!!rebuild,scanned:updates.length,removed:removed.length};
  }

  dates(timezone,fmt,today) {
    if(this.calendar?.timezone===timezone && this.calendar.today===today)return this.calendar;
    const calendar = new Map();
    const coverage = {visible:this.docs.size,analyzed:0,transcripts:0,recent:0,prior:0};
    for (const doc of this.docs.values()) {
      if (!doc.written) continue;
      const date = fmt.format(new Date(doc.captured_at));
      const age = (Date.parse(today)-Date.parse(date))/day;
      const period = age<0 ? null : age<30 ? 'recent' : age<120 ? 'prior' : null;
      if (period) coverage[period]++;
      coverage.analyzed++;
      if (doc.coordinate==='derived_transcript') coverage.transcripts++;
      calendar.set(doc.id,{date,period});
    }
    return this.calendar={timezone,today,calendar,coverage};
  }

  query(args, read, now, candidates) {
    const {term,query,seed,sort='frequent',offset=0,limit=10,timezone='UTC'} = args;
    const fmt = new Intl.DateTimeFormat('sv-SE',{timeZone:timezone,dateStyle:'short'});
    const {calendar,coverage}=this.dates(timezone,fmt,fmt.format(new Date(now)));
    const response = {as_of:now,timezone,coverage,discovery_day:this.discovered};
    const page = rows => ({items:rows.slice(offset,offset+limit),total:rows.length,
      next_offset:offset+limit<rows.length?offset+limit:null});
    const describe = (term,list) => {
      const dates=new Set(), months={};
      let hits=0, recent=0, prior=0, first=null, last=null;
      for (const [id,count] of list) {
        const {date,period}=calendar.get(id);
        hits+=count;
        if(period==='recent') recent++;
        if(period==='prior') prior++;
        if(!first || date<first) first=date;
        if(!last || date>last) last=date;
        dates.add(date);
        const m=date.slice(0,7);
        months[m]=(months[m]||0)+1;
      }
      return {term,hits,notes:list.size,days:dates.size,active_months:Object.keys(months).length,first,last,
        share:coverage.analyzed?list.size/coverage.analyzed:null,recent,prior,
        change:coverage.recent&&coverage.prior?recent/coverage.recent-prior/coverage.prior:null,
        ...(args.timeline?{months}:{})};
    };
    const card = (doc,extra) => {
      const ref={record_id:doc.id,version:doc.version,coordinate:doc.coordinate,source_hash:doc.hash};
      return {ref,read_args:ref,captured_at:doc.captured_at,...extra};
    };
    // Explicit lookups and a newly saved phrase can precede daily discovery.
    // Match all missing phrases together, without adding them to a shared index.
    const lookup = terms => {
      const lists = new Map(), missing = [];
      for (const word of terms) {
        const known = this.postings.get(word);
        lists.set(word, known || new Map());
        if (!known && !this.vocab.has(word) && !latinCandidate(word)) missing.push(word);
      }
      if (missing.length) {
        const scan = compileWords(missing);
        for (const doc of candidates?.(missing) ?? this.docs.values()) {
          for (const [word,count] of scan(tokenize(read(doc).text))) lists.get(word).set(doc.id,count);
        }
      }
      return lists;
    };
    if (args.topic) {
      const direct=lookup([args.topic]).get(args.topic);
      const stats=describe(args.topic,direct);
      // Incremental saves can introduce a spelling after dictionary creation.
      // Check fresh spellings on this snapshot without mutating the index.
      const fresh=direct.size&&this.fresh.size?lookup(this.fresh):new Map();
      const rows=this.topicLinks(args.topic,direct,coverage.analyzed,fresh);
      const selected=page(rows);
      return {...response,stats,...selected,items:selected.items.map(({doc,bridge})=>card(doc,{
        matched_terms:[bridge.term],
        via:{term:bridge.term,hits:bridge.hits,notes:bridge.notes,shared_notes:bridge.shared,
          ref:card(bridge.origin).ref}
      }))};
    }
    if (term) {
      const list=lookup([term]).get(term);
      const stats=describe(term,list);
      if (args.action==='stats') return {...response,stats};
      const rows=[...list].map(([id,hits])=>({...this.docs.get(id),hits}));
      rows.sort(sort==='oldest'?(a,b)=>latest(b,a):latest);
      const selected=page(rows);
      return {...response,stats,...selected,items:selected.items.map(doc=>card(doc,{hits:doc.hits}))};
    }
    if (seed || query) {
      const source=seed && this.docs.get(seed.record_id);
      const parts=tokenize(source ? read(source).text : query);
      const terms=new Set(source ? source.terms : [...this.scan(parts).keys(), ...parts.filter(latinCandidate)]);
      // When the dictionary predates the seed, use the same short-name and
      // segmentation rules for new clues. No corpus-wide discovery on save.
      if (this.dirty || !terms.size) {
        const runs=parts.filter(isHan).map(part=>[...part]);
        for (const word of segmentedTerms(runs).keys()) terms.add(word);
      }
      const lists=lookup(terms);
      const matched=new Map();
      const signals=[];
      for (const word of terms) {
        const list=lists.get(word);
        if (!list || list.size<=Number(!!seed)) continue;
        const weight=Math.log(1+(coverage.analyzed-list.size+0.5)/(list.size+0.5));
        signals.push({term:word,notes:list.size,weight});
      }
      signals.sort((a,b)=>b.weight-a.weight || b.term.length-a.term.length);
      const focus=[];
      for (const signal of signals) {
        // Do not reward a single long expression for every nested substring.
        if (isHan(signal.term) && focus.some(s=>s.term.includes(signal.term))) continue;
        focus.push(signal);
        for (const id of lists.get(signal.term).keys()) {
          if(id===seed?.record_id)continue;
          const doc=this.docs.get(id);
          if(source && doc.captured_at>=source.captured_at)continue;
          const hit=matched.get(id)||{doc,score:0,words:[]};
          hit.words.push(signal.term);
          hit.score+=signal.weight;
          matched.set(id,hit);
        }
      }
      // Equal sets of matching terms describe the same retrieval clue.
      // Discount repeated evidence before pagination, so one slightly rarer
      // word cannot bury every other topic. Keep all original cards reachable.
      const rows=[...matched.values()].sort((a,b)=>latest(a.doc,b.doc));
      const seen=new Map();
      for(const hit of rows){
        const key=hit.words.join('\n');
        const rank=(seen.get(key)??0)+1;
        seen.set(key,rank);
        hit.score/=rank;
      }
      rows.sort((a,b)=>b.score-a.score||latest(a.doc,b.doc));
      const selected=page(rows);
      return {...response,terms:focus.slice(0,10).map(({term,notes})=>({term,notes})),...selected,
        items:selected.items.map(hit=>card(hit.doc,{matched_terms:hit.words.slice(0,6)}))};
    }
    // Newly segmented names can recur before daily phrase discovery. Verify
    // their full counts on demand, including mentions before the first save.
    const rows=[];
    const append = (word,list) => {
      if (list.size<2 || (args.contains && !word.includes(args.contains))) return;
      const summary=describe(word,list);
      if (sort==='rising' && !(summary.change>0 && summary.recent>=2)) return;
      rows.push(summary);
    };
    for(const [word,list] of this.postings)append(word,list);
    if(this.fresh.size)for(const [word,list] of lookup(this.fresh))append(word,list);
    rows.sort(sort==='rising'?(a,b)=>b.change-a.change||frequency(a,b):
      sort==='recurring'?(a,b)=>b.active_months-a.active_months||b.days-a.days||frequency(a,b):frequency);
    return {...response,...page(rows)};
  }

  // Traverse note -> term -> note inside this manifest only. Count support
  // once per direct note, even when one pasted text repeats a term many times.
  topicLinks(topic,direct,analyzed,fresh) {
    const bridges=new Map();
    const observe=(term,doc,list)=>{
      if(list.size<2 || term.length>100 || term===topic || (isHan(topic) && (topic.includes(term) || term.includes(topic))))return;
      const bridge=bridges.get(term)??{term,origin:doc,shared:0,notes:list.size,hits:0,list};
      bridge.shared++;
      if(latest(doc,bridge.origin)<0)bridge.origin=doc;
      bridges.set(term,bridge);
    };
    for(const id of direct.keys()){
      const doc=this.docs.get(id);
      for(const term of doc.terms)observe(term,doc,this.postings.get(term));
    }
    for(const [term,list] of fresh)
      for(const id of list.keys())if(direct.has(id))observe(term,this.docs.get(id),list);
    const matches=new Map();
    for(const bridge of bridges.values()){
      const outside=bridge.notes-bridge.shared;
      if(!outside)continue;
      // Reward independent support and reach, discount ubiquitous terms.
      bridge.score=bridge.shared*Math.log1p(outside)*Math.log((analyzed+1)/bridge.notes);
      for(const [id,hits] of bridge.list){
        bridge.hits+=hits;
        if(direct.has(id))continue;
        const current=matches.get(id)?.bridge;
        if(!current || bridge.score>current.score ||
            (bridge.score===current.score && bridge.term.length>current.term.length))
          matches.set(id,{doc:this.docs.get(id),bridge});
      }
    }
    // Keep independent branches near the front without losing later pages.
    const rows=[...matches.values()].sort((a,b)=>latest(a.doc,b.doc));
    const seen=new Map();
    for(const row of rows){
      const rank=(seen.get(row.bridge.term)??0)+1;
      seen.set(row.bridge.term,rank);
      row.score=row.bridge.score/rank;
    }
    return rows.sort((a,b)=>b.score-a.score||latest(a.doc,b.doc));
  }
}
