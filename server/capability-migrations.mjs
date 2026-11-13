import {randomUUID} from 'node:crypto';
import {fail,sha} from './store.mjs';
import {canonicalJSON} from './connection-catalog.mjs';
import {referenceURL} from './reference-links.mjs';
const fingerprint=item=>sha(canonicalJSON(item));
const references=instructions=>[...new Set([...instructions.matchAll(/(?:resources|references|scripts|assets)\/[A-Za-z0-9_.\/-]+/g)].map(match=>match[0].replace(/[.,;]+$/,'')))];
function portableIssue(instructions){
 if(/(?:^|[\s"'(])(?:\/(?:Users|home|private|Volumes|var|etc|tmp)\/|[A-Za-z]:[\\/])/.test(instructions)||/\b(?:Bearer|Basic)\s+[A-Za-z0-9_./+=-]{12,}|\bsk-[A-Za-z0-9_-]{16,}\b|-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:api[_-]?key|access[_-]?token|password|client[_-]?secret)\s*[:=]\s*["']?[A-Za-z0-9_./+=-]{8,}/i.test(instructions))return 'local_path_or_credential';
 return null;
}
/** Inventory never changes an Agent prompt or selects a portable capability.
 * An owner-reviewed import copies one exact version, with a resumable receipt. */
export class CapabilityMigrations {
 constructor({store,agents,skills}){
  Object.assign(this,{store,agents,skills});this.db=store.db;
  this.db.exec(`CREATE TABLE IF NOT EXISTS capability_legacy_imports(user_id TEXT NOT NULL REFERENCES users(id),agent_id TEXT NOT NULL,space_version INTEGER NOT NULL,item_id TEXT NOT NULL,kind TEXT NOT NULL,hash TEXT NOT NULL,target_id TEXT NOT NULL,target_version INTEGER,PRIMARY KEY(user_id,agent_id,space_version,item_id,kind,hash));`);
 }
 imported(user,agent,id,kind,hash){return this.db.prepare('SELECT * FROM capability_legacy_imports WHERE user_id=? AND agent_id=? AND item_id=? AND kind=? AND hash=? ORDER BY space_version DESC LIMIT 1').get(user,agent,id,kind,hash);}
 inventory(user){
  const skills=[],links=[];
  for(const row of this.db.prepare('SELECT agent_id,version,body FROM agent_module_spaces WHERE user_id=? ORDER BY agent_id').all(user)){
   const space=JSON.parse(row.body);
   for(const skill of space.skills||[]){
    const issue=portableIssue(skill.instructions),hash=fingerprint({name:skill.name,instructions:skill.instructions}),imported=this.imported(user,row.agent_id,skill.id,'skill',hash),resourceReferences=references(skill.instructions);
    skills.push({agentId:row.agent_id,spaceVersion:row.version,skillId:skill.id,name:skill.name,enabled:skill.enabled===true,hash,instructionBytes:Buffer.byteLength(skill.instructions),eligible:!issue,...(issue?{unavailableReason:issue}:{}),resourceReferences:resourceReferences.slice(0,40),...(resourceReferences.length>40?{resourceReferencesTruncated:true}:{}),status:imported?'imported':'review_required',...(imported?{portableSkillId:imported.target_id,portableVersion:imported.target_version}:{})});
   }
   for(const link of space.links||[]){
    const hash=fingerprint({label:link.label,url:link.url}),imported=this.imported(user,row.agent_id,link.id,'link',hash);
    const item={agentId:row.agent_id,spaceVersion:row.version,id:link.id,label:link.label,hash};
    try{links.push({...item,url:referenceURL(link.url),status:imported?'imported':'review_required',...(imported?{portableLinkId:imported.target_id}:{})});}
    catch{links.push({...item,status:'invalid',reason:'credentials_or_invalid_url'});}
   }
  }
  return {skills,links};
 }
 source(user,input,kind){
  this.agents.resolve(user,input.agentId);
  const space=this.agents.spaces.get(user,input.agentId);
  const item=(kind==='skill'?space.skills:space.links).find(item=>item.id===(kind==='skill'?input.skillId:input.id));
  if(!item)fail(404,'not_found','This legacy item is not in the owned Agent Space.');
  if(!Number.isSafeInteger(input.spaceVersion)||space.version!==input.spaceVersion)fail(409,'migration_source_changed','Agent Space changed. Review the current instruction or reference before importing.');
  const hash=fingerprint(kind==='skill'?{name:item.name,instructions:item.instructions}:{label:item.label,url:item.url});
  if(hash!==input.hash)fail(409,'migration_source_changed','The reviewed legacy content hash changed.');
  return {space,item,hash};
 }
 importSkill(user,input,key){
  // Resolve ownership even for a receipt replay; no foreign Agent can address it.
  this.agents.resolve(user,input.agentId);
  return this.store.receipt(user,'capability-migrations:skill',key,input,()=>{
   const {item,hash}=this.source(user,input,'skill'),prior=this.imported(user,input.agentId,item.id,'skill',hash);
   if(portableIssue(item.instructions))fail(400,'migration_requires_edit','This instruction contains a local account path or credential. Review and remove it in Agent Space before importing a portable Skill.');
   let skill;
   if(prior)skill=this.skills.get(user,prior.target_id,prior.target_version);
   else{
    const body=this.skills.package({name:input.name??item.name,description:'Imported from an exact Agent Space instruction version.',instructions:item.instructions,requires:[],resources:[]}),id=randomUUID();
    this.db.prepare('INSERT INTO portable_skills VALUES(?,?,1)').run(id,user);skill=this.skills.insert(user,id,1,body);
   }
   this.db.prepare('INSERT OR IGNORE INTO capability_legacy_imports VALUES(?,?,?,?,?,?,?,?)').run(user,input.agentId,input.spaceVersion,item.id,'skill',hash,skill.id,skill.version);
   return {skill,source:{kind:'agent-space',agentId:input.agentId,spaceVersion:input.spaceVersion,skillId:item.id,hash},selected:false,legacyUnchanged:true};
  });
 }
 importLink(user,input,key){
  this.agents.resolve(user,input.agentId);
  return this.store.receipt(user,'capability-migrations:link',key,input,()=>{
   const {item,hash}=this.source(user,input,'link'),url=referenceURL(item.url),id='legacy-link:'+sha(user+'\0'+input.agentId+'\0'+item.id).slice(0,40),link={id,label:item.label,url};
   this.db.prepare('INSERT INTO capability_reference_links VALUES(?,?,?,?) ON CONFLICT(user_id,id) DO UPDATE SET label=excluded.label,url=excluded.url').run(user,id,item.label,url);
   this.db.prepare('INSERT OR IGNORE INTO capability_legacy_imports VALUES(?,?,?,?,?,?,?,NULL)').run(user,input.agentId,input.spaceVersion,item.id,'link',hash,id);
   return {link,source:{kind:'agent-space',agentId:input.agentId,spaceVersion:input.spaceVersion,id:item.id,hash},selected:false,legacyUnchanged:true};
  });
 }
}
