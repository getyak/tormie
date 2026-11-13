import {isIP} from 'node:net';

// Enable only for the production listener reachable exclusively by the local
// Cloudflare connector. The edge replaces CF-Connecting-IP; X-Forwarded-For is
// never trusted. Direct or non-loopback callers keep their socket address.
export function clientAddress(request,trustCloudflareProxy=false){
 const peer=request.socket?.remoteAddress||'unknown';
 if(!trustCloudflareProxy||!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(peer))return peer;
 const value=request.headers?.['cf-connecting-ip'];
 return typeof value==='string'&&isIP(value)?value:peer;
}
