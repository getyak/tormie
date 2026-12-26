import { activeTranslator } from './interface-language.mjs';
const say = (key, args) => activeTranslator()(key, args);
const key=value=>value?JSON.stringify([value.origin,value.userId,value.generation,value.workspaceKey]):'';
export function createCaptionTransport({getIdentity,path='/api/v1/voice/live'}={}) {
  const client=crypto.randomUUID();let attempt=0;
  return async({identity,signal,onEvent})=>{
    const owner=key(identity);if(!owner||owner!==key(getIdentity())||signal?.aborted)throw new Error(say('live.accountChangedBeforeStart'));
    const target=new URL(path,location.origin);target.protocol=target.protocol==='https:'?'wss:':'ws:';
    target.searchParams.set('owner',identity.userId);target.searchParams.set('client',client);target.searchParams.set('attempt',String(++attempt));
    if(identity.workspaceKey){target.searchParams.set('workspace',identity.workspaceKey);target.searchParams.set('epoch',String(identity.generation));}
    const socket=new WebSocket(target);socket.binaryType='arraybuffer';let stopped=false;
    const current=()=>!stopped&&!signal?.aborted&&owner===key(getIdentity());
    const cancel=()=>{stopped=true;socket.close();signal?.removeEventListener('abort',cancel);};
    signal?.addEventListener('abort',cancel,{once:true});
    socket.addEventListener('message',event=>{
      if(!current()){cancel();return;}
      try{const value=JSON.parse(event.data);if(['ready','caption','error'].includes(value.type))onEvent(value);}catch{onEvent({type:'error',message:say('live.readFailed')});cancel();}
    });
    socket.addEventListener('close',()=>{if(current())onEvent({type:'error',message:say('live.stopped')});signal?.removeEventListener('abort',cancel);});
    await new Promise((resolve,reject)=>{socket.addEventListener('open',()=>{if(current())resolve();else{cancel();reject(new Error(say('live.accountChanged')));}},{once:true});socket.addEventListener('error',()=>{cancel();reject(new Error(say('live.connectFailed')));},{once:true});});
    return {
      drainsFinal:true,
      bufferedAmount(){return socket.bufferedAmount;},
      sendPCM(bytes){if(!current()||socket.readyState!==WebSocket.OPEN||socket.bufferedAmount>64000){cancel();throw new Error(say('live.paused'));}socket.send(bytes);},
      finish(){if(current()&&socket.readyState===WebSocket.OPEN){socket.send(JSON.stringify({type:'finish'}));}},
      cancel,
    };
  };
}
