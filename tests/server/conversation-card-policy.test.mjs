import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createApplication} from '../../server/http.mjs';
import {configuration} from '../../server/config.mjs';
import {RunTools} from '../../server/run-tools.mjs';

function fixture(t){
 const directory=mkdtempSync(join(tmpdir(),'card-policy-'));
 const app=createApplication({config:configuration({TORMIE_DATA_DIR:directory}),startBackgroundWork:false});
 t.after(async()=>{await app.close();rmSync(directory,{recursive:true,force:true});});
 const {store}=app,user=store.createUser('card@example.invalid','synthetic-password').id;
 const message=store.insertMessage(user,{text:'Synthetic draft.'},'assistant');
 return {app,store,user,message};
}

test('saved Memory decisions bind to the revision on screen, including no-op saves and external changes',t=>{
 const {store,user,message}=fixture(t),memory=store.personalMemory,cards=memory.cards;
 const state={},profile={value:'I like tea.',section:'ongoing'};
 cards.propose(user,state,profile);
 cards.attach(user,message.id,state.memory_drafts);
 const card_id=state.memory_drafts[0].id;
 const decide=(action,fields)=>cards.decide(user,action,{card_id,...fields},randomUUID());
 const original=decide('save',{profile});
 const expected_revision=original.target.revision;
 assert.equal(decide('save',{profile,expected_revision}).target.revision,expected_revision);
 const edited=decide('save',{profile:{...profile,value:'I like mint tea.'},expected_revision});
 const stale=action=>assert.throws(action,error=>error.status===409);
 stale(()=>decide('save',{profile,expected_revision}));
 stale(()=>decide('undo',{expected_revision}));
 stale(()=>decide('save',{profile}));
 memory.edit(user,{action:'save',...edited.target,...profile,value:'I like green tea.'});
 stale(()=>decide('save',{profile,expected_revision:edited.target.revision}));
 const [fresh]=cards.cards(user,message.id);
 assert.equal(fresh.profile.value,'I like green tea.');
 assert.equal(decide('save',{profile,expected_revision:fresh.target.revision}).previous.value,'I like green tea.');
});

test('Places and Reminders require current Notes grants and cannot widen selected reads',()=>{
 const input={tools_authorized:true,reminder_cards:true,agent_id:'tormie'};
 const tools=Object.assign(Object.create(RunTools.prototype),{input,row:{kind:'conversation',user_id:'owner'},
  service:{store:{recordPlaces:{cards:{}},reminderCards:{}}},readsOnly:()=>false,localActor:()=>true});
 const available=()=>[tools.placeCardDefinitions().length,tools.reminderCardDefinitions().length];
 assert.deepEqual(available(),[0,0]);
 input.card_tool_grant={enabled:true,scope:{kind:'library'},tools:['tormie_notes_list','tormie_notes_read']};
 let scope={kind:'selected',refs:[]};
 tools.service.cardTools={scopedResearchReadPolicy:()=>({scope}),toolPolicy:()=>({scope})};
 assert.deepEqual(available(),[0,0]);
 scope={kind:'library'};
 assert.deepEqual(available(),[1,1]);
 tools.service.cardTools={scopedResearchReadPolicy:()=>{throw Error('revoked');},toolPolicy:()=>{throw Error('revoked');}};
 assert.deepEqual(available(),[0,0]);
});

test('unavailable source revisions disappear from stored Places cards',t=>{
 const {store,user,message}=fixture(t),cards=store.recordPlaces.cards;
 cards.attach(user,message.id,[{id:randomUUID(),state:'saved',places:[
  {id:randomUUID(),label:'Synthetic place',count:1,notes:[{id:randomUUID(),version:1,quote:'Withdrawn'}]}]}]);
 assert.deepEqual(cards.cards(user,message.id),[]);
});

test('contact and collection cards reject a second device saving or undoing a stale revision',t=>{
 const {app,user,message}=fixture(t),{collections,collectionCards,contacts}=app.library;
 collections.settings(user,{mode:'edit'});
 const profile={name:'Synthetic Person',alias:'',tags:[],relationship:'',company:'',email:'',phone:'',notes:''};
 const contactId=randomUUID();
 contacts.attach(user,message.id,[{id:contactId,state:'pending',profile}]);
 const person=contacts.decide(user,'save',{card_id:contactId,profile},randomUUID());
 const entry=collections.insert(user,{category:'film',title:'Synthetic Film',summary:'Want to watch',fields:{status:'Want to watch'}},'owner');
 const movie=collectionCards.draft(user,{},entry);
 collectionCards.attach(user,message.id,[movie]);
 for(const [repo,card,changes] of [[contacts,person,{notes:'Fresh notes'}],[collectionCards,movie,{title:'Revised film'}]]){
  const current={card_id:card.id,expected_revision:card.target.revision};
  const save={...current,profile:{...card.profile,...changes}};
  const edited=repo.decide(user,'save',save,randomUUID());
  assert.equal(edited.target.revision,card.target.revision+1);
  assert.throws(()=>repo.decide(user,'save',{...save,profile:card.profile},randomUUID()),e=>e.status===409);
  assert.throws(()=>repo.decide(user,'undo',current,randomUUID()),e=>e.status===409);
  const undone=repo.decide(user,'undo',{...current,expected_revision:edited.target.revision},randomUUID());
  assert.equal(undone.target.revision,edited.target.revision+1);
 }
});

test('Memory context only includes eligible messages and currently shared, unexpired items',t=>{
 const {app,store,user,message}=fixture(t);
 const row={kind:'conversation',user_id:user,conversation_id:message.conversation_id};
 const input={personal_memory_allowed:true,agent_id:'tormie',tools_authorized:true};
 const memory=store.personalMemory,profile={value:'I prefer tea.',section:'ongoing'},state={};
 memory.cards.propose(user,state,profile);
 memory.cards.attach(user,message.id,state.memory_drafts);
 const card=memory.cards.decide(user,'save',{card_id:state.memory_drafts[0].id,profile},randomUUID());
 const context=(options,history,allowed)=>app.runs.conversationCardStates(row,options,3200,history,allowed);
 assert.equal(context(input,[message],[profile])[0].message_id,message.id);
 assert.deepEqual(context(input,[],[profile]),[]);
 assert.deepEqual(context({...input,personal_memory_allowed:false},[message],[profile]),[]);
 assert.deepEqual(context(input,[message],[]),[]);
 store.db.prepare("UPDATE personal_items SET until='2001-01-01T00:00:00.000Z' WHERE id=?").run(card.target.id);
 assert.deepEqual(context(input,[message],[profile]),[]);
});

test('a selected reminder needs the exact granted version, even when a newer version exists',t=>{
 const {store,user}=fixture(t),state={};
 const record=store.createRecord(user,{text:'Synthetic revision one'},randomUUID());
 const record_id=record.id,scope={kind:'selected',refs:[{record_id,version:1}]};
 store.updateRecord(user,record.id,{expected_version:1,text:'Synthetic revision two'},randomUUID());
 for(const args of [{record_id},{record_id,version:2}]){
  assert.ok(store.reminderCards.propose(user,state,args,scope).error);
  assert.equal(state.reminder_drafts,undefined);
 }
 assert.equal(store.reminderCards.propose(user,state,{record_id,version:1},scope).status,'ready');
 assert.equal(state.reminder_drafts[0].preview,'Synthetic revision one');
});

test('an in-turn collection edit finishes a resumed reply but retires the next checkpoint',async t=>{
 const {app,store,user,message}=fixture(t);
 const {DshSessions}=await import('../../server/dsh-sessions.mjs');
 const sessions=new DshSessions(store.db);
 const row={user_id:user,conversation_id:message.conversation_id};
 const open=()=>sessions.open(row,{collection_access:'edit'},'synthetic',message,()=>({sources:[]}));
 const save=session=>{
  session.next={id:'synthetic',file:'session.jsonl',project:'synthetic',log:Buffer.from('synthetic')};
  sessions.commit(session,message.id);
 };
 const entry=app.library.collections.insert(user,{category:'film',title:'Original',summary:'Test',fields:{}},'owner');
 save(open());
 const resumed=open();
 assert.ok(resumed.checkpoint);
 store.db.prepare('UPDATE collection_events SET revision=revision+1 WHERE user_id=? AND id=?').run(user,entry.id);
 sessions.check(resumed);
 save(resumed);
 assert.equal(open().checkpoint,undefined);
});

test('a place or reminder from an excluded source stays out of this conversation',t=>{
 const {store,user}=fixture(t),state={};
 const note=store.createRecord(user,{text:'Private trip',meta:{capture_context:{place:{city:'Kyoto'}}}},randomUUID());
 const excluded=[{record_id:note.id,version:1,coordinate:'original_text'}];
 const places=store.recordPlaces.cards;
 assert.equal(places.propose(user,{},{}).place_count,1);
 assert.equal(places.propose(user,state,{},excluded).places,0);
 assert.ok(store.reminderCards.propose(user,state,{record_id:note.id,version:1},{kind:'library'},excluded).error);
 assert.equal(state.place_drafts,undefined);
 assert.equal(state.reminder_drafts,undefined);
});

test('an active goal can recompile after an edit without accepting a changed policy',async t=>{
 const {app,store,user,message}=fixture(t);
 const {DshSessions}=await import('../../server/dsh-sessions.mjs');
 const sessions=new DshSessions(store.db);
 const row={user_id:user,conversation_id:message.conversation_id};
 const open=(goal,collection_access='edit')=>sessions.open(row,{collection_access,goal},'synthetic',message,()=>({sources:[]}));
 const entry=app.library.collections.insert(user,{category:'film',title:'Original',summary:'Test',fields:{}},'owner');
 const goal={generation:open().generation};
 store.db.prepare('UPDATE collection_events SET revision=revision+1 WHERE user_id=? AND id=?').run(user,entry.id);
 assert.throws(()=>open(goal,'read'),{code:'context_revision_conflict'});
 assert.equal(open(goal).checkpoint,undefined);
});
