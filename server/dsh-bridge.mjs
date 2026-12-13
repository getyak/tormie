export const name='tormie-bridge';

export function apply(ctx,{base,brokerKey,ask,skills}){
  async function request(path,body,signal){
    const result=await fetch(base+path,{method:'POST',signal,
      headers:{Authorization:'Bearer '+brokerKey,'Content-Type':'application/json'},body:JSON.stringify(body)});
    if(!result.ok)throw new Error('Tormie did not admit this request.');
    return result.json();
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
