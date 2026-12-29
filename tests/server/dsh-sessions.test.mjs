import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Store} from '../../server/store.mjs';
import {configuration} from '../../server/config.mjs';
import {AccountPrivacy} from '../../server/privacy.mjs';
import {DshSessions,nativeConversation} from '../../server/dsh-sessions.mjs';
import {DshInteractions} from '../../server/dsh-interactions.mjs';
import {dshSkills} from '../../server/dsh-skills.mjs';

function fixture(t){
  const directory=mkdtempSync(join(tmpdir(),'tormie-dsh-session-'));
  const store=new Store(directory);
  t.after(()=>{store.close();rmSync(directory,{recursive:true,force:true});});
  const config=configuration({TORMIE_DATA_DIR:directory,DEEPSEEK_API_KEY:'synthetic'});
  const privacy=new AccountPrivacy({store,config});
  const sessions=new DshSessions(store.db);
  const owner=name=>{
    const user=store.createUser(name+'@example.invalid','synthetic-password').id;
    return {user_id:user,conversation_id:store.primaryConversation(user).id};
  };
  const open=(row,access={},previous='answer')=>sessions.open(row,access,'deepseek-flash',
    {id:previous,role:'assistant'},()=>({sources:[]}));
  const save=(session,answer='answer')=>{
    session.next={id:'synthetic',project:'synthetic',file:'session.jsonl',log:Buffer.from('synthetic')};
    sessions.commit(session,answer);
  };
  return {store,config,privacy,owner,open,save};
}

test('native DSH checkpoints are private, transactional and fenced by the committed turn',t=>{
  const {store,owner,open,save}=fixture(t);
  const alice=owner('alice'),bob=owner('bob');
  save(open(alice));
  assert.equal(open(bob).checkpoint,undefined);
  save(open(bob));
  const first=open(alice),stale=open(alice);
  assert.equal(first.checkpoint.id,'synthetic');
  assert.throws(()=>store.transaction(()=>{save(first,'next');throw Error('rollback');}),/rollback/);
  assert.ok(open(alice).checkpoint);
  save(first,'next');
  assert.throws(()=>save(stale),{code:'context_revision_conflict'});
  assert.ok(open(alice,{},'next').checkpoint);
  assert.equal(open(alice,{history_sources_authorized:false},'next').checkpoint,undefined);
  assert.ok(open(bob).checkpoint);
  const note=store.createRecord(bob.user_id,{text:'Synthetic note'},'synthetic-note');
  store.db.prepare('UPDATE records SET deleted_at=? WHERE id=?').run(new Date().toISOString(),note.id);
  assert.equal(open(bob).checkpoint,undefined);
});

test('new DSH disclosure requires renewed AI consent, not a new voice decision',t=>{
  const {config,privacy,owner}=fixture(t);
  const {user_id}=owner('synthetic');
  privacy.update(user_id,{ai_processing:true,voice_transcription:true,disclosure_version:privacy.disclosure().version});
  config.ai.dsh={};
  const current=privacy.read(user_id);
  assert.equal(current.voice_transcription,true);
  assert.equal(current.ai_processing,false);
  assert.match(current.disclosure.ai.description,/summarize/);
});

test('answers are bound to one login and batch, support multiple choices and cancel cleanly',async()=>{
  const service=new DshInteractions();
  const row={id:'run',status:'running'};
  const controller=new AbortController();
  const questions=[{id:'focus',question:'Focus?',multiSelect:true,options:[{label:'Work'},{label:'Travel'}]}];
  const waiting=service.ask(row,'owner',questions,controller.signal);
  assert.equal(service.view(row,'other').question,undefined);
  const {id}=service.view(row,'owner').question;
  const answers=[{id:'focus',selected:['Work','Travel'],custom:'Food'}];
  assert.throws(()=>service.answer(row,'other',{id,answers}),{code:'question_closed'});
  assert.throws(()=>service.answer(row,'owner',{id:'stale',answers}),{code:'question_closed'});
  service.answer(row,'owner',{id,answers});
  assert.deepEqual(await waiting,{answers});
  const cancelled=service.ask(row,'owner',questions,controller.signal);
  controller.abort();
  assert.deepEqual(await cancelled,{answers:[{id:'focus',selected:[]}]});
  assert.equal(service.waiting.size,0);
});

test('only ready Skill revisions are advertised and every read rechecks the grant',t=>{
  const {store,owner}=fixture(t);
  const row=owner('skills');
  const input={agent_id:'tormie',capability_manifest:{skills:[
    {id:'1',name:'旅途',version:1,ready:true,hash:'first',resources:[]},
    {id:'2',name:'Trip',version:1,ready:false,hash:'second',resources:[]}
  ]}};
  let allowed=true;
  const runtime={row,input,readsOnly:()=>false,persist:()=>{},authorize:()=>{
    if(!allowed)throw Error('revoked');
  },service:{capabilities:{readSkill:()=>({text:'Selected.',nextOffset:null})},store}};
  const skills=dshSkills(runtime);
  assert.deepEqual(skills.map(item=>item.name),['skill-1']);
  assert.match(skills[0].load(),/Selected/);
  assert.equal(input.capability_evidence.skills[0].hash,'first');
  allowed=false;
  assert.throws(()=>skills[0].load(),/revoked/);
});

test('legacy Space instructions use native loading and disappear when disabled',()=>{
  const skill={id:'123',name:'Trip',enabled:true,instructions:'Synthetic route.'};
  const live={skills:[{...skill}]};
  const runtime={row:{user_id:'owner'},input:{agent_id:'tormie',capability_manifest:{skills:[]}},
    service:{capabilities:{},spaces:{get:()=>live}},authorize:()=>{},persist:()=>{},readsOnly:()=>false};
  const catalog=dshSkills(runtime,[skill]);
  assert.equal(catalog.length,1);
  assert.doesNotMatch(JSON.stringify(catalog),/Synthetic route/);
  assert.match(catalog[0].load(),/Synthetic route/);
  live.skills[0].enabled=false;
  assert.throws(()=>catalog[0].load(),{code:'skill_version_conflict'});
  assert.deepEqual(dshSkills(runtime,[skill]),[]);
});

test('isolated inputs never resume ordinary DSH sessions',()=>{
  const chat={execution_engine:'dsh',conversation_mode:'main'};
  assert.equal(nativeConversation(chat),true);
  for(const mode of [{context_mode:'message_only'},{note_research_scope:{}},{note_research_session:true},
    {writing_draft:'Synthetic draft'},{conversation_mode:'feedback'},{execution_engine:'legacy'}])
    assert.equal(nativeConversation({...chat,...mode}),false);
});

test('goal review reuses identical material only after authorization',async()=>{
  const {newGoal,review}=await import('../../server/dsh-goals.mjs');
  const {fingerprint}=await import('../../server/run-progress.mjs');
  const goal=newGoal(),material='Synthetic draft';
  goal.reviews=[{},{},{status:'complete',digest:fingerprint(material),findings:'verified'}];
  const options={goal,material,authorize(){}};
  assert.equal((await review(options)).findings,'verified');
  await assert.rejects(review({...options,authorize:()=>{throw Error('revoked');}}),/revoked/);
});

test('public goal activity is bounded and does not disclose saved progress',async()=>{
  const {newGoal,record,goalView}=await import('../../server/dsh-goals.mjs');
  const goal=newGoal();
  const privateData='synthetic hidden value';
  Object.assign(goal,{question:{text:privateData},draft:privateData,answers:[privateData],reviews:[{findings:privateData}]});
  for(let i=0;i<80;i++)record(goal,'plan_updated');
  const view=goalView(goal,'running');
  assert.equal(view.events.length,64);
  assert.equal(view.state,'waiting_for_answer');
  assert.equal(goalView(goal,'cancelled').state,'cancelled');
  assert.equal(JSON.stringify(view).includes(privateData),false);
});

test('goal timeout renews on progress, only stops stalled attempts, and closes cleanly',async t=>{
  const {goalTimeout}=await import('../../server/dsh-goals.mjs');
  const formerDeadline=300000;
  t.mock.timers.enable({apis:['setTimeout']});
  const stalled=new AbortController(),busy=new AbortController(),done=new AbortController();
  const first=goalTimeout(stalled,45000),second=goalTimeout(busy,45000),third=goalTimeout(done,45000);
  third.close();
  third.progress();
  t.mock.timers.tick(30000);
  first.progress();second.progress();
  t.mock.timers.tick(30000);
  assert.equal(stalled.signal.aborted,false);
  for(let elapsed=60000;elapsed<formerDeadline*4;elapsed+=30000){
    assert.equal(busy.signal.aborted,false);
    second.progress();
    t.mock.timers.tick(30000);
  }
  assert.equal(stalled.signal.reason,'timeout');
  assert.equal(busy.signal.aborted,false);
  assert.equal(done.signal.aborted,false);
  first.close();second.close();
});

test('the built-in import Skill is guidance only and follows active Tormie onboarding',()=>{
 let active=true;
 const input={agent_id:'tormie',conversation_mode:'main',onboarding_context:{version:0},capability_manifest:{mode:'custom',skills:[]}};
 const runtime={input,service:{capabilities:{},onboarding:{snapshot:()=>active}},row:{user_id:'owner'},
  authorize(){},persist(){},readsOnly:()=>false};
 const [skill]=dshSkills(runtime);
 assert.equal(skill.name,'import-notes');assert.equal(input.note_import_guide,undefined);
 assert.match(skill.load(),/Google Keep/);assert.equal(input.note_import_guide,true);
 assert.deepEqual(input.capability_manifest.skills,[]);
 active=false;assert.throws(()=>skill.load(),e=>e.code==='onboarding_finished');
 for(const override of [{agent_id:'other'},{onboarding_context:null},{conversation_mode:'card'},{capability_manifest:{mode:'none',skills:[]}}])
  assert.deepEqual(dshSkills({...runtime,input:{...input,...override}}),[]);
});

test('native sessions never replay a corrected, forgotten or expired personal default',t=>{
  const {store,owner,save}=fixture(t);
  const row=owner('profile'),sessions=new DshSessions(store.db);
  const resume=items=>sessions.open(row,{},'synthetic',{id:'answer',role:'assistant'},()=>({sources:[]}),items);
  const prior=[{section:'ongoing',value:'Use the route first.'}];
  const next=[{section:'ongoing',value:'Use a scene first.'}];
  save(resume(prior));
  assert.ok(resume(prior).checkpoint);
  const corrected=resume(next);
  assert.equal(corrected.checkpoint,undefined);
  save(corrected);
  assert.ok(resume(next).checkpoint);
  assert.equal(resume([]).checkpoint,undefined);
});
