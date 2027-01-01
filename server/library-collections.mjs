import {randomUUID} from 'node:crypto';
import {noteFilterTerms} from '../apps/web/note-filter-terms.mjs';
import {simplifyChinese} from '../apps/web/retrieval-simplified.mjs';
import {aliasQueryPlan, conceptQuery, matchConceptLayer} from './card-search.mjs';
import {fail} from './store.mjs';
import {collectionTools,artwork as filmArtwork,filmStatus} from '../packages/knowledge/collection-tools.mjs';

const text=(key,label)=>({key,label,type:'text'});
const filmExtras=[{key:'stars',label:'Your rating (1–5)',type:'number'},text('artwork','Cover illustration')];
const defaults=[
  {id:'person',name:'People',layout:'timeline',fields:[text('observation','Observation'),text('event','Together')]},
  {id:'film',name:'Films',layout:'gallery',fields:[text('status','Status'),text('impression','Impression'),...filmExtras]},
  {id:'book',name:'Books',layout:'gallery',fields:[text('status','Status'),text('impression','Impression')]}
].map(item=>({...item,revision:1,template:'',organize:true,instructions:'',builtin:true}));
const normalize=value=>value.normalize('NFKC').trim().replace(/\s+/gu,' ').toLowerCase();
const searchFold=value=>simplifyChinese(normalize(value??''));
const searchFillers=new Set(['那个','这个','那位','这位','哪位','哪个','谁','认识','一下','朋友','好友','某人','关于','信息','资料','联系','方式','记得','帮我','找到']);
// Fallback only when no collection entry matches the literal query. Every
// remaining descriptive term must occur somewhere in one entry's text.
function expandedSearchTerms(query){
  const terms=noteFilterTerms(query);
  const filtered=terms.filter(term=>!searchFillers.has(term));
  const kept=filtered.length?filtered:terms;
  return kept.length&&(kept.length>=2||kept.length!==terms.length)?kept:null;
}

// Only project visible entries. A text-only update can still use a previous
// photo, without attributing that photo or a past rating to the new entry.
function filmOverview(events){
  const result={};
  for(const row of events){
    const {status,stars,artwork}=JSON.parse(row.fields);
    if(status)result.status??=status;
    if(Number.isInteger(stars)&&stars>=1&&stars<=5)result.stars??=stars;
    if(!result.cover){
      if(artwork&&filmArtwork.safeParse(artwork).success)
        result.cover={artwork};
      else if(row.mime?.startsWith('image/'))
        result.cover={image_id:row.asset_id,record_id:row.record_id,version:row.version};
    }
    if(result.status&&result.stars&&result.cover)break;
  }
  return result;
}

const json=JSON.stringify;
const invalid=message=>fail(400,'invalid_collection',message);
const missing=()=>fail(404,'collection_not_found','Open an existing category or entry in this workspace.');
const conflict=()=>fail(409,'collection_changed','This item changed. Read the latest revision before editing.');
const visible=`(e.record_id IS NULL OR (r.id IS NOT NULL AND r.deleted_at IS NULL AND r.version=e.version
  AND NOT EXISTS(SELECT 1 FROM library_exclusions x WHERE x.user_id=e.user_id AND x.record_id=e.record_id)))`;
const organizerEntries=`FROM library_entries e
  JOIN library_links l ON l.entry_id=e.id AND l.user_id=e.user_id AND l.role='primary'
  JOIN library_entities n ON n.id=l.entity_id AND n.user_id=e.user_id
  JOIN records r ON r.user_id=e.user_id AND r.id=e.record_id AND r.version=e.version
  WHERE e.user_id=? AND ${visible}`;
const forbidden=new Set(['__proto__','prototype','constructor']);
function validFields(fields,type){
  if(!fields||typeof fields!=='object'||Array.isArray(fields))return false;
  if(Object.keys(fields).some(k=>!type.fields.some(f=>f.key===k)))return false;
  return type.fields.every(f=>{
    if(!Object.hasOwn(fields,f.key))return !f.required;
    const v=fields[f.key];
    if(f.type==='json')return true;
    if(f.type==='boolean')return typeof v==='boolean';
    if(f.type==='number')return Number.isFinite(v);
    if(typeof v!=='string'||(f.required&&!v.trim()))return false;
    return f.type!=='date'||(/^\d{4}-\d\d-\d\d$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().startsWith(v));
  });
}
export function validateCollectionEntry(text,{quote,...entry},type){
  if(!quote.trim()||!text.includes(quote)||text.indexOf(quote)!==text.lastIndexOf(quote)||!quote.includes(entry.summary)||!text.includes(entry.title))
    invalid('Use the saved title and an exact supporting quote.');
  const fields=JSON.parse(entry.fields_json);
  if(!validFields(fields,type))invalid('Use the fields in the current category schema.');
  for(const field of type.fields){
    if(field.type==='text'&&fields[field.key]&&!(['film','book'].includes(type.id)&&field.key==='status')
      &&!quote.includes(fields[field.key]))invalid('Copy text fields from the supporting quote.');
  }
  if(type.id==='film'&&('stars' in fields||'artwork' in fields))invalid('Omit ratings and artwork from background entries.');
  if(entry.category==='person' ||
     entry.category==='film'&&!['Want to watch','Watching'].includes(fields.status) ||
     entry.category==='book'&&!['Want to read','Reading'].includes(fields.status))
    invalid('Use the Library evidence tool for completed activities and people.');
}

export class LibraryCollections {
  constructor(library){
    this.library=library;
    this.db=library.db;
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS collection_settings(
        user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,mode TEXT NOT NULL,automatic INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS collection_types(
        user_id TEXT REFERENCES users(id) ON DELETE CASCADE,id TEXT NOT NULL,name_key TEXT NOT NULL,
        spec TEXT NOT NULL,PRIMARY KEY(user_id,id),UNIQUE(user_id,name_key));
      CREATE TABLE IF NOT EXISTS collection_events(
        id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,category TEXT NOT NULL,
        title TEXT NOT NULL,title_key TEXT NOT NULL,summary TEXT NOT NULL,fields TEXT NOT NULL,template TEXT NOT NULL,
        record_id TEXT,version INTEGER,quote TEXT,actor TEXT NOT NULL,revision INTEGER NOT NULL,occurred_at TEXT NOT NULL,
        FOREIGN KEY(record_id,version) REFERENCES revisions(record_id,version) ON DELETE CASCADE);
      CREATE INDEX IF NOT EXISTS collection_timeline ON collection_events(user_id,category,title_key,occurred_at DESC);
      CREATE INDEX IF NOT EXISTS collection_sources ON collection_events(user_id,record_id,version);
    `);
  }
  settings(user,change){
    const old=this.db.prepare('SELECT mode FROM collection_settings WHERE user_id=?').get(user);
    const mode=change?.mode??old?.mode??'off';
    if(change){
      if(!['off','read','edit'].includes(mode))invalid('Check the collection preferences.');
      // The legacy automatic column never authorizes AI processing.
      this.db.prepare('INSERT OR REPLACE INTO collection_settings VALUES(?,?,0)').run(user,mode);
    }
    return {mode};
  }
  entry(user,id){
    const row=this.db.prepare(`SELECT e.* FROM collection_events e LEFT JOIN records r ON r.id=e.record_id AND r.user_id=e.user_id
      WHERE e.user_id=? AND e.id=? AND ${visible}`).get(user,id);
    if(!row)return null;
    return {id:row.id,title:row.title,category:row.category,summary:row.summary,fields:JSON.parse(row.fields),
      actor:row.actor,revision:row.revision,occurred_at:row.occurred_at,
      ...(row.record_id?{source:{record_id:row.record_id,version:row.version,...(row.quote?{quote:row.quote}:{})}}:{}),
      ...(row.template?{template:row.template}:{})};
  }
  types(user){
    const map=new Map(defaults.map(t=>[t.id,t]));
    for(const row of this.db.prepare('SELECT spec FROM collection_types WHERE user_id=? ORDER BY rowid').all(user)){
      // Never send old keyword lists or turn local matching into AI consent.
      const {rule,...type}=JSON.parse(row.spec);
      type.organize??=type.builtin && rule?.enabled!==false;
      type.instructions??='';
      // Extend pre-shelf designs without overriding existing custom fields.
      if(type.id==='film')for(const field of filmExtras){
        if(!type.fields.some(f=>f.key===field.key))type.fields.push(field);
      }
      map.set(type.id,type);
    }
    return [...map.values()];
  }
  organizerCategories(user){
    return this.types(user).filter(t=>t.organize).map(({id,name,revision,fields,instructions})=>({id,name,revision,fields,instructions}));
  }
  appendFromNote(user,record,text,{quote,...entry}){
    validateCollectionEntry(text,{quote,...entry},this.types(user).find(t=>t.id===entry.category));
    const tool=collectionTools.find(t=>t.action==='put');
    const input=tool.input.parse({...entry,source:{record_id:record.id,version:record.version,quote}});
    return this.write(user,tool.action,input,'organizer');
  }
  insert(user,event,actor,record,quote){
    const id=randomUUID();
    this.db.prepare('INSERT INTO collection_events VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(id,user,event.category,event.title,
      normalize(event.title),event.summary,json(event.fields),event.template||'',record?.id??null,record?.version??null,quote??null,actor,1,
      record?.captured_at||new Date().toISOString());
    return {id,revision:1,category:event.category};
  }
  define(user,input,actor){
    const types=this.types(user),old=types.find(t=>t.id===input.category);
    if(input.category&&!old)missing();
    if(input.expected_revision!==old?.revision)conflict();
    if(types.some(t=>t!==old&&normalize(t.name)===normalize(input.name)))invalid('Choose a different category name.');
    const keys=new Set();
    for(const f of input.fields){
      if(forbidden.has(f.key)||keys.has(f.key))invalid('Use unique, safe field keys.');
      keys.add(f.key);
    }
    if(old?.builtin){
      const base=defaults.find(t=>t.id===old.id);
      const requiredKeys=new Set(base.fields.map(f=>f.key));
      const builtins=old.fields.filter(f=>requiredKeys.has(f.key));
      if(builtins.some(f=>!input.fields.some(v=>v.key===f.key&&v.type===f.type))||
        input.fields.some(f=>f.required))invalid('Keep built-in fields and mark extra fields as optional.');
    }
    const organize=input.organize??old?.organize??false;
    const instructions=input.instructions??old?.instructions??'';
    if(actor!=='owner'&&(organize!==Boolean(old?.organize)||instructions!==(old?.instructions??'')))
      fail(403,'owner_required','Only the owner can change background organization.');
    const type={id:old?.id||randomUUID(),name:input.name,builtin:Boolean(old?.builtin),revision:(old?.revision||0)+1,
      fields:input.fields,layout:input.layout,organize,instructions,template:input.template||''};
    if(old)for(const row of this.db.prepare('SELECT fields FROM collection_events WHERE user_id=? AND category=? AND actor<>\'contact\'').iterate(user,type.id)){
      if(!validFields(JSON.parse(row.fields),type))invalid('Keep fields used by existing entries. New required fields need values first.');
    }
    this.db.prepare('INSERT OR REPLACE INTO collection_types VALUES(?,?,?,?)').run(user,type.id,normalize(type.name),json(type));
    return {id:type.id,revision:type.revision};
  }
  write(user,action,input,actor){
    if(action==='define')return this.define(user,input,actor);
    if(action==='log_film'){
      const {title,source,template,...fields}=input;
      return this.write(user,'put',{category:'film',title,source,template,
        summary:fields.impression||source?.quote?.trim()||fields.status,fields_json:json(fields)},actor);
    }
    let old;
    if(input.id){
      old=this.db.prepare(`SELECT e.* FROM collection_events e LEFT JOIN records r ON e.user_id=r.user_id AND r.id=e.record_id
        WHERE e.id=? AND e.user_id=? AND ${visible}`).get(input.id,user);
      if(!old)missing();
    }
    if(old?.actor==='contact' && (actor!=='owner'||action!=='remove'))invalid('Use the contact card to change a profile.');
    if(old?.revision!==input.expected_revision)conflict();
    if(action==='remove'){
      this.db.prepare('DELETE FROM collection_events WHERE user_id=? AND id=?').run(user,input.id);
      return {id:input.id,removed:true};
    }
    const type=this.types(user).find(t=>t.id===input.category);
    if(!type)missing();
    let fields;
    try{fields=JSON.parse(input.fields_json);}catch{invalid('Check the fields JSON.');}
    if(!validFields(fields,type))invalid('Use the fields and types in this category’s schema.');

    if(old&&(old.category!==input.category||input.source&&(input.source.record_id!==old.record_id||input.source.version!==old.version||
      input.source.quote!==undefined&&input.source.quote!==old.quote)))invalid('Do not replace a source. Append a separate observation.');
    if(old){
      this.db.prepare(`UPDATE collection_events SET title=?,title_key=?,summary=?,fields=?,template=?,actor=?,revision=revision+1
        WHERE user_id=? AND id=?`).run(input.title,normalize(input.title),input.summary,json(fields),input.template??old.template,actor,user,input.id);
      return {id:input.id,revision:old.revision+1,category:old.category};
    }
    let record;
    if(input.source){
      const {record_id:id,version,quote}=input.source;
      if(this.library.isExcluded(user,id))missing();
      record=this.library.currentRecord(user,id);
      if(record.version!==version)conflict();
      if(quote&&!record.text.includes(quote))invalid('Quote the exact saved note.');
    }
    return this.insert(user,{...input,fields},actor,record,input.source?.quote);
  }
  execute(user,tool,args,{actor='owner',key}={}){
    const parsed=tool.input.safeParse(args);
    if(!parsed.success)invalid('Check the fields for '+tool.action+'.');
    const input=parsed.data;
    if(!tool.readOnly)return this.library.store.receipt(user,'collection:'+actor+':'+tool.action,key,input,
      ()=>this.write(user,tool.action,input,actor));
    const types=this.types(user);
    const type=types.find(t=>t.id===input.category);
    if(input.category&&!type)missing();
    if(tool.action==='schema')return type;
    if(tool.action==='films')return this.browse(user,{...input,category:'film'},types,actor);
    return this.browse(user,input,types,actor);
  }
  personSources(user,title){
    // Match the same primary name and qualifier as the People shelf. A film
    // participant or a different namesake doesn't own this observation.
    const key=normalize(title);
    return this.db.prepare(`SELECT e.id,e.revision,e.record_id,e.version FROM collection_events e
      JOIN records r ON r.id=e.record_id AND r.user_id=e.user_id
      WHERE e.user_id=? AND e.category='person' AND e.title_key=? AND ${visible}
      UNION ALL
      SELECT e.id,e.revision,e.record_id,e.version ${organizerEntries}
        AND n.type='person' AND n.name_key || CASE WHEN n.qualifier_key='' THEN '' ELSE ' · ' || n.qualifier_key END = ?`)
      .all(user,key,user,key);
  }
  browse(user,{category,title,query,status,sort,offset=0,limit=20},types,actor){
    const search=searchFold(query||''),target=title&&searchFold(title);
    const groups=new Map(),seen=new Set();
    const add=row=>{
      if(category&&category!==row.category||target&&target!==searchFold(row.title_key))return;
      const groupKey=json([row.category,row.title_key]);
      if(row.record_id){
        const key=json([groupKey,row.record_id]);
        if(row.legacy_id&&seen.has(key))return;
        seen.add(key);
      }
      if(!groups.has(groupKey))groups.set(groupKey,{category:row.category,title:row.title,events:[]});
      groups.get(groupKey).events.push(row);
    };
    const clauses=[],params=[user];
    if(category){clauses.push('e.category=?');params.push(category);}
    if(target){clauses.push('tormie_search_fold(e.title_key)=?');params.push(target);}
    const rows=this.db.prepare(`SELECT e.*,json_extract(r.assets,'$[0].id') asset_id,json_extract(r.assets,'$[0].mime_type') mime
      FROM collection_events e LEFT JOIN records r ON r.id=e.record_id AND r.user_id=e.user_id
      WHERE e.user_id=? AND ${visible} ${clauses.map(c=>'AND '+c).join(' ')} ORDER BY e.occurred_at DESC,e.rowid DESC`);
    for(const row of rows.iterate(...params))add(row);
    // Project existing organizer entries into the same timeline. Corrections
    // remain in the original Library workflow. Never migrate or duplicate them.
    if(!category||defaults.some(t=>t.id===category)){
      const legacy=this.db.prepare(`SELECT e.*,n.id legacy_id,n.type category,n.name,n.qualifier,
        json_extract(r.assets,'$[0].id') asset_id,json_extract(r.assets,'$[0].mime_type') mime ${organizerEntries} ORDER BY e.occurred_at DESC`);
      for(const r of legacy.iterate(user)){
        const label=r.qualifier?r.name+' · '+r.qualifier:r.name;
        const fields=JSON.parse(r.fields);
        if(r.category==='film')fields.status='Watched';
        if(r.category==='book')fields.status='Read';
        add({...r,fields:json(fields),title:label,title_key:normalize(label),actor:'organizer'});
      }
    }
    const project=row=>({
      id:row.id,title:row.title,category:row.category,summary:row.summary,fields:JSON.parse(row.fields),
      actor:row.actor==='contact'?'owner':row.actor,revision:row.revision,
      ...(row.actor==='contact'?{contact:JSON.parse(row.fields),count:groups.get(json([row.category,row.title_key])).events.length}:{} ),occurred_at:row.occurred_at,
      ...(row.legacy_id?{legacy_id:row.legacy_id}:{}),
      ...(row.template?{template:row.template}:{}),
      ...(row.record_id?{source:{record_id:row.record_id,version:row.version,...(row.quote?{quote:row.quote}:{})}}:{}),
      ...(row.mime?.startsWith('image/')?{image_id:row.asset_id}:{})
    });
    const directory=search&&this.settings(user)?.mode!=='off'&&this.library?.contacts?this.library.contacts.identities(user):[];
    const aliasPlan=search&&directory.length?aliasQueryPlan(query,directory):null;
    const aliasQuery=aliasPlan?.query?searchFold(aliasPlan.query):'';
    const literalHit=group=>{
      const title=searchFold(group.title),body=searchFold(group.events.map(e=>e.summary+' '+e.fields).join(' '));
      return title.includes(search)||body.includes(search)||(aliasQuery!==''&&(title.includes(aliasQuery)||body.includes(aliasQuery)));
    };
    const fallback=search&&![...groups.values()].some(literalHit)?expandedSearchTerms(aliasPlan?.query||query):null;
    const haystack=group=>searchFold([group.title,...group.events.map(e=>e.summary+' '+e.fields)].join(' '));
    const rawHaystack=group=>[group.title,...group.events.map(e=>e.summary+' '+e.fields)].join('\n');
    const fallbackHit=group=>Boolean(fallback&&fallback.every(term=>haystack(group).includes(searchFold(term))));
    const directMatch=group=>!search||literalHit(group)||fallbackHit(group);
    const hasDirect=search?[...groups.values()].some(directMatch):true;
    const concept=search?conceptQuery(aliasPlan?.query||query):null;
    const counts=new Map(),matches=[],filmCounts={all:0,'Want to watch':0,Watching:0,Watched:0};
    for(const group of groups.values()){
      counts.set(group.category,(counts.get(group.category)||0)+1);
      const direct=directMatch(group);
      const conceptMatch=!direct&&!hasDirect&&concept?matchConceptLayer(rawHaystack(group),[],concept):null;
      if(!direct&&!conceptMatch)continue;
      if(conceptMatch)group.match_kind='concept';
      group.events.sort((a,b)=>Number(b.actor==='contact')-Number(a.actor==='contact')||b.occurred_at.localeCompare(a.occurred_at));
      if(group.category==='film'){
        group.film=filmOverview(group.events);
        filmCounts.all++;
        if(filmStatus.options.includes(group.film.status))filmCounts[group.film.status]++;
        if(status&&status!==group.film.status)continue;
      }
      matches.push(group);
    }
    matches.sort((a,b)=>{
      if(sort==='rating'&&a.film.stars!==b.film.stars)return (b.film.stars||0)-(a.film.stars||0);
      return (sort!=='title'&&b.events[0].occurred_at.localeCompare(a.events[0].occurred_at))||a.title.localeCompare(b.title);
    });
    // Search can fold script variants, but two distinct People cards must
    // each open their own timeline. Keep the folded fallback for lookups.
    const personKey=title&&category==='person'&&normalize(title);
    const exact=personKey?matches.find(group=>normalize(group.title)===personKey):undefined;
    const list=title?(exact||matches[0])?.events||[]:matches;
    const items=[];
    let bytes=0;
    for(const item of list.slice(offset,offset+limit)){
      const data=title?project(item):{...project(item.events[0]),count:item.events.length,...(item.film?{film:item.film}:{}),...(item.match_kind?{match_kind:item.match_kind}:{})};
      if(actor==='owner'&&!title&&data.contact){
        const latest=item.events.find(event=>event.record_id);
        if(latest)data.latest_observation=project(latest);
      }
      bytes+=Buffer.byteLength(json(data));
      if(actor!=='owner'&&items.length&&bytes>22000)break;
      items.push(data);
    }
    // Only resolve the visible page, after grouping and pagination. Reuse the
    // Library's exact UTF-16 spans and exclusions without expanding tool access.
    const people=items.map(item=>item.latest_observation||item).filter(item=>item.legacy_id&&item.category==='person');
    if(actor==='owner'&&people.length){
      const ids=people.map(item=>item.id);
      const rows=this.library.entryRows(user,['e.id IN ('+ids.map(()=>'?').join(',')+')'],ids,ids.length);
      const byID=new Map(rows.map(row=>[row.id,row]));
      for(const item of people){
        const row=byID.get(item.id);
        if(row)Object.assign(item,this.library.entryView(row));
      }
    }
    return {items,total:list.length,next_offset:offset+items.length<list.length?offset+items.length:null,
      ...(category==='film'?(title?{film:matches[0]?.film}:{film_counts:filmCounts}):{}),
      ...(!title?{categories:types.map(t=>({id:t.id,name:t.name,layout:t.layout,builtin:t.builtin,revision:t.revision,
        count:counts.get(t.id)||0,...(actor==='owner'?{template:t.template,fields:t.fields}:{} )}))}:{}),
      ...(actor==='owner'?{settings:{...this.settings(user),contact_cards:true,organizing:this.library.settings(user).enabled}}:{})};
  }
}
