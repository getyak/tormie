import {fail,sha,validateID} from './store.mjs';

function instant(value){
  if(typeof value!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?(Z|[+-]\d\d:\d\d)$/.test(value)||
    !Number.isFinite(Date.parse(value))||!Number.isFinite(Date.parse(value.slice(0,10)))||new Date(value.slice(0,10)).toISOString().slice(0,10)!==value.slice(0,10))
    fail(400,'invalid_agenda_time','Choose a valid date and time with a time zone.');
  return new Date(value).toISOString();
}

export class Agenda {
  constructor(mode){
    this.mode=mode;
    this.db=mode.db;
    this.db.exec(`CREATE TABLE IF NOT EXISTS agenda_events(
      record_id TEXT PRIMARY KEY REFERENCES proactive_notes(record_id) ON DELETE CASCADE,
      user_id TEXT NOT NULL, version INTEGER NOT NULL, event TEXT, owner_edited INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS agenda_owner ON agenda_events(user_id);
      CREATE TRIGGER IF NOT EXISTS agenda_forget AFTER DELETE ON proactive_notes BEGIN
        DELETE FROM agenda_events WHERE record_id=OLD.record_id; END;`);
  }
  event(value){
    if(value===null)return null;
    if(!value||typeof value.title!=='string'||!value.title.trim()||/[\r\n\x00]/.test(value.title))
      fail(400,'invalid_agenda_title','Enter an event title.');
    const start=instant(value.start),end=value.end?instant(value.end):null;
    if(end && end<=start)fail(400,'invalid_agenda_time','End the event after it starts.');
    return {title:value.title.trim(),start,end};
  }
  put(user,n,event,owner){
    this.db.prepare('INSERT OR REPLACE INTO agenda_events VALUES(?,?,?,?,?)')
      .run(n.record_id,user,n.version,JSON.stringify(event),Number(owner));
  }
  read(user,n){
    const row=this.db.prepare('SELECT * FROM agenda_events WHERE user_id=? AND record_id=? AND version=?').get(user,n.record_id,n.version);
    return {event:row?JSON.parse(row.event):null,edited:!!row?.owner_edited};
  }
  item(user,id){
    const record=this.mode.store.getCurrentRecord(user,validateID(id));
    const n={record_id:id,version:record.version};
    const enrolled=!!this.db.prepare('SELECT 1 FROM proactive_notes WHERE user_id=? AND record_id=? AND version=?').get(user,id,n.version);
    const {event,edited}=this.read(user,n);
    const checks=enrolled?this.db.prepare('SELECT wake_at FROM proactive_schedule WHERE record_id=? ORDER BY wake_at').all(id).map(x=>x.wake_at):[];
    const title=record.text.trim().split(/\r?\n/)[0].slice(0,100);
    return {record:id,version:n.version,title,event,checks,enrolled,stamp:sha(JSON.stringify([id,n.version,checks,event,edited,enrolled]))};
  }
  list(user){
    const ids=this.db.prepare(`SELECT n.record_id FROM proactive_notes n JOIN records r ON r.id=n.record_id
      LEFT JOIN agenda_events a ON a.record_id=n.record_id AND a.version=n.version
      WHERE n.user_id=? AND r.user_id=n.user_id AND n.version=r.version AND r.deleted_at IS NULL AND
      (a.event!='null' OR EXISTS(SELECT 1 FROM proactive_schedule w WHERE w.record_id=n.record_id))`).all(user);
    const plans=ids.map(x=>this.item(user,x.record_id));
    const next=p=>[...p.checks,p.event?.start].filter(Boolean).sort()[0];
    return {plans:plans.sort((a,b)=>next(a).localeCompare(next(b))),paused:this.mode.paused(user)};
  }
  save(user,input,key){
    if(!input||!Array.isArray(input.checks))fail(400,'invalid_agenda','Choose a note and follow-up times.');
    return this.mode.store.receipt(user,'agenda:edit',key,input,()=>{
      const old=this.item(user,input.record);
      if(input.stamp!==old.stamp)fail(409,'agenda_changed','The plan changed. Reopen it before saving.');
      if(!old.enrolled)fail(409,'agenda_unavailable','Automatic review is unavailable for this note.');
      const checks=[...new Set(input.checks.map(instant))].sort();
      if(checks.some(t=>Date.parse(t)<=Date.now()&&!old.checks.includes(t)))fail(400,'invalid_agenda_time','Choose a future follow-up.');
      const event=this.event(input.event??null);
      this.put(user,{record_id:old.record,version:old.version},event,true);
      this.db.prepare('DELETE FROM proactive_schedule WHERE record_id=?').run(old.record);
      for(const at of checks)this.db.prepare('INSERT INTO proactive_schedule VALUES(?,?)').run(old.record,at);
      this.mode.wake();
      return {plan:this.item(user,old.record)};
    });
  }
}
