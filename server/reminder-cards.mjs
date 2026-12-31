import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {recordTextLayer} from './record-text.mjs';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const input=z.strictObject({record_id:z.string().regex(uuid),version:z.number().int().min(1).optional(),at:z.string().trim().min(1).max(64).optional()});
export const reminderCardTools=[{name:'tormie_reminder_propose',input,
 description:'Propose a local reminder for an exact saved note version. Use only when the owner asks to be reminded about a note. Nothing is scheduled until the owner chooses a time and saves the card below the reply.'}];
const excerptOf=value=>[...String(value||'').replace(/\s+/g,' ').trim()].slice(0,280).join('');
export class ReminderCards{
 constructor(store){this.store=store;this.db=store.db;this.db.exec(`CREATE TABLE IF NOT EXISTS reminder_cards(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,data TEXT NOT NULL);CREATE INDEX IF NOT EXISTS reminder_card_message ON reminder_cards(user_id,message_id);`);}
 propose(user,state,args,scope,excludedSources=[]){
  const parsed=input.safeParse(args??{});
  if(!parsed.success)return {error:'Check the reminder fields. Include the saved note ID and an optional future ISO time.'};
  if(scope?.kind!=='library' && !scope?.refs?.some(ref=>ref.record_id===parsed.data.record_id&&ref.version===parsed.data.version))
   return {error:'Choose a saved note version in the current selection.'};
  if(excludedSources.some(ref=>ref.record_id===parsed.data.record_id&&(!parsed.data.version||ref.version===parsed.data.version)))
   return {error:'Choose a saved note version in the current discussion.'};
  let resolved;
  try{resolved=this.store.readAgentSourceRevision(user,parsed.data.record_id,parsed.data.version);}
  catch(error){return {error:error.message||'Choose an available saved note version.'};}
  let at;
  if(parsed.data.at!==undefined){
   const when=Date.parse(parsed.data.at);
   if(!Number.isFinite(when)||when<=Date.now())return {error:'Choose a future reminder time or omit at so the owner can choose one.'};
   at=new Date(when).toISOString();
  }
  const reference=resolved.reference;
  const excerpt=excerptOf(recordTextLayer(resolved.original,reference.coordinate)?.text??resolved.original.text);
  const card={id:randomUUID(),state:'proposed',
   source:{record_id:reference.record_id,version:reference.version,coordinate:reference.coordinate,quote:excerpt},
   preview:excerpt,...(at?{at}:{})};
  (state.reminder_drafts??=[]).push(card);
  if(state.reminder_drafts.length>2)state.reminder_drafts.shift();
  return {status:'ready',reminder:{record_id:reference.record_id,version:reference.version,...(at?{at}:{})},
   message:'A Reminder card with this saved note version will appear below your reply. Ask the owner to adjust the time and save it; do not say a reminder is scheduled yet.'};
 }
 attach(user,message,drafts){for(const card of drafts||[])this.db.prepare('INSERT INTO reminder_cards VALUES(?,?,?,?)').run(card.id,user,message,JSON.stringify(card));}
 cards(user,message){
  return this.db.prepare('SELECT data FROM reminder_cards WHERE user_id=? AND message_id=? ORDER BY rowid').all(user,message)
   .map(row=>JSON.parse(row.data)).filter(card=>{
    try{this.store.readAgentSourceRevision(user,card.source.record_id,card.source.version);return true;}
    catch{return false;}
   });
 }
}
