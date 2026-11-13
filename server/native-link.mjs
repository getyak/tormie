import { randomBytes } from 'node:crypto';
import { fail, sha } from './store.mjs';
// A handoff grants only one provider-link start, never data or session access.
// Volatile storage deliberately invalidates pending handoffs after a restart.
export class NativeLinkTickets {
  constructor({store,oauth,now=Date.now}) { this.store=store;this.oauth=oauth;this.now=now;this.pending=new Map();this.completions=new Map(); }
  issue(session,input,origin) {
    if(session?.kind!=='session')fail(403,'session_required','Sign in before linking a provider.');
    if(!['google','apple'].includes(input.provider)||!this.oauth.isConfigured(input.provider))fail(503,'oauth_not_configured','This sign-in provider is unavailable.');
    if(input.redirect_uri!==undefined&&input.redirect_uri!=='tormie://auth-callback')fail(400,'invalid_return_location','The sign-in return location is not allowed.');
    this.verify(session.hash,session.user_id);
    const now=this.now();for(const [key,value] of this.pending)if(value.expires<=now||value.hash===session.hash)this.pending.delete(key);
    if(this.pending.size>=256)fail(429,'too_many_requests','Try linking again shortly.');
    const ticket=randomBytes(32).toString('base64url'),expires=now+60000;
    this.pending.set(sha(ticket),{origin,hash:session.hash,user:session.user_id,provider:input.provider,expires});
    const url=new URL('/api/v1/auth/link/native/start',origin);url.searchParams.set('ticket',ticket);
    return {url:url.href,expires_at:new Date(expires).toISOString()};
  }
  finish(result,origin) {
    this.verify(result.linkSessionHash,result.user.id);
    const now=this.now();for(const [key,value] of this.completions)if(value.expires<=now||value.hash===result.linkSessionHash)this.completions.delete(key);
    if(this.completions.size>=256)fail(429,'too_many_requests','Try linking again shortly.');
    const code=randomBytes(32).toString('base64url');
    this.completions.set(sha(code),{origin,hash:result.linkSessionHash,user:result.user.id,expires:now+60000});
    return code;
  }
  complete(session,input,origin) {
    if(session?.kind!=='session')fail(403,'session_required','Use the initiating sign-in to complete this link.');
    if(typeof input.code!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(input.code))fail(400,'link_completion_invalid','Start linking again from Tormie.');
    const key=sha(input.code),flow=this.completions.get(key);this.completions.delete(key);
    if(!flow||flow.expires<=this.now()||flow.origin!==origin)fail(400,'link_completion_expired','This provider-link completion expired. Start again.');
    if(flow.hash!==session.hash||flow.user!==session.user_id)fail(409,'user_context_mismatch','Complete linking in the account session that started it.');
    this.verify(flow.hash,flow.user);
    return {user:this.store.publicUser(flow.user),session:{expires_at:session.expires_at,realm:origin}};
  }
  verify(hash,user) {
    if(!this.store.db.prepare("SELECT hash FROM sessions WHERE hash=? AND user_id=? AND kind='session' AND expires_at>?").get(hash,user,new Date(this.now()).toISOString()))fail(401,'link_session_expired','Sign in again before linking a provider.');
  }
  consume(ticket,origin,browserSession=null) {
    if(typeof ticket!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(ticket))fail(400,'link_ticket_invalid','Start linking again from Tormie.');
    const key=sha(ticket),flow=this.pending.get(key);this.pending.delete(key);
    if(!flow||flow.expires<=this.now()||flow.origin!==origin)fail(400,'link_ticket_expired','This provider-link request expired. Start again.');
    if(browserSession&&browserSession.user_id!==flow.user)fail(409,'user_context_mismatch','The browser is signed in to a different account.');
    this.verify(flow.hash,flow.user);
    return this.oauth.start(flow.provider,{origin,linkUserId:flow.user,linkSessionHash:flow.hash,client:'native',nativeRedirect:'tormie://auth-callback'});
  }
}
