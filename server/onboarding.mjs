import {fail,validateID} from './store.mjs';

const steps=['welcome','record','connections','finish'];
const statuses=['active','completed','skipped'];

export function onboardingInstructions(context,budget) {
 if(!context||!steps.includes(context.step)||!Number.isSafeInteger(context.version))return '';
 const intro=`\nGetting started: ${context.step}.`;
 if(budget<4000)return intro+' Guide briefly. Saving uses the record control; Connections opens optional third-party setup. Never claim an action happened.';
 return intro+' This is acknowledged first-use progress, not personal Memory. Help the user with one useful step at a time, answering ordinary questions naturally. When asked to migrate notes, use the import-notes Skill if available, or point to Import notes in Account on desktop for Markdown, text, Keep or Day One JSON. Never request an archive in Chat. Prefer a Notion connection for live access. The first-record control preserves an original; ordinary chat does not. Connections opens optional third-party/MCP setup and a separate authorization surface. Never ask for secrets in Chat, claim a connection or tool result, scan history, or say that you saved something. The user can skip setup or keep chatting. Use the visible controls for actions; do not invent integrations.';
}

/** Account progress is independent of library size, installation and model Memory. */
export class OnboardingStore {
 constructor(store) {
  this.store=store;
  store.db.exec(`CREATE TABLE IF NOT EXISTS onboarding_progress(user_id TEXT PRIMARY KEY REFERENCES users(id),version INTEGER NOT NULL,status TEXT NOT NULL,step TEXT NOT NULL,first_record_id TEXT,updated_at TEXT NOT NULL);
   CREATE TABLE IF NOT EXISTS onboarding_migrations(id INTEGER PRIMARY KEY);`);
  store.transaction(()=>{
   if(store.db.prepare('SELECT 1 FROM onboarding_migrations WHERE id=1').get())return;
   // One migration snapshot, not a timestamp/record-count heuristic on every launch.
   store.db.prepare("INSERT OR IGNORE INTO onboarding_progress SELECT id,1,'completed','finish',NULL,? FROM users").run(new Date().toISOString());
   store.db.prepare('INSERT INTO onboarding_migrations VALUES(1)').run();
  });
 }
 get(user) {
  this.store.publicUser(user);
  this.store.db.prepare("INSERT OR IGNORE INTO onboarding_progress VALUES(?,0,'active','welcome',NULL,?)").run(user,new Date().toISOString());
  const {user_id,...progress}=this.store.db.prepare('SELECT * FROM onboarding_progress WHERE user_id=?').get(user);
  if(this.store.proactive)progress.proactive=this.store.proactive.preference(user,progress.status==='active'&&progress.version===0);
  return progress;
 }
 snapshot(user) {
  const progress=this.get(user);
  return progress.status==='active'?{version:progress.version,step:progress.step,has_first_record:!!progress.first_record_id}:null;
 }
 save(user,input,key) {
  if(!input||!Number.isSafeInteger(input.expected_version)||input.expected_version<0)fail(400,'invalid_version','Use the current onboarding version.');
  if(input.status!==undefined&&!statuses.includes(input.status))fail(400,'invalid_progress','Choose a valid onboarding state.');
  if(input.step!==undefined&&!steps.includes(input.step))fail(400,'invalid_progress','Choose a valid onboarding step.');
  if(input.restart!==undefined&&typeof input.restart!=='boolean')fail(400,'invalid_progress','Restart must be explicit.');
  // Initialize before receipt() starts its write transaction.
  this.get(user);
  return this.store.receipt(user,'onboarding:update',key,input,()=>{
   const previous=this.get(user);
   if(previous.version!==input.expected_version)fail(409,'version_conflict','Your onboarding changed on another device. Reload it and try again.');
   if(input.proactive!==undefined){
    if(Object.keys(input).some(k=>!['expected_version','proactive'].includes(k)))fail(400,'invalid_progress','Save Proactive Mode separately.');
    this.store.proactive.save(user,input.proactive);
    this.store.db.prepare('UPDATE onboarding_progress SET version=version+1,updated_at=? WHERE user_id=?').run(new Date().toISOString(),user);
    return this.get(user);
   }
   if(previous.status!=='active'&&!input.restart)fail(409,'onboarding_finished','Open the guide explicitly to start it again.');
   let next={...previous,...(input.restart?{status:'active',step:'welcome',first_record_id:null}:{})};
   if(input.restart&&(input.status!==undefined||input.step!==undefined||input.first_record_id!==undefined))fail(400,'invalid_progress','Restart the guide before changing its steps.');
   if(input.first_record_id!==undefined) {
    const id=validateID(input.first_record_id);
    this.store.getRecord(user,id);
    next.first_record_id=id;
   }
   if(input.step!==undefined) {
    if(steps.indexOf(input.step)<steps.indexOf(next.step))fail(409,'progress_conflict','Continue from the current onboarding step.');
    next.step=input.step;
   }
   if(input.status!==undefined)next.status=input.status;
   if(next.status==='completed'&&!next.first_record_id)fail(400,'first_record_required','Save your first record, or choose Skip for now.');
   if(next.status!=='active')next.step='finish';
   next.version=previous.version+1;next.updated_at=new Date().toISOString();
   this.store.db.prepare('UPDATE onboarding_progress SET version=?,status=?,step=?,first_record_id=?,updated_at=? WHERE user_id=?').run(next.version,next.status,next.step,next.first_record_id,next.updated_at,user);
   return this.get(user);
  });
 }
}
