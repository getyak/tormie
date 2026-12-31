import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { noteFilterTerms } from '../apps/web/note-filter-terms.mjs';
import { aliasQueryPlan, conceptQuery, matchConceptLayer } from './card-search.mjs';
import { fail, sha } from './store.mjs';

const blocks = z.array(z.strictObject({
  type:z.enum(['heading','text','detail','check','bar']),
  text:z.string().min(1), label:z.string().optional(), checked:z.boolean().optional(),
  value:z.number().finite().nonnegative().optional()
}).refine(b => (b.type!=='detail'||b.label?.trim()) && (b.type!=='bar'||b.value!==undefined))).min(1);
const invalid = message => fail(400,'invalid_page',message);
const columns = 'id,revision,title,format,pinned,deleted,updated_at,actor';
const summary = row => ({...row,pinned:!!row.pinned,deleted:!!row.deleted});
const paginate = (rows,offset,limit) => ({
  items:rows.slice(0,limit).map(summary), next_offset:rows.length>limit?offset+limit:null
});

// Existing edit grants include recoverable Trash. Create-only grants expose
// no existing page, history, or metadata, even after a successful create.
export function pageAllowed(mode,action){
  if(mode==='off'||!mode)return false;
  if(mode==='create')return action==='create';
  if(['list','read','history'].includes(action))return ['read','write','edit'].includes(mode);
  if(action==='delete'||action==='monthly')return mode==='edit';
  return mode==='write'||mode==='edit';
}

const pageEntities = {'&amp;':'&','&lt;':'<','&gt;':'>','&quot;':'"','&#39;':"'",'&nbsp;':' '};
function searchablePageText(format, content) {
  const raw = String(content ?? '');
  if (format === 'blocks') {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed.map(block => [block?.text, block?.label].filter(value => typeof value === 'string').join(' ')).join('\n');
    } catch { /* fall through to raw content */ }
  }
  return raw.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/giu, ' ')
    .replace(/<[^>]+>/gu, ' ')
    .replace(/&(?:amp|lt|gt|quot|#39|nbsp);/giu, value => pageEntities[value.toLowerCase()] ?? ' ')
    .replace(/\s+/gu, ' ').trim();
}
function pageExcerpt(text, terms, limit = 160) {
  const folded = text.toLowerCase();
  let earliest = -1;
  for (const term of terms) {
    const index = folded.indexOf(term);
    if (index >= 0 && (earliest < 0 || index < earliest)) earliest = index;
  }
  if (earliest < 0) return null;
  const chars = [...text], prefix = [...text.slice(0, earliest)].length;
  const start = Math.max(0, prefix - 40), end = Math.min(chars.length, start + limit);
  return chars.slice(start, end).join('');
}

export class LibraryPages {
  constructor(store) {
    this.store=store;
    this.db=store.db;
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS library_page_access (
        user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, mode TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS agent_page_grants (
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,agent_id TEXT NOT NULL,
        mode TEXT NOT NULL,generation INTEGER NOT NULL,PRIMARY KEY(user_id,agent_id));
      CREATE TABLE IF NOT EXISTS library_page_versions (
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        id TEXT NOT NULL, revision INTEGER NOT NULL, title TEXT NOT NULL, format TEXT NOT NULL,
        content TEXT NOT NULL, pinned INTEGER NOT NULL, deleted INTEGER NOT NULL,
        updated_at TEXT NOT NULL, actor TEXT NOT NULL, PRIMARY KEY(user_id,id,revision));
      CREATE TABLE IF NOT EXISTS library_page_state (
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        id TEXT NOT NULL, state_revision INTEGER NOT NULL, state_json TEXT NOT NULL, PRIMARY KEY(user_id,id));
      CREATE TABLE IF NOT EXISTS library_page_heads (
        user_id TEXT NOT NULL, id TEXT NOT NULL, revision INTEGER NOT NULL, PRIMARY KEY(user_id,id),
        FOREIGN KEY(user_id,id,revision) REFERENCES library_page_versions(user_id,id,revision) ON DELETE CASCADE);
      CREATE TABLE IF NOT EXISTS library_page_views (
        user_id TEXT NOT NULL, id TEXT NOT NULL, viewed_at TEXT NOT NULL, PRIMARY KEY(user_id,id),
        FOREIGN KEY(user_id,id) REFERENCES library_page_heads(user_id,id) ON DELETE CASCADE);
      CREATE TABLE IF NOT EXISTS library_page_messages (
        user_id TEXT NOT NULL, message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
        id TEXT NOT NULL, revision INTEGER NOT NULL, PRIMARY KEY(user_id,message_id,id),
        FOREIGN KEY(user_id,id,revision) REFERENCES library_page_versions(user_id,id,revision) ON DELETE CASCADE);
    `);
  }
  attach(user,message,actions){
    if(!actions?.length)return;
    const save=this.db.prepare('INSERT OR REPLACE INTO library_page_messages VALUES(?,?,?,?)');
    for(const {name,id,revision} of actions){
      if(['tormie_page_create','tormie_page_update','tormie_page_restore','tormie_page_rollback','tormie_page_monthly'].includes(name))
        save.run(user,message,id,revision);
    }
  }
  attachments(user,message){
    return this.db.prepare(`SELECT v.id,v.revision,v.title,v.format,h.deleted,
      EXISTS (SELECT 1 FROM agent_tasks t WHERE t.user_id=m.user_id AND json_extract(t.body,'$.page_id')=m.id
        AND NOT coalesce(json_extract(t.body,'$.archived'),0)) AS monthly
      FROM library_page_messages m JOIN library_page_versions v USING(user_id,id,revision)
      JOIN library_page_heads p USING(user_id,id)
      JOIN library_page_versions h ON h.user_id=p.user_id AND h.id=p.id AND h.revision=p.revision
      WHERE m.user_id=? AND m.message_id=? ORDER BY m.rowid`).all(user,message);
  }
  grant(user,agent='tormie'){
    const saved=this.db.prepare('SELECT mode,generation FROM agent_page_grants WHERE user_id=? AND agent_id=?').get(user,agent);
    if(saved)return saved;
    const legacy=agent==='tormie'&&this.db.prepare('SELECT mode FROM library_page_access WHERE user_id=?').get(user);
    return {mode:legacy?.mode??(this.store.hasAgentDefaults?.(user)?'edit':'off'),generation:0};
  }
  access(user,mode,agent='tormie'){
    const current=this.grant(user,agent);
    if(mode===undefined||mode===current.mode)return current.mode;
    if(!['off','create','read','write','edit'].includes(mode))invalid('Choose a valid Space permission.');
    return this.store.transaction(()=>{
      if(agent==='tormie'){
        if(mode!=='edit'&&this.store.taskInbox)this.pauseMonthly(user);
        this.db.prepare('INSERT OR REPLACE INTO library_page_access VALUES(?,?)').run(user,mode);
      }
      this.db.prepare(`INSERT INTO agent_page_grants VALUES(?,?,?,1)
        ON CONFLICT(user_id,agent_id) DO UPDATE SET mode=excluded.mode,generation=generation+1`).run(user,agent,mode);
      return mode;
    });
  }
  allows(user,input,action){
    const live=this.grant(user,input.agent_id);
    return (input.page_generation===undefined||input.page_generation===live.generation)&&
      pageAllowed(input.page_access,action)&&pageAllowed(live.mode,action);
  }
  pauseMonthly(user,id=null){
    this.db.prepare(`UPDATE agent_tasks SET enabled=0,version=version+1,next_run_at=NULL
      WHERE user_id=? AND enabled=1 AND json_extract(body,'$.trigger')='space.monthly'
      AND (? IS NULL OR json_extract(body,'$.page_id')=?)`).run(user,id,id);
    this.db.prepare(`DELETE FROM agent_task_inbox WHERE user_id=? AND task_id IN
      (SELECT id FROM agent_tasks WHERE user_id=? AND enabled=0 AND json_extract(body,'$.trigger')='space.monthly')`).run(user,user);
  }
  state(user,id) {
    return this.db.prepare('SELECT state_revision,state_json FROM library_page_state WHERE user_id=? AND id=?').get(user,id)
      ?? {state_revision:0,state_json:'{}'};
  }
  get(user,id,revision) {
    const row=this.db.prepare('SELECT '+columns+',content FROM library_page_versions WHERE user_id=? AND id=? AND revision=COALESCE(?,(SELECT revision FROM library_page_heads WHERE user_id=? AND id=?))')
      .get(user,id,revision??null,user,id);
    if(!row)fail(404,'page_not_found','Page or version not found.');
    return row;
  }
  execute(user,tool,args,{key,actor='owner',full=false,view=false,recent=false,remoteReceipt=false}={}) {
    const parsed=tool.input.safeParse(args);
    if(!parsed.success)invalid('Check the page fields and try again.');
    const input=parsed.data, {action}=tool;
    const {id,offset=0,limit=10}=input;
    if(action==='list'){
      const primary = input.query ? [...new Set(noteFilterTerms(input.query))] : [];
      const library=this.library??this.store.library;
      const directory=input.query&&library?.contacts&&library.collections?.settings?.(user)?.mode!=='off'?library.contacts.identities(user):[];
      const aliasPlan=input.query&&directory.length?aliasQueryPlan(input.query,directory):null;
      const alternate=aliasPlan?.query?[...new Set(noteFilterTerms(aliasPlan.query))]:[];
      const groups=[primary,...(alternate.length?[alternate]:[])].filter(group=>group.length);
      const parameters=groups.flat();
      const matchSql=groups.length?' AND ('+groups.map(group=>'('+group.map(()=>'instr(lower(h.title || char(10) || h.content), ?)>0').join(' AND ')+')').join(' OR ')+')':'';
      const matchesGroup=(row,group)=>group.length&&group.every(term=>String(row.title??'').toLowerCase().includes(term)||String(row.content??'').toLowerCase().includes(term));
      const concept = input.query ? conceptQuery(input.query) : null;
      let conceptMatches = new Map();
      const conceptRows = rows => {
        conceptMatches = new Map();
        const matched = [];
        for (const row of rows) {
          const match = matchConceptLayer([row.title ?? '', searchablePageText(row.format, row.content)].join('\n'), [], concept);
          if (!match) continue;
          conceptMatches.set(row.id, match); matched.push(row);
        }
        return matched;
      };
      const present = rows => rows.map(row => {
        const { content, ...meta } = row;
        const conceptMatch = conceptMatches.get(row.id);
        if (conceptMatch) {
          const term = String(conceptMatch.matches?.[0]?.matched_text ?? conceptMatch.matches?.[0]?.query ?? '').toLowerCase();
          const excerpt = term ? pageExcerpt(searchablePageText(meta.format, content), [term]) : null;
          return { ...meta, match_kind: 'concept', ...(excerpt ? { match_excerpt: excerpt } : {}) };
        }
        if (!groups.length) return meta;
        const active=groups.find(group=>matchesGroup(row,group))??groups[0];
        const titleHit = active.every(term => String(meta.title ?? '').toLowerCase().includes(term));
        const excerpt = titleHit ? null : pageExcerpt(searchablePageText(meta.format, content), active);
        return excerpt ? { ...meta, match_excerpt: excerpt } : meta;
      });
      if(recent && !input.trash){
        let rows=this.db.prepare(`SELECT h.id,h.revision,h.title,h.format,h.pinned,h.deleted,h.updated_at,h.actor,
            h.content,first.updated_at AS created_at,seen.viewed_at
          FROM library_page_heads p JOIN library_page_versions h USING(user_id,id,revision)
          JOIN library_page_versions first ON first.user_id=p.user_id AND first.id=p.id AND first.revision=1
          LEFT JOIN library_page_views seen ON seen.user_id=p.user_id AND seen.id=p.id
          WHERE p.user_id=? AND h.deleted=0${matchSql}
          ORDER BY h.pinned DESC, coalesce(seen.viewed_at,first.updated_at) DESC, seen.rowid DESC, first.rowid DESC
          LIMIT ? OFFSET ?`).all(user,...parameters,limit+1,offset);
        if (!rows.length && concept) {
          const all=this.db.prepare(`SELECT h.id,h.revision,h.title,h.format,h.pinned,h.deleted,h.updated_at,h.actor,
              h.content,first.updated_at AS created_at,seen.viewed_at
            FROM library_page_heads p JOIN library_page_versions h USING(user_id,id,revision)
            JOIN library_page_versions first ON first.user_id=p.user_id AND first.id=p.id AND first.revision=1
            LEFT JOIN library_page_views seen ON seen.user_id=p.user_id AND seen.id=p.id
            WHERE p.user_id=? AND h.deleted=0
            ORDER BY h.pinned DESC, coalesce(seen.viewed_at,first.updated_at) DESC, seen.rowid DESC, first.rowid DESC`).all(user);
          rows=conceptRows(all).slice(offset,offset+limit+1);
        }
        return paginate(present(rows),offset,limit);
      }
      const selected=columns.split(',').map(column=>'h.'+column).join(',');
      let rows=this.db.prepare(`SELECT ${selected},h.content FROM library_page_heads p JOIN library_page_versions h USING(user_id,id,revision)
        WHERE h.user_id=? AND h.deleted=?${matchSql}
        ORDER BY h.pinned DESC,h.updated_at DESC,h.id LIMIT ? OFFSET ?`).all(user,Number(!!input.trash),...parameters,limit+1,offset);
      if (!rows.length && concept) {
        const all=this.db.prepare(`SELECT ${selected},h.content FROM library_page_heads p JOIN library_page_versions h USING(user_id,id,revision)
          WHERE h.user_id=? AND h.deleted=? ORDER BY h.pinned DESC,h.updated_at DESC,h.id`).all(user,Number(!!input.trash));
        rows=conceptRows(all).slice(offset,offset+limit+1);
      }
      return paginate(present(rows),offset,limit);
    }
    if(action==='history'){
      this.get(user,id);
      return paginate(this.db.prepare(`SELECT ${columns} FROM library_page_versions WHERE user_id=? AND id=? ORDER BY revision DESC LIMIT ? OFFSET ?`).all(user,id,limit+1,offset),offset,limit);
    }
    if(action==='read'){
      if(input.length===0 && input.revision!==undefined)invalid('Use a positive length to read a historical version.');
      if(input.length===0 && !full){
        const head=this.db.prepare(`SELECT ${columns} FROM library_page_heads JOIN library_page_versions USING(user_id,id,revision)
          WHERE user_id=? AND id=?`).get(user,id);
        if(!head)fail(404,'page_not_found','Page not found.');
        return {...summary(head),...this.state(user,id)};
      }
      const row=summary(this.get(user,id,input.revision));
      if(view && full && input.revision===undefined && !row.deleted)
        this.db.prepare('INSERT OR REPLACE INTO library_page_views VALUES(?,?,?)').run(user,id,new Date().toISOString());
      if(input.revision===undefined)Object.assign(row,this.state(user,id));
      if(full)return {...row,reviewed:row.format==='html' && !!this.scriptHashes?.has(sha(row.content))};
      const chars=Array.from(row.content),end=offset+(input.length??1200);
      return {...row,content:chars.slice(offset,end).join(''),offset,next_offset:chars.length>end?end:null};
    }
    const write=()=>{
      let page;
      if(action==='create'){
        page={id:randomUUID(),revision:0,pinned:0,deleted:0,...input};
      }else{
        page=this.get(user,id);
        if(page.revision!==input.expected_revision)fail(409,'stale_page','Page changed. Reopen the latest version before editing.');
        if(!!page.deleted!==(action==='restore'))fail(409,'page_state','Check whether this page is in Trash.');
        if(action==='state'){
          const current=this.state(user,id);
          if(input.expected_state_revision!==current.state_revision)fail(409,'stale_state','Page data changed. Read the latest state before saving.');
          let parsed;
          try{parsed=JSON.parse(input.state_json);}catch{invalid('Use JSON for the page data.');}
          if(!parsed || Array.isArray(parsed) || typeof parsed!=='object' || Buffer.byteLength(input.state_json)>2048)invalid('Use a JSON object up to 2 KiB.');
          const state_revision=current.state_revision+1;
          this.db.prepare('INSERT OR REPLACE INTO library_page_state VALUES(?,?,?,?)').run(user,id,state_revision,input.state_json);
          return {id,revision:page.revision,state_revision};
        }
        if(action==='delete'||action==='restore')page.deleted=Number(action==='delete');
        else if(action==='rollback'){
          const old=this.get(user,id,input.revision);
          Object.assign(page,{title:old.title,format:old.format,content:old.content});
        }else if(action==='update'){
          if(input.format&&!input.content)invalid('Supply new content when changing format.');
          if(input.content!==undefined && input.find!==undefined || (input.find===undefined)!==(input.replacement===undefined))invalid('Use either content or a find and replacement pair.');
          if(input.find!==undefined){
            const i=page.content.indexOf(input.find);
            if(i<0||page.content.indexOf(input.find,i+1)>=0)fail(409,'page_match','The text must match exactly once.');
            page.content=page.content.replace(input.find,()=>input.replacement);
          }
          if(Object.keys(input).length===2)invalid('Specify what to change.');
          for(const field of ['title','content','format'])if(input[field]!==undefined)page[field]=input[field];
          if(input.pinned!==undefined)page.pinned=Number(input.pinned);
        }else invalid('Unknown page action.');
      }
      if(!page.content.trim()||page.content.length>2_000_000)invalid('Choose a nonempty page up to two million characters.');
      if(page.format==='blocks'){
        let value;
        try{value=JSON.parse(page.content);}catch{invalid('Use a valid JSON array of blocks.');}
        const parsedBlocks=blocks.safeParse(value);
        if(!parsedBlocks.success){
          const index=parsedBlocks.error.issues[0].path[0];
          const where=Number.isInteger(index)?'Check block '+(index+1)+'.':'Use a nonempty array.';
          invalid(where+' Every block needs text and type (heading, text, check, detail or bar). Only checked (boolean), label (required for detail) and value (nonnegative number required for bar) are also allowed.');
        }
      }
      if(action==='delete'&&this.store.taskInbox)this.pauseMonthly(user,id);
      page.revision++;
      page.updated_at=new Date().toISOString();
      page.actor=actor;
      this.db.prepare('INSERT INTO library_page_versions VALUES(?,?,?,?,?,?,?,?,?,?)')
        .run(user,page.id,page.revision,page.title,page.format,page.content,page.pinned,page.deleted,page.updated_at,actor);
      this.db.prepare('INSERT INTO library_page_heads VALUES(?,?,?) ON CONFLICT(user_id,id) DO UPDATE SET revision=excluded.revision').run(user,page.id,page.revision);
      const {content,...metadata}=page;
      return summary(metadata);
    };
    // The monthly job's lease and the assistant message commit in the same transaction.
    if(actor==='schedule'&&action==='update'&&this.db.isTransaction)return write();
    // Remote calls commit their unique call receipt and page revision together.
    if(remoteReceipt&&this.db.isTransaction&&actor.startsWith('agent:'))return write();
    return this.store.receipt(user,'pages:'+actor+':'+action,key,input,write);
  }
}
