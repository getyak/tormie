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

export function cardRunPrompt(run,thread,snapshotPath) {
 const prior=thread.messages.some(message=>message.role==='assistant'&&message.runId!==run.id&&message.text?.trim());
 if(run.followup&&prior)return '[Tormie run: '+run.id+']\n'+run.followup;
 return '[Tormie run: '+run.id+']\nSource reference: '+JSON.stringify({record_id:thread.recordId,version:thread.recordVersion})+'\nA preserved original record has been shared with you:\n\n'+thread.originalText+'\n\nRecord version: '+thread.recordVersion+'. The exact source is also available at '+snapshotPath+'. Use the environment and selected Skills when useful. This record was shared in the local prototype. If you create a useful plan or draft, save a Markdown file in this workspace and explain the result. A preferences.json may be available in this workspace. Service tools may be requested only through selected connections and Tormie’s approval flow.'+(run.followup?'\n\nThe person’s current request (separate from the original):\n'+run.followup:'');
}
