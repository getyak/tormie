export function tormieProfile({timeZone='UTC',plans=false,ask,skills=[],base,brokerKey,inside}) {
  const plugins=[];
  const tools=[];
  const add=(id,config={},name=id)=>plugins.push({id,name:'@deepseek-ai/dsh-'+name,config});
  add('time-context',{timeZone});
  add('tool-result-pruner',{thresholdChars:8192,headChars:4096,tailChars:1024},'compaction-tool-result-pruner');
  if(plans){
    add('tool-todo',{allowParallelInProgress:false});
    tools.push('todo_write');
  }
  if(skills.length){
    add('skill');
    add('tool-skill');
    tools.push('skill');
  }
  if(ask){
    add('user-questions');
    add('tool-ask-user');
    tools.push('ask_user_question');
  }
  if(skills.length || ask)plugins.push({
    id:'tormie-bridge',name:inside+'/tormie-bridge.mjs',
    config:{base,brokerKey,ask:!!ask,skills:skills.length>0}
  });
  return {plugins,tools};
}
