export function selectedSkillRequest(skills,input) {
 const skill=skills.find(item=>item.id===input.skillId&&item.version===input.version);
 if(!skill)throw new Error('This Skill version is not selected for this run.');
 const request={skillId:skill.id,version:skill.version};
 if(input.path!==undefined){
  const path=input.path;
  if(typeof path!=='string'||!path||path.length>512||path.startsWith('/')||path.includes('\\')||/[%:\x00-\x1f\x7f]/.test(path)||path.split('/').some(part=>!part||part==='.'||part==='..')||!skill.resources?.some(resource=>(typeof resource==='string'?resource:resource.path)===path))throw new Error('This resource is not included in the selected Skill version.');
  request.path=path;
 }
 if(input.offset!==undefined){if(!Number.isSafeInteger(input.offset)||input.offset<0||input.offset>1000000)throw new Error('Provide a bounded Skill resource offset.');request.offset=input.offset;}
 if(input.limit!==undefined){if(!Number.isSafeInteger(input.limit)||input.limit<1||input.limit>8000)throw new Error('Read at most 8000 codepoints per Skill request.');request.limit=input.limit;}
 return request;
}
export function selectedSkillMetadata(skills) {
 return skills.map(({id,version,name,description,requires,hash,resources})=>({id,version,name,description,requires,hash,resources:resources?.map(resource=>typeof resource==='string'?{path:resource}:({path:resource.path,hash:resource.hash}))}));
}
