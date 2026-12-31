import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {fail} from './store.mjs';
import {privateMaterial} from './personal-memory-tools.mjs';
const uuid=z.string().uuid();
const proposal=z.strictObject({value:z.string().trim().min(1).max(500),section:z.enum(['now','ongoing']),scope:z.string().trim().max(80).optional(),until:z.string().datetime({offset:true}).optional()});
const save=z.strictObject({card_id:uuid,profile:proposal});
const cardID=z.strictObject({card_id:uuid});
const missing=()=>fail(404,'memory_card_missing','This Memory card is unavailable.');
const changed=()=>fail(409,'memory_card_changed','This Memory card changed. Refresh before saving.');
function normalize(input){
 const value=input.value.trim(),scope=input.scope?.trim()||undefined;
 if(privateMaterial(value))return {error:'Leave private contact details, keys and links out of Memory.'};
 if(scope&&(privateMaterial(scope)||/[\r\n<>]/u.test(scope)))return {error:'Choose a short scope without private details or markup.'};
 let until;
 if(input.until){
  if(input.section==='ongoing')return {error:'Give a current item a future end date only.'};
  const time=Date.parse(input.until);
  if(!Number.isFinite(time)||time<=Date.now())return {error:'Choose a future end date for a current Memory.'};
  until=new Date(time).toISOString();
 }
 return {profile:{value,section:input.section,...(scope?{scope}:{}),...(until?{until}:{})}};
}
export const memoryCardTools=[{name:'tormie_personal_memory_propose',input:proposal,
 description:'Only when the owner explicitly asks you to remember something or keep a preference for later. Draft one account-level Memory for review in an editable card. Nothing is saved until the owner confirms. Use a concise first-person statement in the owner’s language. section ongoing is for a durable preference, practice or constraint; now is for a current focus or time-boxed commitment. Supply until only for now with an explicit calendar end date, as ISO 8601 with offset. Omit unknown details. Never store contacts, phone numbers, emails, links, keys or health details. Describe a pending card as awaiting review; never claim it is saved.'}];
export class PersonalMemoryCards{
 constructor(memory){
  this.memory=memory;this.db=memory.db;
  this.db.exec(`CREATE TABLE IF NOT EXISTS personal_memory_cards(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,data TEXT NOT NULL);CREATE INDEX IF NOT EXISTS personal_memory_card_message ON personal_memory_cards(user_id,message_id);`);
 }
 propose(user,state,args){
  const parsed=proposal.safeParse(args);
  if(!parsed.success)return {error:'Check the Memory card fields.'};
  const cleaned=normalize(parsed.data);
  if(cleaned.error)return {error:cleaned.error};
  const cards=state.memory_drafts??=[];
  const card={id:randomUUID(),state:'pending',profile:cleaned.profile,previous:null,target:null};
  const prior=cards.findIndex(item=>item.profile?.value===card.profile.value&&item.profile?.section===card.profile.section);
  if(prior>=0)cards[prior]=card;else cards.push(card);
  if(cards.length>4)cards.shift();
  return {status:'pending_owner_review',message:'An editable Memory card will appear with your reply. Nothing is saved yet. Invite the owner to review it.'};
 }
 attach(user,message,drafts){for(const card of drafts||[])this.db.prepare('INSERT INTO personal_memory_cards VALUES(?,?,?,?)').run(card.id,user,message,JSON.stringify(card));}
 refresh(user,card){
  if(card.state!=='saved'||!card.target?.id)return card;
  const current=this.current(user,card.target.id);
  if(!current)return {id:card.id,state:'dismissed'};
  if(current.revision<=card.target.revision)return card;
  return {...card,profile:{value:current.value,section:current.section,...(current.scope?{scope:current.scope}:{}),...(current.until?{until:current.until}:{})},target:{id:current.id,revision:current.revision},previous:null};
 }
 cards(user,message){return this.db.prepare('SELECT data FROM personal_memory_cards WHERE user_id=? AND message_id=? ORDER BY rowid').all(user,message).map(row=>this.refresh(user,JSON.parse(row.data)));}
 recent(user,conversationId,limit=3){
  return this.db.prepare(`SELECT mc.data FROM personal_memory_cards mc
    JOIN messages m ON m.id=mc.message_id AND m.user_id=mc.user_id
    WHERE mc.user_id=? AND m.conversation_id=? AND m.role='assistant'
    ORDER BY mc.rowid DESC LIMIT ?`).all(user,conversationId,limit).map(row=>this.refresh(user,JSON.parse(row.data)));
 }
 update(user,card){this.db.prepare('UPDATE personal_memory_cards SET data=? WHERE user_id=? AND id=?').run(JSON.stringify(card),user,card.id);return card;}
 current(user,id){return this.db.prepare("SELECT id,revision,value,section,scope,until FROM personal_items WHERE user_id=? AND id=? AND status='active'").get(user,id);}
 decide(user,action,value,key){
  if(!['save','dismiss','undo'].includes(action))fail(400,'invalid_memory_card','Choose a Memory card action.');
  const parsed=(action==='save'?save:cardID).safeParse(value);
  if(!parsed.success)fail(400,'invalid_memory_card','Check the selected Memory.');
  const input=parsed.data;
  return this.memory.store.receipt(user,'personal-memory-card:'+action,key,input,()=>{
   const row=this.db.prepare('SELECT * FROM personal_memory_cards WHERE user_id=? AND id=?').get(user,input.card_id);
   if(!row)missing();
   const card=JSON.parse(row.data);
   if(action==='dismiss'){
    if(card.state==='dismissed')return card;
    if(card.state!=='pending')changed();
    return this.update(user,{id:card.id,state:'dismissed'});
   }
   if(action==='save'){
    if(!['pending','saved'].includes(card.state))changed();
    const cleaned=normalize(input.profile);
    if(cleaned.error)fail(400,'invalid_memory',cleaned.error);
    const profile=cleaned.profile;
    if(card.state==='pending'){
     this.memory.edit(user,{action:'save',...profile});
     const saved=this.db.prepare("SELECT id,revision FROM personal_items WHERE user_id=? AND status='active' AND value=? AND section=? AND COALESCE(scope,'')=? AND COALESCE(until,'')=? ORDER BY updated DESC,rowid DESC LIMIT 1").get(user,profile.value,profile.section,profile.scope||'',profile.until||'');
     if(!saved)missing();
     return this.update(user,{...card,state:'saved',profile,target:{id:saved.id,revision:saved.revision},previous:null});
    }
    const current=this.current(user,card.target.id);
    if(!current||current.revision!==card.target.revision)fail(409,'memory_changed','Memory changed. Reload it before saving.');
    this.memory.edit(user,{action:'save',id:current.id,revision:current.revision,...profile});
    return this.update(user,{...card,state:'saved',profile,target:{id:current.id,revision:current.revision+1},previous:card.profile});
   }
   if(card.state!=='saved'||!card.previous)fail(409,'memory_unchanged','There is no earlier Memory version to restore.');
   const current=this.current(user,card.target.id);
   if(!current||current.revision!==card.target.revision)fail(409,'memory_changed','Memory changed. Reload it before restoring.');
   const previous=card.previous;
   this.memory.edit(user,{action:'save',id:current.id,revision:current.revision,...previous});
   return this.update(user,{...card,state:'saved',profile:previous,target:{id:current.id,revision:current.revision+1},previous:null});
  });
 }
}
