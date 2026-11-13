import {existsSync,readFileSync,writeFileSync,mkdirSync,renameSync} from 'node:fs';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
export class MovingDayState{
 constructor(directory,existing=false){this.path=join(directory,'moving-day.json');mkdirSync(directory,{recursive:true,mode:0o700});try{this.value=JSON.parse(readFileSync(this.path,'utf8'));}catch(error){if(existsSync(this.path))this.value={version:1,status:'complete',reason:'kept-unreadable-state'};else this.value={version:1,status:existing?'complete':'new',reason:existing?'existing-desk':'new-install',returning:existing?'kept':null};}if(!existsSync(this.path))this.save();}
 save(){const next=this.path+'.'+randomUUID()+'.new';writeFileSync(next,JSON.stringify(this.value),{mode:0o600,flag:'wx'});renameSync(next,this.path);}
 public(){return {version:1,status:this.value.status==='new'?'new':'complete',returning:['kept','fresh'].includes(this.value.returning)?this.value.returning:null};}
 markReturn(kind='kept'){if(!['kept','fresh'].includes(kind))throw new Error('Invalid return state.');this.value.returning=kind;this.save();}
 acknowledgeReturn(){this.value.returning=null;this.save();return this.public();}
 complete(reason='automatic'){if(!['automatic','skipped'].includes(reason))throw new Error('Choose a valid welcome action.');this.value={version:1,status:'complete',reason,completedAt:new Date().toISOString()};this.save();return this.public();}
}
