import { lookup as dnsLookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { Readable } from 'node:stream';
import { fail } from './store.mjs';

const blocked = () => fail(400, 'unsafe_connection_url', 'Use a public HTTPS service URL without credentials, query or fragment.');
function publicAddress(address) {
 if (isIP(address) === 4) {
  const [a,b,c] = address.split('.').map(Number);
  return !(a===0||a===10||a===127||a>=224||(a===100&&b>=64&&b<=127)||(a===169&&b===254)||(a===172&&b>=16&&b<=31)||(a===192&&(b===0||b===168||(b===88&&c===99)))||(a===198&&(b===18||b===19||(b===51&&c===100)))||(a===203&&b===0&&c===113));
 }
 // Conservatively accept global unicast IPv6, excluding documentation,
 // transition and IANA special-purpose allocations. Mapped IPv4 is rejected.
 if (isIP(address) === 6) {
  const canonical = new URL(`https://[${address}]/`).hostname.slice(1,-1);
  const parts=canonical.split(':');const first=parseInt(parts[0],16),second=parseInt(parts[1]||'0',16);
  return first>=0x2000&&first<=0x3fff&&first!==0x2002&&!(first===0x2001&&(second<0x200||second===0xdb8))&&!(first===0x3fff&&second<0x1000);
 }
 return false;
}
const loopback = address => address==='::1'||(isIP(address)===4&&address.split('.')[0]==='127');

/** All server, discovery, token and registration requests cross this boundary.
 * Node's request lookup is pinned to the address set already checked here, so
 * DNS cannot change between validation and connect. No redirect is followed.
 * Network overrides are possible only inside Node's explicit test runner. */
export function connectionNetwork(options = {}, fetchImpl) {
 const testing = !!process.env.NODE_TEST_CONTEXT;
 if(fetchImpl===globalThis.fetch)fetchImpl=undefined;
 if ((options.test_network || fetchImpl) && !testing) throw new Error('Connection network overrides are test-only.');
 const testNetwork=testing?options.test_network:null;
 let managedEndpoint=null;
 if(options.managed_endpoint){try{const u=new URL(options.managed_endpoint);if(!['http:','https:'].includes(u.protocol)||!loopback(u.hostname.replace(/^\[|\]$/g,''))||u.username||u.password||u.search||u.hash||u.href.length>2048)throw new Error();managedEndpoint=u.href;}catch{throw new Error('Managed MCP must use a credential-free exact loopback endpoint.');}}
 const timeout=Math.min(30000,Math.max(100,Number(options.timeout_ms)||10000));
 // Setup (DNS, connect, initialize, discovery) and one approved tool call are separate budgets:
 // a slow remote tool must not be cut off by the time its connection handshake already used.
 const callTimeout=Math.min(120000,Math.max(timeout,Number(options.call_timeout_ms)||30000));
 function parse(value,{endpoint=false}={}) {
  let url;try {url=new URL(String(value));}catch{blocked();}
  const hostname=url.hostname.replace(/^\[|\]$/g,'');
  if(managedEndpoint){if(url.href!==managedEndpoint)blocked();return url;}
  if(url.username||url.password||url.hash||(endpoint&&url.search)||url.href.length>2048||!hostname||hostname.endsWith('.')||/[\s\0]/.test(url.href))blocked();
  if(url.protocol!=='https:'&&!(testNetwork?.allow_loopback&&url.protocol==='http:'&&loopback(hostname)))blocked();
  if(isIP(hostname)&&!publicAddress(hostname)&&!(testNetwork?.allow_loopback&&loopback(hostname)))blocked();
  if(!isIP(hostname)&&(!hostname.includes('.')||/\.(localhost|local|internal|home|lan)$/i.test(hostname)))blocked();
  return url;
 }
 async function validate(value,options) {
  const url=parse(value,options);const hostname=url.hostname.replace(/^\[|\]$/g,'');
  if(managedEndpoint)return {url,addresses:[{address:hostname,family:isIP(hostname)}]};
  let addresses;
  if(isIP(hostname))addresses=[{address:hostname,family:isIP(hostname)}];
  else {
   try {addresses=await Promise.race([(testNetwork?.lookup||dnsLookup)(hostname,{all:true,verbatim:true}),new Promise((_,reject)=>{const timer=setTimeout(()=>reject(new Error('DNS timeout')),timeout);timer.unref();})]);}catch{fail(502,'connection_unavailable','The service address could not be verified.');}
  }
  if(!Array.isArray(addresses)||!addresses.length||addresses.length>32||addresses.some(x=>!publicAddress(x.address)&&!(testNetwork?.allow_loopback&&loopback(x.address))))blocked();
  return {url,addresses};
 }
 async function fetchSafe(value,init={},budget=timeout,limit=1024*1024) {
  const {url,addresses}=await validate(value);
  const signal=init.signal?AbortSignal.any([init.signal,AbortSignal.timeout(budget)]):AbortSignal.timeout(budget);
  const headers=new Headers(init.headers);
  // Never accept ambient browser cookies, caller Host overrides or proxies.
  for(const header of ['cookie','host','proxy-authorization'])headers.delete(header);
  let response;
  if(fetchImpl)response=await fetchImpl(url,{...init,headers,redirect:'manual',signal});
  else response=await new Promise((resolve,reject)=>{
   const request=(url.protocol==='https:'?httpsRequest:httpRequest)(url,{method:init.method||'GET',headers:Object.fromEntries(headers),signal,agent:false,lookup:(_hostname,opts,callback)=>{if(typeof opts==='function'){callback=opts;opts={};}const chosen=addresses[0];callback(null,opts?.all?addresses:chosen.address,chosen.family);}},incoming=>{
    try {
    if(!Number.isInteger(incoming.statusCode)||incoming.statusCode<200||incoming.statusCode>599)fail(502,'connection_invalid_response','The service returned an unsupported response.');
    const bodyless=[204,205,304].includes(incoming.statusCode)||init.method==='HEAD';
    const resultHeaders=new Headers();for(const [key,value]of Object.entries(incoming.headers))if(value!==undefined)resultHeaders.set(key,Array.isArray(value)?value.join(', '):value);
    const result=new Response(bodyless?null:Readable.toWeb(incoming),{status:incoming.statusCode,headers:resultHeaders});Object.defineProperty(result,'url',{value:url.href});
    if(bodyless)incoming.resume();resolve(result);
    } catch(error) { incoming.destroy();reject(error); }
   });
   request.on('error',reject);if(init.body!==undefined&&init.body!==null)request.write(init.body instanceof URLSearchParams?init.body.toString():init.body);request.end();
  });
  if(response.status>=300&&response.status<400) {await response.body?.cancel();fail(502,'connection_redirect_denied','The service redirected this request. Enter its final public HTTPS endpoint.');}
  if(Number(response.headers.get('content-length'))>limit){await response.body?.cancel();fail(502,'connection_response_too_large','The service response exceeds the connection limit.');}
  if(response.body){let received=0;const limited=response.body.pipeThrough(new TransformStream({transform(chunk,controller){received+=chunk.byteLength;if(received>limit)throw new Error('Remote response exceeds budget');controller.enqueue(chunk);}}));const bounded=new Response(limited,{status:response.status,headers:response.headers});Object.defineProperty(bounded,'url',{value:url.href});return bounded;}
  return response;
 }
 return {parse,validate,fetch:fetchSafe,fetchCall:(value,init)=>fetchSafe(value,init,callTimeout),fetchAudio:(value,init,limit=16*1024*1024)=>fetchSafe(value,init,callTimeout,limit),timeout,callTimeout};
}
