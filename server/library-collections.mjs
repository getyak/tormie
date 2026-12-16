import {randomUUID} from 'node:crypto';
import {fail} from './store.mjs';
import {defaults,matchCollections,normalize} from './collection-rules.mjs';

const json=JSON.stringify;
const invalid=message=>fail(400,'invalid_collection',message);
const missing=()=>fail(404,'collection_not_found','Open an existing category or entry in this workspace.');
const conflict=()=>fail(409,'collection_changed','This item changed. Read the latest revision before editing.');
const visible=`(e.record_id IS NULL OR (r.id IS NOT NULL AND r.deleted_at IS NULL AND r.version=e.version
  AND NOT EXISTS(SELECT 1 FROM library_exclusions x WHERE x.user_id=e.user_id AND x.record_id=e.record_id)))`;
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
      CREATE TABLE IF NOT EXISTS collection_tracked(
        user_id TEXT REFERENCES users(id) ON DELETE CASCADE,record_id TEXT REFERENCES records(id) ON DELETE CASCADE,
        PRIMARY KEY(user_id,record_id));`);
  }
  settings(user,change){
    const old=this.db.prepare('SELECT mode,automatic FROM collection_settings WHERE user_id=?').get(user);
    const mode=change?.mode??old?.mode??'off',automatic=change?.automatic??Boolean(old?.automatic??true);
    if(change){
      if(!['off','read','edit'].includes(mode)||typeof automatic!=='boolean')invalid('Check the collection preferences.');
      this.db.prepare('INSERT OR REPLACE INTO collection_settings VALUES(?,?,?)').run(user,mode,Number(automatic));
    }
    return {mode,automatic};
  }
  types(user){
    const map=new Map(defaults.map(t=>[t.id,t]));
    for(const row of this.db.prepare('SELECT spec FROM collection_types WHERE user_id=? ORDER BY rowid').all(user)){
      const type=JSON.parse(row.spec);map.set(type.id,type);
    }
    return [...map.values()];
  }
  track(user,record,edited=false){
    if(!record || record.meta?.source==='flomo'||record.meta?.text_layer==='derived_transcript'||record.meta?.transcript?.derived||
      this.library.isExcluded(user,record.id)||!this.settings(user).automatic)return;
    if(edited&&!this.db.prepare('SELECT 1 FROM collection_tracked WHERE user_id=? AND record_id=?').get(user,record.id))return;
    if(!edited)this.db.prepare('INSERT OR IGNORE INTO collection_tracked VALUES(?,?)').run(user,record.id);
    const types=this.types(user);
    for(const event of matchCollections(record,types)){
      const type=types.find(t=>t.id===event.category);
      if(!validFields(event.fields,type)||json(event.fields).length>12000)continue;
      if(this.db.prepare('SELECT 1 FROM collection_events WHERE user_id=? AND record_id=? AND version=? AND category=? AND title_key=?')
        .get(user,record.id,record.version,event.category,normalize(event.title)))continue;
      this.insert(user,event,'rule',record,record.text?.includes(event.summary)?event.summary:null);
    }
  }
  insert(user,event,actor,record,quote){
    const id=randomUUID();
    this.db.prepare('INSERT INTO collection_events VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(id,user,event.category,event.title,
      normalize(event.title),event.summary,json(event.fields),event.template||'',record?.id??null,record?.version??null,quote??null,actor,1,
      record?.captured_at||new Date().toISOString());
    return {id,revision:1,category:event.category};
  }
  define(user,input){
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
      if(base.fields.some(f=>!input.fields.some(v=>v.key===f.key&&v.type===f.type))||
        input.fields.some(f=>f.required))invalid('Keep built-in fields and mark extra fields as optional.');
    }
    const type={id:old?.id||randomUUID(),name:input.name,builtin:Boolean(old?.builtin),revision:(old?.revision||0)+1,
      fields:input.fields,layout:input.layout,rule:input.rule,template:input.template||''};
    if(old)for(const row of this.db.prepare('SELECT fields FROM collection_events WHERE user_id=? AND category=?').iterate(user,type.id)){
      if(!validFields(JSON.parse(row.fields),type))invalid('Keep fields used by existing entries. New required fields need values first.');
    }
    this.db.prepare('INSERT OR REPLACE INTO collection_types VALUES(?,?,?,?)').run(user,type.id,normalize(type.name),json(type));
    return {id:type.id,revision:type.revision};
  }
  write(user,action,input,actor){
    if(action==='define')return this.define(user,input);
    let old;
    if(input.id){
      old=this.db.prepare(`SELECT e.* FROM collection_events e LEFT JOIN records r ON e.user_id=r.user_id AND r.id=e.record_id
        WHERE e.id=? AND e.user_id=? AND ${visible}`).get(input.id,user);
      if(!old)missing();
    }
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
    return this.browse(user,input,types,actor);
  }
  browse(user,{category,title,query,offset=0,limit=20},types,actor){
    const search=normalize(query||''),target=title&&normalize(title);
    const groups=new Map(),seen=new Set();
    const add=row=>{
      if(category&&category!==row.category||target&&target!==row.title_key)return;
      const groupKey=json([row.category,row.title_key]);
      if(row.record_id){
        const key=json([groupKey,row.record_id]);
        if(row.actor==='organizer'&&seen.has(key))return;
        seen.add(key);
      }
      if(!groups.has(groupKey))groups.set(groupKey,{category:row.category,title:row.title,events:[]});
      groups.get(groupKey).events.push(row);
    };
    const clauses=[],params=[user];
    if(category){clauses.push('e.category=?');params.push(category);}
    if(target){clauses.push('e.title_key=?');params.push(target);}
    const rows=this.db.prepare(`SELECT e.*,json_extract(r.assets,'$[0].id') asset_id,json_extract(r.assets,'$[0].mime_type') mime
      FROM collection_events e LEFT JOIN records r ON r.id=e.record_id AND r.user_id=e.user_id
      WHERE e.user_id=? AND ${visible} ${clauses.map(c=>'AND '+c).join(' ')} ORDER BY e.occurred_at DESC,e.rowid DESC`);
    for(const row of rows.iterate(...params))add(row);
    // Project existing organizer entries into the same timeline. Corrections
    // remain in the original Library workflow. Never migrate or duplicate them.
    if(!category||defaults.some(t=>t.id===category)){
      const legacy=this.db.prepare(`SELECT e.*,n.id legacy_id,n.type category,n.name,n.qualifier FROM library_entries e
        JOIN library_links l ON l.entry_id=e.id AND l.user_id=e.user_id AND l.role='primary'
        JOIN library_entities n ON n.id=l.entity_id AND n.user_id=e.user_id
        JOIN records r ON r.user_id=e.user_id AND r.id=e.record_id AND r.version=e.version
        WHERE e.user_id=? AND ${visible} ORDER BY e.occurred_at DESC`);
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
      actor:row.actor,revision:row.revision,occurred_at:row.occurred_at,
      ...(row.legacy_id?{legacy_id:row.legacy_id}:{}),
      ...(row.template?{template:row.template}:{}),
      ...(row.record_id?{source:{record_id:row.record_id,version:row.version,...(row.quote?{quote:row.quote}:{})}}:{}),
      ...(row.mime?.startsWith('image/')?{image_id:row.asset_id}:{})
    });
    const counts=new Map(),matches=[];
    for(const group of groups.values()){
      counts.set(group.category,(counts.get(group.category)||0)+1);
      if(search&&!normalize(group.title).includes(search)&&!group.events.some(e=>normalize(e.summary+' '+e.fields).includes(search)))continue;
      group.events.sort((a,b)=>b.occurred_at.localeCompare(a.occurred_at));
      matches.push(group);
    }
    matches.sort((a,b)=>b.events[0].occurred_at.localeCompare(a.events[0].occurred_at)||a.title.localeCompare(b.title));
    const list=title?matches[0]?.events||[]:matches;
    const items=[];
    let bytes=0;
    for(const item of list.slice(offset,offset+limit)){
      const data=title?project(item):{...project(item.events[0]),count:item.events.length};
      bytes+=Buffer.byteLength(json(data));
      if(actor!=='owner'&&items.length&&bytes>22000)break;
      items.push(data);
    }
    return {items,total:list.length,next_offset:offset+items.length<list.length?offset+items.length:null,
      ...(!title?{categories:types.map(t=>({id:t.id,name:t.name,layout:t.layout,builtin:t.builtin,revision:t.revision,
        count:counts.get(t.id)||0,...(actor==='owner'?{template:t.template,fields:t.fields}:{} )}))}:{}),
      ...(actor==='owner'?{settings:this.settings(user)}:{})};
  }
}
