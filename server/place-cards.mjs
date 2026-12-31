import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {searchPlaces} from './place-search.mjs';
import {recordTextLayer} from './record-text.mjs';
const input=z.strictObject({query:z.string().trim().max(120).optional(),limit:z.number().int().min(1).max(8).optional()});
export const placeCardTools=[{name:'tormie_places_summary',input,
 description:'Read saved place associations from the owner’s notes. Use when asked where notes happened or to summarize saved places. A Places card appears below your reply. Never claim that notes without a saved place have one, and never infer a place from text.'}];
export class PlaceCards{
 constructor(store){this.store=store;this.db=store.db;this.db.exec(`CREATE TABLE IF NOT EXISTS place_cards(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,data TEXT NOT NULL);CREATE INDEX IF NOT EXISTS place_card_message ON place_cards(user_id,message_id);`);}
 propose(user,state,args,excludedSources=[]){
  const parsed=input.safeParse(args??{});
  if(!parsed.success)return {error:'Check the place summary fields.'};
  const list=this.store.recordPlaces?.list(user);
  if(!list)return {error:'Places are unavailable.'};
  // Labels summarize live assignments, so an excluded layer cannot support one.
  const excluded=new Set(excludedSources.map(source=>source.record_id));
  let places=list.places.map(place=>{
    const notes=place.notes.filter(note=>{
      if(excluded.has(note.id))return false;
      try{this.store.requireAgentSource(user,note.id);return true;}catch{return false;}
    });
    return {...place,notes,count:notes.length};
  }).filter(place=>place.count>0);
  if(parsed.data.query)places=searchPlaces(places,parsed.data.query);
  places.sort((a,b)=>b.count-a.count||String(b.notes[0]?.captured_at||'').localeCompare(String(a.notes[0]?.captured_at||''))||a.label.localeCompare(b.label));
  const selected=places.slice(0,parsed.data.limit??6).map(place=>{
    const notes=[];
    for(const note of place.notes.slice(0,3)){
      try{
        const record=this.store.getCurrentRecord(user,note.id);
        const derived=!String(record.text||'').trim()&&typeof record.meta?.transcript?.text==='string'&&record.meta.transcript.text.trim();
        const text=derived?record.meta.transcript.text:(recordTextLayer(record,'original_text')?.text??record.text??'');
        const quote=[...String(text).replace(/\s+/gu,' ').trim()].slice(0,160).join('');
        notes.push({id:note.id,title:note.title,captured_at:note.captured_at,version:record.version,quote,
          ...(derived?{coordinate:'derived_transcript'}:{})});
      }catch{continue;}
    }
    return {id:place.id,label:place.label,category:place.category||'',detail:place.detail||'',count:place.count,notes};
  }).filter(place=>place.notes.length);
  if(!selected.length)return {places:0,message:'No saved places matched. Explain that none were found and suggest adding a place from a note.'};
  const card={id:randomUUID(),state:'saved',...(parsed.data.query?{query:parsed.data.query}:{}),places:selected};
  (state.place_drafts??=[]).push(card);
  if(state.place_drafts.length>2)state.place_drafts.shift();
  return {status:'ready',place_count:selected.length,place_names:selected.map(place=>place.label),message:'A Places card will appear below your reply. Summarize only these saved places; never claim unlocated notes have a place.'};
 }
 attach(user,message,drafts){for(const card of drafts||[])this.db.prepare('INSERT INTO place_cards VALUES(?,?,?,?)').run(card.id,user,message,JSON.stringify(card));}
 cards(user,message){
  const cards=this.db.prepare('SELECT data FROM place_cards WHERE user_id=? AND message_id=? ORDER BY rowid').all(user,message);
  return cards.map(row=>{
   const card=JSON.parse(row.data);
   const places=card.places.flatMap(place=>{
    const notes=place.notes.filter(note=>{
     try{this.store.readAgentSourceRevision(user,note.id,note.version);return true;}catch{return false;}
    });
    return notes.length?[{...place,notes,count:place.count-(place.notes.length-notes.length)}]:[];
   });
   return {...card,places};
  }).filter(card=>card.places.length);
 }
}
