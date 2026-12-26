export const name='tormie-bridge';

export function apply(ctx,{base,brokerKey,ask,skills,schedule}){
  async function request(path,body,signal){
    const result=await fetch(base+path,{method:'POST',signal,
      headers:{Authorization:'Bearer '+brokerKey,'Content-Type':'application/json'},body:JSON.stringify(body)});
    if(!result.ok)throw new Error('Tormie did not admit this request.');
    return result.json();
  }
  if(schedule){
    // Keep the official model tools, but never create a second clock or store in
    // the disposable worker. Session and account identity come from the broker.
    const call=async(op,input,signal)=>{
      const result=await request('/schedule',{op,input},signal);
      if(result.error){
        const {createRequire}=await import('node:module');
        const {ScheduleInputError}=await import(createRequire(process.argv[1]).resolve('@deepseek-ai/dsh-schedule'));
        throw new ScheduleInputError(result.error.code,result.error.message);
      }
      return result.value;
    };
    ctx.provide('schedule',{
      deliveryLimits:()=>({newSessionIntervalSeconds:60}),
      list:input=>call('list',input),
      view:input=>call('view',input),
      create:(input,_actor,signal)=>call('create',input,signal),
      edit:(input,_actor,signal)=>call('edit',input,signal)
    });
  }
  if(skills)ctx.inject(['skills'],scope=>{
    scope.skills.registerProvider(()=>({
      name:'tormie',
      list:async({signal})=>(await request('/catalog',{},signal)).map(skill=>({...skill,provider:'tormie',source:'tormie',rank:1,locator:skill.name,
        invocation:{modelInvocable:true,userInvocable:false}})),
      async get(candidate,{signal}){
        const {content}=await request('/skill',{name:candidate.name},signal);
        return {...candidate,content};
      }
    }));
  });
  if(ask)ctx.on('user-questions/request',({questions,signal})=>request('/question',{questions},signal));
}
