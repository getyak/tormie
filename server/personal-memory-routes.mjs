import {z} from 'zod';
import {fail} from './store.mjs';

const id=z.string().uuid();
const selection=z.strictObject({id,revision:z.number().int().positive(),follow:z.boolean().default(false)});
const action=z.discriminatedUnion('action',[
  z.strictObject({action:z.literal('settings'),settings:z.strictObject({
    notes:z.boolean(),messages:z.boolean(),chat:z.boolean(),timezone:z.string().min(1).max(80)
  })}),
  z.strictObject({action:z.literal('save'),id:id.optional(),revision:z.number().int().positive().optional(),
    section:z.enum(['now','ongoing']),value:z.string().trim().min(1).max(500),scope:z.string().trim().max(80).optional(),
    until:z.string().datetime({offset:true}).optional()}),
  z.strictObject({action:z.literal('forget'),id,revision:z.number().int().positive(),prevent_again:z.boolean().optional()}),
  z.strictObject({action:z.literal('allow_topic'),topic:z.string().trim().regex(/^[a-z][a-z0-9_.-]{0,63}$/)}),
  z.strictObject({action:z.literal('resolve'),id,revision:z.number().int().positive(),resolution:z.enum(['replace','keep','discard'])}),
  z.strictObject({action:z.literal('merge'),id,revision:z.number().int().positive(),
    into:id,into_revision:z.number().int().positive()}),
  z.strictObject({action:z.literal('split'),id,revision:z.number().int().positive()}),
  z.strictObject({action:z.literal('reopen'),id,revision:z.number().int().positive()}),
  z.strictObject({action:z.literal('retry')}),
  z.strictObject({action:z.literal('history_preview')}),
  z.strictObject({action:z.literal('backfill'),limit:z.number().int().min(1).max(20).optional()}),
  z.strictObject({action:z.literal('cancel_history')}),
  z.strictObject({action:z.literal('preview_grant'),selection:z.array(selection).min(1)}),
  z.strictObject({action:z.literal('grant'),name:z.string().trim().min(1).max(100),days:z.number().int().min(1).max(90),
    selection:z.array(selection).min(1)}),
  z.strictObject({action:z.literal('revoke'),id:z.string().regex(/^[\da-f]{24}$/)})
]);

export async function personalMemoryRoute(memory,request,response,{session,path,method,json,data,reauth,url}){
  const user=session.user_id;
  response.setHeader('Cache-Control','private, no-store');
  if(path==='/profile'){
    if(method!=='GET'||session.kind!=='api'||session.scopes.length!==1||session.scopes[0]!=='profile:read')
      fail(403,'profile_denied','Use a dedicated read-only profile connection.');
    if(request.headers['x-tormie-user-id']!==user)fail(409,'user_context_required','Specify the approved account.');
    if([...url.searchParams.keys()].some(k=>k!=='if_revision')||url.searchParams.getAll('if_revision').length>1)
      fail(400,'invalid_profile_query','Use only if_revision.');
    const view=memory.profile(session);
    return json(response,200,url.searchParams.get('if_revision')===view.revision
      ?{schema:view.schema,revision:view.revision,unchanged:true}:view);
  }
  if(session.kind!=='session')fail(403,'session_required','Open Memory in your signed-in Library.');
  if(method==='POST'&&path.startsWith('/personal-memory/cards/')){
    const action=path.slice('/personal-memory/cards/'.length);
    if(!['save','dismiss','undo'].includes(action))fail(404,'not_found','Unknown Memory card action.');
    const input=await data(request,16000);
    const current=reauth();
    if(current.user_id!==user||current.kind!=='session')fail(403,'session_required','Sign in again.');
    const idempotency=request.headers['idempotency-key'];
    if(typeof idempotency!=='string'||!/^[\x21-\x7e]{1,200}$/.test(idempotency))fail(400,'idempotency_required','Use a stable Idempotency-Key for this Memory decision.');
    return json(response,200,memory.cards.decide(user,action,input,idempotency));
  }
  if(method==='GET'&&path==='/personal-memory')return json(response,200,memory.inspect(user));
  if(method==='GET'&&path.startsWith('/personal-memory/'))return json(response,200,memory.detail(user,path.slice('/personal-memory/'.length)));
  if(method!=='POST'||path!=='/personal-memory')fail(404,'not_found','Unknown Memory operation.');
  const parsed=action.safeParse(await data(request,65536));
  if(!parsed.success)fail(400,'invalid_memory','Check the selected details.');
  const input=parsed.data;
  const current=reauth();
  if(current.user_id!==user||current.kind!=='session')fail(403,'session_required','Sign in again.');
  const result=memory.store.transaction(()=>{
    switch(input.action){
      case 'settings': memory.configure(user,input.settings);break;
      case 'save': case 'forget': memory.edit(user,input);break;
      case 'allow_topic': memory.allowTopic(user,input.topic);break;
      case 'resolve': memory.resolve(user,input);break;
      case 'merge': memory.merge(user,input);break;
      case 'split': memory.split(user,input);break;
      case 'reopen': memory.reopen(user,input);break;
      case 'history_preview': return memory.historyPreview(user);
      case 'backfill': memory.backfill(user,input.limit);break;
      case 'cancel_history': memory.cancelHistory(user);break;
      case 'retry':memory.retry(user);break;
      case 'preview_grant': return memory.previewShare(user,input.selection);
      case 'grant':return memory.issue(user,input);
      case 'revoke':
        memory.db.prepare(`DELETE FROM sessions WHERE user_id=? AND substr(hash,1,24)=?
          AND hash IN (SELECT hash FROM personal_grants WHERE user_id=?)`).run(user,input.id,user);
        break;
    }
  });
  return json(response,200,result||memory.inspect(user));
}
