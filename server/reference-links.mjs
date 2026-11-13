import {fail} from './store.mjs';
const denied=new Set(['token','accesstoken','refreshtoken','idtoken','apikey','secret','clientsecret','password','authorization','authtoken','credential','credentials','signature','sig','jwt','sessionkey','accesskey']);
function credentialKey(value){
 let decoded=value;
 try {for(let i=0;i<2;i++){const next=decodeURIComponent(decoded);if(next===decoded)break;decoded=next;}}catch{return true;}
 const key=decoded.toLowerCase().replace(/[^a-z0-9]/g,'');
 return denied.has(key)||key.endsWith('token')||key.startsWith('xamz')||key.startsWith('xgoogcredential')||key.startsWith('xgoogsignature');
}
export function referenceURL(value){
 let url;try{url=new URL(value);}catch{}
 if(typeof value!=='string'||value.length>2048||!url||url.protocol!=='https:'||url.username||url.password||[...url.searchParams.keys(),...new URLSearchParams(url.hash.slice(1).replaceAll('?','&')).keys()].some(credentialKey))fail(400,'invalid_reference_link','Use a labeled HTTPS reference without credentials or access-token parameters.');
 return url.href;
}
