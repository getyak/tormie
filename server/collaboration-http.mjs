import {fail,validateID} from './store.mjs';

export async function collaborationRoute(tools,request,response,{path,method,session,json,data,remoteChat}) {
  if (!path.startsWith('/agent-hosts') && path !== '/agent-directory' && !path.startsWith('/agent-delegations/')) return false;
  if (session.kind !== 'session') fail(403,'session_required','Use an interactive sign-in for Agent collaboration.');
  const user=session.user_id,hash=session.hash;
  if(path==='/agent-directory'&&method==='GET'){json(response,200,{agents:tools.listAgents(user)});return true;}
  if(path==='/agent-hosts'&&method==='POST'){json(response,200,tools.registerHost(user,hash,await data(request)));return true;}
  const settings=path.match(/^\/agent-hosts\/([^/]+)\/settings\/(claim|([^/]+)\/result)$/);
  if(settings&&method==='POST'&&tools.remoteSettings){
    validateID(settings[1]);const input=await data(request);
    json(response,200,settings[2]==='claim'?tools.remoteSettings.claim(user,hash,settings[1]):tools.remoteSettings.complete(user,hash,settings[1],validateID(settings[3]),input));return true;
  }
  const toolPath=path.match(/^\/agent-hosts\/([^/]+)\/chats\/([^/]+)\/tools\/(discover|check|call)$/);
  if(toolPath&&method==='POST'&&remoteChat?.tools){
    validateID(toolPath[1]);validateID(toolPath[2]);const input=await data(request);
    const operation=toolPath[3]==='call'?'invoke':toolPath[3];
    const result=await remoteChat.tools[operation](user,hash,toolPath[1],toolPath[2],input);
    json(response,200,result);return true;
  }
  const chat=path.match(/^\/agent-hosts\/([^/]+)\/chats\/(claim|([^/]+)\/result)$/);
  if(chat&&method==='POST'&&remoteChat){
    validateID(chat[1]);const input=await data(request);
    const {review_runtime,...result}=input;
    json(response,200,chat[2]==='claim'?remoteChat.claim(user,hash,chat[1]):{task:remoteChat.complete(user,hash,chat[1],validateID(chat[3]),result,review_runtime)});return true;
  }
  const host=path.match(/^\/agent-hosts\/([^/]+)(?:\/(heartbeat|claim|tasks\/([^/]+)\/result))?$/);
  if(host){
    validateID(host[1]);
    if(!host[2]&&method==='DELETE'){json(response,200,tools.revokeHost(user,hash,host[1]));return true;}
    if(method==='POST'&&host[2]==='heartbeat'){
      const body=await data(request);
      const leases=body?.chat_leases;
      if(leases!==undefined)delete body.chat_leases;
      const result=tools.heartbeatHost(user,hash,host[1],body);
      if(remoteChat?.renew){
        remoteChat.renew(user,host[1],leases);
        result.renewable_chats=true;
      }
      remoteChat?.reconcile();
      result.cancel_task_ids.push(...(remoteChat?.cancelIDs(user,host[1])||[]));
      json(response,200,result);return true;
    }
    if(method==='POST'&&host[2]==='claim'){await data(request);json(response,200,tools.claimTask(user,hash,host[1]));return true;}
    if(method==='POST'&&host[3]){validateID(host[3]);json(response,200,{task:tools.completeTask(user,hash,host[1],host[3],await data(request))});return true;}
  }
  const task=path.match(/^\/agent-delegations\/([^/]+)$/);
  if(task&&method==='GET'){validateID(task[1]);tools.reconcile();json(response,200,{task:tools.getTask(user,task[1])});return true;}
  return false;
}
