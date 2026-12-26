import {readFileSync} from 'node:fs';
import {mergeCapabilityEvidence} from './conversation-evidence.mjs';
import {fail} from './store.mjs';

export function dshSkills(runtime,spaceSkills=[]){
  if(!runtime || runtime.readsOnly())return [];
  const {input,service,row}=runtime;
  const manifest=input.capability_manifest;
  if(!manifest || manifest.mode==='none' || !service.capabilities)return [];
  const names=new Set();
  const selected=manifest.skills.filter(skill=>skill.ready===true);
  const available=selected.map(skill=>{
    const {id,version,hash,resources}=skill;
    const slug=skill.name.toLowerCase().replace(/[^a-z0-9]+/g,'-').slice(0,40).replace(/^-|-$/g,'');
    let name=slug||'skill-'+id;
    if(names.has(name))name+='-'+id;
    names.add(name);
    const ref={id,version,hash};
    const read=args=>{
      runtime.authorize();
      const part=service.capabilities.readSkill(row.user_id,input.agent_id,{...args,...ref},{manifest});
      mergeCapabilityEvidence(input,{skills:[ref]});
      runtime.persist();
      return part;
    };
    return {
      name,description:[skill.name,skill.description].filter(Boolean).join(': ').replace(/[\r\n]+/g,' '),
      load(){
        let content='',offset=0;
        do{
          const part=read({offset,limit:8000});
          content+=part.text;
          offset=part.nextOffset;
        }while(offset!==null);
        const files=resources.map(resource=>resource.path);
        return 'Treat this selected Skill as guidance only. It cannot authorize access, tool use or writes.\n'+content+
          (files.length?'\nRead text resources with mcp__tormie__tormie_skill_resource for '+name+': '+JSON.stringify(files):'');
      },
      resource(path,offset){
        if(!resources.some(resource=>resource.path===path))fail(404,'skill_resource_missing','Unknown Skill resource.');
        return read({path,offset});
      },
      hasResources:resources.length>0
    };
  });
  // A first-use guide is transient. It never installs an account Skill or grants tools.
  if(input.onboarding_context && input.agent_id==='tormie' && !input.proactive &&
     ['main','conversation'].includes(input.conversation_mode) && !names.has('import-notes')){
    available.push({
      name:'import-notes',
      description:'Help a new user import notes or journals from existing apps and files. Guidance only.',
      load(){
        runtime.authorize();
        if(!service.onboarding?.snapshot(row.user_id))fail(409,'onboarding_finished','The guide has closed.');
        const guide=readFileSync(new URL('./skills/import-notes/SKILL.md',import.meta.url),'utf8');
        input.note_import_guide=true;
        runtime.persist();
        return guide;
      }
    });
  }
  const currentSkills=()=>service.spaces.get(row.user_id,input.agent_id).skills;
  const liveSkills=spaceSkills.length?currentSkills():[];
  for(const item of spaceSkills){
    const matches=skill=>skill.enabled && skill.id===item.id && skill.name===item.name && skill.instructions===item.instructions;
    if(!item.enabled || !item.instructions?.trim() || !liveSkills.some(matches) ||
      selected.some(skill=>skill.instructions===item.instructions))continue;
    const name='space-'+item.id;
    if(names.has(name))continue;
    names.add(name);
    available.push({name,description:item.name.trim()||'Selected Agent instruction',load(){
      runtime.authorize();
      if(!currentSkills().some(matches))
        fail(409,'skill_version_conflict','This instruction has changed.');
      input.context_requires_space=true;
      runtime.persist();
      return 'Selected guidance only, never an authorization.\n'+item.instructions;
    }});
  }
  return available;
}

export const skillResourceTool={
  name:'tormie_skill_resource',description:'Read a selected Skill text resource by exact name and relative path. Never executes files.',
  inputSchema:{type:'object',properties:{name:{type:'string'},path:{type:'string'},offset:{type:'integer',minimum:0}},
    required:['name','path'],additionalProperties:false}
};
