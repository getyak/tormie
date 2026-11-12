import {createServer} from 'node:http';
import {defaultServiceOrigin} from '../apps/macos-prototype/service-transport.mjs';
function sharedOrigin(value){const url=new URL(value);if(url.protocol!=='https:'||url.username||url.password||url.pathname!=='/'||url.search||url.hash)throw new Error('Use the canonical shared HTTPS origin without credentials or a path.');return url.origin;}
export function webEntryMode(config={},env=process.env){
 if(config.public_url||env.TORMIE_LOCAL_SERVICE==='1')return {kind:'service'};
 return {kind:'shared',origin:sharedOrigin(config.shared_service_url||defaultServiceOrigin)};
}
// Navigation handoff preserves the canonical browser cookie and OAuth origin.
// No local service session, account database or credential proxy is created.
export function createSharedWorkspaceEntry(value){
 const origin=sharedOrigin(value);
 return createServer((request,response)=>{
  response.setHeader('Cache-Control','no-store');response.setHeader('Referrer-Policy','no-referrer');response.setHeader('X-Content-Type-Options','nosniff');
  if(!['GET','HEAD'].includes(request.method)){response.writeHead(405,{Allow:'GET, HEAD'}).end('Open the shared workspace before signing in.');return;}
  const path=new URL(request.url,'http://127.0.0.1');
  if(path.pathname.startsWith('/api/')){response.writeHead(503,{'Content-Type':'application/json'}).end(JSON.stringify({error:{code:'shared_workspace_required',message:'Open the shared workspace to use your account.'}}));return;}
  response.writeHead(302,{Location:origin+path.pathname+path.search}).end();
 });
}
