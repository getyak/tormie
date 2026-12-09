import {fail} from './store.mjs';
/** Account administration uses interactive sessions and the owning HTTP layer's
 * origin and identity pin checks. Resource reads never accept host paths. */
export async function capabilityRoute(library,request,response,{path,method,session,json,data,reauth,url}) {
 const agent=path.match(/^\/agents\/([^/]+)\/(capabilities(?:\/validate)?|skills\/read)$/),skill=path.match(/^\/skills(?:\/([^/]+)(?:\/(read))?)?$/);
 const migration=path.match(/^\/capability-migrations(?:\/(skills|links))?$/);
 if(!agent&&!skill&&!migration&&!['/capability-library','/workspace-setup','/link-import/preview'].includes(path))return false;
 if(session.kind!=='session')fail(403,'session_required','Sign in to manage workspace connections and Skills.');
 const user=session.user_id;
 const reply=value=>{json(response,200,value);return true;};
 if(method==='GET'){
  if(migration&&!migration[1])return reply({migration:library.migrations.inventory(user)});
  if(path==='/capability-library')return reply({library:library.library(user)});
  if(path==='/workspace-setup')return reply(library.getWorkspace(user));
  if(agent?.[2]==='capabilities')return reply(library.getAgent(user,agent[1]));
  if(skill&&!skill[2]){const version=url?.searchParams.get('version');if(version!==null&&version!==undefined&&(!/^[1-9]\d*$/.test(version)||!Number.isSafeInteger(Number(version))))fail(400,'invalid_skill_version','Use an exact positive Skill version.');return reply(skill[1]?{skill:library.skills.get(user,skill[1],version?Number(version):undefined)}:{skills:library.skills.list(user)});}
  return false;
 }
 if(!['POST','PATCH'].includes(method))return false;
 const input=await data(request),live=reauth();
 if(live.kind!=='session'||live.user_id!==user||live.hash!==session.hash)fail(409,'user_context_mismatch','The signed-in workspace changed.');
 if(path==='/link-import/preview'&&method==='POST'){if(!library.linkImport)fail(503,'link_import_unavailable','Adding from a link is not available on this service.');return reply({preview:await library.linkImport.preview(input)});}
 if(path==='/skills/import'&&method==='POST'){
  if(!library.linkImport)fail(503,'link_import_unavailable','Adding from a link is not available on this service.');
  const key=request.headers['idempotency-key'];if(typeof key!=='string'||!key||key.length>200)fail(400,'idempotency_required','A bounded Idempotency-Key is required.');
  json(response,201,{skill:await library.linkImport.importSkill(user,input,key)});return true;
 }
 if(migration&&method==='POST'&&migration[1])return reply(migration[1]==='skills'?library.migrations.importSkill(user,input,request.headers['idempotency-key']):library.migrations.importLink(user,input,request.headers['idempotency-key']));
 if(path==='/workspace-setup'&&method==='PATCH'){const key=request.headers['idempotency-key'];if(typeof key!=='string'||!key||key.length>200)fail(400,'idempotency_required','A bounded Idempotency-Key is required.');return reply(library.saveWorkspace(user,input,key));}
 if(agent?.[2]==='capabilities/validate'&&method==='POST'){library.assertCurrent(user,agent[1],input.manifest);return reply({valid:true});}
 if(agent?.[2]==='capabilities'&&method==='PATCH'){const key=request.headers['idempotency-key'];if(typeof key!=='string'||!key||key.length>200)fail(400,'idempotency_required','A bounded Idempotency-Key is required.');return reply(library.saveAgent(user,agent[1],input,key));}
 if(agent?.[2]==='skills/read'&&method==='POST')return reply({result:library.readSkill(user,agent[1],input,{manifest:input.manifest})});
 if(skill?.[1]&&skill[2]==='read'&&method==='POST')return reply({result:library.skills.read(user,{...input,id:skill[1]})});
 if(skill&&!skill[1]&&method==='POST'){json(response,201,{skill:library.skills.create(user,input,request.headers['idempotency-key'])});return true;}
 if(skill?.[1]&&!skill[2]&&method==='PATCH')return reply({skill:library.skills.update(user,skill[1],input,request.headers['idempotency-key'])});
 return false;
}
