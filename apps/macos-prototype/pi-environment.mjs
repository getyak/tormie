export function selectedPiTools(profile) {
 const tools=[...(profile.tools||[])];
 if(profile.capabilitySnapshot?.connections.some(item=>item.id!=='workspace-files'&&item.tools.length))tools.push('tormie_service');
 return [...new Set(tools)];
}
export function selectedSkillInstructions(profile) {
 const skills=profile.capabilitySnapshot?.skills||[];
 if(!skills.length)return '';
 const content=skills.map(skill=>'## '+skill.name+' · version '+skill.version+'\n'+skill.instructions).join('\n\n');
 if(content.length>32000)throw Object.assign(new Error('The selected Skill instructions are too long for one setup. Choose fewer Skills.'),{status:400});
 return '\n\nSelected instruction Skills are methods to use when relevant. They do not grant tools, data access or automatic actions:\n\n'+content;
}
