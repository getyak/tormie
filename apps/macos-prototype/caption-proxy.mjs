import WebSocket,{WebSocketServer} from 'ws';
const deny=(socket,status)=>socket.end('HTTP/1.1 '+status+' Rejected\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
export function installCaptionProxy({server,account,getOrigin,cookie}) {
  const clients=new Set(),bridge=new WebSocketServer({noServer:true,maxPayload:12800,perMessageDeflate:false});
  const upgrade=async(request,socket,head)=>{
    const origin=getOrigin(),target=new URL(request.url,origin||'http://127.0.0.1');
    const call=target.pathname==='/api/live-call';
    if(!call&&target.pathname!=='/api/live-captions'){deny(socket,404);return;}
    try{
      const seen=new Set();for(const [name] of target.searchParams){if(!(call?['owner','workspace','epoch']:['owner','client','attempt','workspace','epoch']).includes(name)||seen.has(name))throw new Error();seen.add(name);}
      const authorized=String(request.headers.cookie||'').split(';').some(value=>value.trim()==='tormie_proto='+cookie);
      const session=account.session,store=account.store,epoch=account.epoch,signal=account.controller.signal;
      const valid=()=>account.status==='signed_in'&&account.session===session&&account.store===store&&account.epoch===epoch&&!signal.aborted&&Date.parse(session?.expiresAt)>Date.now();
      if(!origin||request.headers.origin!==origin||request.headers.host!==new URL(origin).host||!authorized){deny(socket,403);return;}
      if(!valid()||target.searchParams.get('workspace')!==account.workspaceKey||target.searchParams.get('epoch')!==String(epoch)||target.searchParams.get('owner')!==session.user.id){deny(socket,409);return;}
      const client=target.searchParams.get('client'),attempt=target.searchParams.get('attempt');
      if(!call&&(!/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(client||'')||!/^[1-9]\d{0,8}$/.test(attempt||''))){deny(socket,400);return;}
      await account.verifySession(epoch);
      if(!valid()||socket.destroyed){deny(socket,409);return;}
      bridge.handleUpgrade(request,socket,head,downstream=>{
        const remote=new URL(call?'/api/v1/voice/call':'/api/v1/voice/live',account.origin);remote.protocol=remote.protocol==='https:'?'wss:':'ws:';
        const upstream=new WebSocket(remote,{handshakeTimeout:10000,maxPayload:65536,perMessageDeflate:false,headers:{Authorization:'Bearer '+session.token,'X-Tormie-User-ID':session.user.id,...(call?{}:{'X-Tormie-Caption-Client':client,'X-Tormie-Caption-Attempt':attempt})}});
        let ended=false;
        const close=()=>{if(ended)return;ended=true;clearInterval(timer);clients.delete(close);signal.removeEventListener('abort',close);upstream.terminate();downstream.terminate();};
        let heard=Date.now(),ping=heard;
        if(call)downstream.on('pong',()=>{heard=Date.now();});
        const timer=setInterval(()=>{
          if(!valid() || (call && Date.now()-heard>15000))return close();
          if(call && Date.now()-ping>5000 && downstream.readyState===WebSocket.OPEN){
            downstream.ping();ping=Date.now();
          }
        },500);timer.unref();clients.add(close);signal.addEventListener('abort',close,{once:true});
        if(call)upstream.once('open',()=>{
          if(!valid()||downstream.readyState!==WebSocket.OPEN)return close();
          downstream.send('{"type":"connected"}');
        });
        downstream.on('message',(bytes,binary)=>{
          if(!valid()||upstream.readyState!==WebSocket.OPEN||upstream.bufferedAmount>512000){close();return;}
          if(call){
            if(bytes.length>(binary?9600:2048)||upstream.bufferedAmount>96000)return close();
            upstream.send(bytes,{binary});return;
          }
          if(binary){if(bytes.length<2||bytes.length>12800||bytes.length%2){close();return;}upstream.send(bytes,{binary:true});}
          else{try{if(bytes.length>128||JSON.parse(bytes.toString()).type!=='finish')throw new Error();upstream.send(bytes,{binary:false});}catch{close();}}
        });
        upstream.on('message',(bytes,binary)=>{
          if(!valid()||(binary&&(!call||bytes.length>9600))||bytes.length>65536||downstream.bufferedAmount>64000){close();return;}
          if(downstream.readyState===WebSocket.OPEN)downstream.send(binary?bytes:bytes.toString(),{binary});
        });
        const failed=()=>{if(!call&&valid()&&downstream.readyState===WebSocket.OPEN)downstream.send(JSON.stringify({type:'error',message:'Live text could not connect. Your original recording is kept.'}));close();};
        // A reset here can drop the last queued caption in WKWebView. Send
        // a normal close frame behind it while the same session is still valid.
        upstream.on('error',failed);upstream.on('close',()=>{
          if(ended)return;
          if(!valid()||downstream.readyState!==WebSocket.OPEN){close();return;}
          downstream.close();
          const drain=setTimeout(close,1500);
          drain.unref();
          downstream.once('close',()=>clearTimeout(drain));
        });downstream.on('error',close);downstream.on('close',close);
      });
    }catch{deny(socket,401);}
  };
  server.on('upgrade',upgrade);
  return {close(){server.off('upgrade',upgrade);for(const close of [...clients])close();bridge.close();}};
}
