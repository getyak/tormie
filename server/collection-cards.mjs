import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {fail} from './store.mjs';
import {filmStatus,artwork,collectionTools} from '../packages/knowledge/collection-tools.mjs';
const id=z.string().uuid();
const profile=z.strictObject({
  title:z.string().trim().min(1).max(160),
  summary:z.string().trim().max(1000),
  fields:z.record(z.string(),z.unknown())
});
const cardID=z.strictObject({card_id:id,expected_revision:z.number().int().positive().optional()});
const save=cardID.extend({profile});
const putTool=collectionTools.find(tool=>tool.action==='put');
const copy=value=>JSON.parse(JSON.stringify(value));
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const missing=()=>fail(404,'collection_card_missing','This collection card is unavailable.');
const changed=()=>fail(409,'collection_changed','This entry changed. Reload it before saving.');
const invalid=()=>fail(400,'invalid_collection_card','Check the entry fields before saving.');

function cleanFields(category,fields){
  if(category==='film'){
    if(fields.status!==undefined&&!filmStatus.options.includes(fields.status))invalid();
    if(fields.artwork!==undefined&&fields.artwork!==''&&!artwork.options.includes(fields.artwork))invalid();
    if(fields.stars!==undefined&&(!Number.isInteger(fields.stars)||fields.stars<1||fields.stars>5))invalid();
  }
  return fields;
}
function cleanProfile(card,input){
  const fields=cleanFields(card.category.id,input.fields||{});
  let summary=input.summary.trim();
  if(card.category.id==='film'||card.category.id==='book'){
    const impression=typeof fields.impression==='string'?fields.impression.trim():'';
    const status=typeof fields.status==='string'?fields.status.trim():'';
    summary=impression||status||summary||input.title;
  }
  if(!summary)invalid();
  return {title:input.title,summary,fields};
}

export class CollectionCards {
  constructor(collections){
    this.collections=collections;
    this.db=collections.db;
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS collection_cards(
        id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
        data TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS collection_card_message ON collection_cards(user_id,message_id);
    `);
  }
  schemaFor(user,typeID){
    const type=this.collections.types(user).find(item=>item.id===typeID);
    if(!type)return null;
    return {category:{id:type.id,name:type.name,layout:type.layout},
      schema:type.fields.map(field=>({key:field.key,label:field.label,type:field.type,required:Boolean(field.required)})),
      template:type.template||''};
  }
  snapshotEntry(user,entry){
    const shape=this.schemaFor(user,entry.category);
    if(!shape)return null;
    return {state:'saved',...shape,
      target:{id:entry.id,revision:entry.revision,title:entry.title},
      profile:{title:entry.title,summary:entry.summary,fields:copy(entry.fields)},
      occurred_at:entry.occurred_at,
      ...(entry.source?{source:entry.source}:{})};
  }
  snapshot(user,entryID){
    const entry=this.collections.entry(user,entryID);
    return entry&&entry.category!=='person'?this.snapshotEntry(user,entry):null;
  }
  // Capture one editable card per collection entry for this run. The entry is
  // already saved; the card offers correction, undo and a quiet receipt.
  draft(user,state,{id:entryID,created=true,previous=null}={}){
    const entry=this.collections.entry(user,entryID);
    if(!entry||entry.category==='person')return null;
    const snapshot=this.snapshotEntry(user,entry);
    if(!snapshot||Buffer.byteLength(JSON.stringify(snapshot))>32000)return null;
    const cards=state.collection_drafts??=[];
    const prior=cards.findIndex(card=>card.target?.id===entryID);
    const next={id:prior>=0?cards[prior].id:randomUUID(),...snapshot,
      previous:prior>=0?cards[prior].previous:created?null:previous&&previous.title?copy(previous):null};
    if(prior>=0)cards[prior]=next;
    else{cards.push(next);if(cards.length>8)cards.shift();}
    return next;
  }
  attach(user,message,drafts){
    for(const card of drafts||[])
      this.db.prepare('INSERT INTO collection_cards VALUES(?,?,?,?)').run(card.id,user,message,JSON.stringify(card));
  }
  refresh(user,card){
    if(card.state!=='saved'||!card.target?.id)return card;
    if(card.source?.record_id&&this.collections.library.isExcluded(user,card.source.record_id))return null;
    const entry=this.collections.entry(user,card.target.id);
    if(!entry||entry.category!==card.category?.id)return null;
    if(entry.revision<=card.target.revision)return card;
    const snapshot=this.snapshotEntry(user,entry);
    return snapshot?{...card,...snapshot,previous:null}:null;
  }
  cards(user,message){
    return this.db.prepare('SELECT data FROM collection_cards WHERE user_id=? AND message_id=? ORDER BY rowid')
      .all(user,message).map(row=>this.refresh(user,JSON.parse(row.data))).filter(Boolean);
  }
  recent(user,conversationId,limit=3){
    return this.db.prepare(`SELECT cc.data FROM collection_cards cc
      JOIN messages m ON m.id=cc.message_id AND m.user_id=cc.user_id
      WHERE cc.user_id=? AND m.conversation_id=? AND m.role='assistant'
      ORDER BY cc.rowid DESC LIMIT ?`).all(user,conversationId,limit).map(row=>this.refresh(user,JSON.parse(row.data))).filter(Boolean);
  }
  update(user,cardID,card){
    this.db.prepare('UPDATE collection_cards SET data=? WHERE user_id=? AND id=?').run(JSON.stringify(card),user,cardID);
    return card;
  }
  decide(user,action,value,key){
    if(!['save','dismiss','undo','refresh'].includes(action))fail(400,'invalid_collection_card','Choose a card action.');
    const parsed=(action==='save'?save:cardID).safeParse(value);
    if(!parsed.success)invalid();
    const input=parsed.data;
    return this.collections.library.store.receipt(user,'collection-card:'+action,key,input,()=>{
      const row=this.db.prepare('SELECT * FROM collection_cards WHERE user_id=? AND id=?').get(user,input.card_id);
      if(!row)missing();
      const card=this.refresh(user,JSON.parse(row.data));
      if(!card)missing();
      if(!['refresh','dismiss'].includes(action)&&input.expected_revision!==card.target?.revision)changed();
      if(card.state==='dismissed'&&action==='dismiss')return card;
      if(action==='dismiss'){
        const receipt={id:card.id,state:'dismissed',...(!card.category?.id?{}:{category:{id:card.category.id,name:card.category.name||''}}),
          title:card.profile?.title||card.target?.title||''};
        return this.update(user,card.id,receipt);
      }
      if(card.state==='dismissed')fail(409,'collection_card_changed','This card was dismissed.');
      const entry=this.collections.entry(user,card.target.id);
      if(!entry){this.db.prepare('DELETE FROM collection_cards WHERE user_id=? AND id=?').run(user,card.id);missing();}
      if(action==='refresh'){
        const snapshot=this.snapshotEntry(user,entry);
        if(!snapshot)missing();
        const next={...card,...snapshot,previous:null};
        return this.update(user,card.id,next);
      }
      if(entry.revision!==card.target.revision)changed();
      if(action==='save'){
        const next=cleanProfile(card,input.profile);
        if(same({title:entry.title,summary:entry.summary,fields:entry.fields},next))return card;
        if(entry.category!=='film'&&entry.category!=='book'&&!next.summary)invalid();
        const put=putTool.input.safeParse({category:card.category.id,title:next.title,id:entry.id,
          expected_revision:card.target.revision,summary:next.summary,fields_json:JSON.stringify(next.fields)});
        if(!put.success)invalid();
        const result=this.collections.write(user,'put',put.data,'owner');
        const old={title:entry.title,summary:entry.summary,fields:copy(entry.fields)};
        const updated={...card,state:'saved',target:{id:entry.id,revision:result.revision,title:next.title},
          profile:next,previous:old};
        return this.update(user,card.id,updated);
      }
      if(action==='undo'){
        if(!card.previous)return card;
        const put=putTool.input.safeParse({category:card.category.id,title:card.previous.title,id:entry.id,
          expected_revision:card.target.revision,summary:card.previous.summary,fields_json:JSON.stringify(card.previous.fields)});
        if(!put.success)invalid();
        const result=this.collections.write(user,'put',put.data,'owner');
        const restored={...card,state:'saved',target:{id:entry.id,revision:result.revision,title:card.previous.title},
          profile:copy(card.previous),previous:null};
        return this.update(user,card.id,restored);
      }
      fail(400,'invalid_collection_card','Choose a card action.');
    });
  }
}
