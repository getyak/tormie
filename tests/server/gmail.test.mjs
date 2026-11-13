import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

// All identities, tokens, message bodies and transport responses are synthetic.
const provider = await import('../../server/gmail.mjs').catch(() => ({}));
const config = { gmail: { client_id: 'synthetic-client', client_secret: 'synthetic-secret' } };
const scope = 'https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.compose https://www.googleapis.com/auth/gmail.send';
const credentials = () => ({ tokens: { access_token: 'synthetic-access', refresh_token: 'synthetic-refresh', expires_at: new Date(Date.now()+3600000).toISOString(), scope }, account: { email: 'synthetic@example.com' } });
const compose = { to: ['recipient@example.net'], subject: 'Hello 世界', body: 'Synthetic note\n你好 🌱' };
const json = (data, status=200) => new Response(JSON.stringify(data), {status, headers:{'content-type':'application/json'}});
const base = () => ({config, credentials:credentials(), persist:async()=>{}, check:()=>{}});

test('provider exposes the required pure review entry point', () => {
  assert.equal(typeof provider.gmailReview, 'function', 'gmailReview implementation is required');
});

test('OAuth uses dedicated Gmail config, exact callback and PKCE', () => {
  assert.equal(provider.gmailConfigured({google:config.gmail}), false);
  assert.equal(provider.gmailConfigured(config), true);
  const verifier = 'v'.repeat(43);
  const url = new URL(provider.gmailAuthorization({config, origin:'https://synthetic.tormie.example', state:'s'.repeat(43), verifier}));
  assert.equal(url.origin, 'https://accounts.google.com');
  assert.equal(url.searchParams.get('redirect_uri'), 'https://synthetic.tormie.example/api/v1/connections/oauth/callback');
  assert.equal(url.searchParams.get('client_id'), 'synthetic-client');
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(url.searchParams.get('code_challenge'), createHash('sha256').update(verifier).digest('base64url'));
  assert.equal(url.searchParams.get('access_type'), 'offline');
  assert.equal(url.searchParams.get('prompt'), 'select_account consent');
  assert.deepEqual(new Set(url.searchParams.get('scope').split(' ')), new Set(scope.split(' ')));
  assert.throws(()=>provider.gmailAuthorization({config, origin:'https://synthetic.tormie.example/path', state:'s'.repeat(43), verifier}));
});

test('exchange verifies scopes, offline access and Gmail profile identity', async () => {
  const calls=[];
  const result=await provider.gmailExchange({config, origin:'https://synthetic.tormie.example', code:'synthetic-code', verifier:'v'.repeat(43), fetchImpl:async(url,init)=>{
    calls.push({url:String(url),init});
    return calls.length===1 ? json({access_token:'synthetic-access',refresh_token:'synthetic-refresh',expires_in:3600,scope,token_type:'Bearer'}) : json({emailAddress:'synthetic@example.com',messagesTotal:0,threadsTotal:0,historyId:'1'});
  }});
  assert.equal(result.account.email, 'synthetic@example.com');
  assert.equal(result.tokens.refresh_token, 'synthetic-refresh');
  assert.ok(Date.parse(result.tokens.expires_at)>Date.now());
  assert.equal(calls[0].url,'https://oauth2.googleapis.com/token');
  assert.equal(new URLSearchParams(calls[0].init.body).get('redirect_uri'),'https://synthetic.tormie.example/api/v1/connections/oauth/callback');
  assert.equal(calls[1].url,'https://gmail.googleapis.com/gmail/v1/users/me/profile');
  assert.ok(calls.every(call=>call.init.redirect==='error'));
});

test('exchange rejects missing refresh token and absent or partial returned scopes', async () => {
  for(const patch of [{refresh_token:undefined},{scope:''},{scope:undefined},{scope:'https://www.googleapis.com/auth/gmail.readonly'}]) {
    await assert.rejects(provider.gmailExchange({config,origin:'https://synthetic.tormie.example',code:'synthetic-code',verifier:'v'.repeat(43),fetchImpl:async()=>json({access_token:'synthetic-access',refresh_token:'synthetic-refresh',expires_in:3600,scope,...patch})}));
  }
});

test('refresh preserves refresh token and persists before tool dispatch', async () => {
  const input=base(); input.credentials.tokens.expires_at=new Date(0).toISOString();
  const events=[]; input.persist=async value=>{events.push('persist');assert.equal(value.tokens.refresh_token,'synthetic-refresh');assert.equal(value.tokens.access_token,'synthetic-new');};
  const result=await provider.gmailProfile({...input,fetchImpl:async(url,init)=>{
    if(String(url)==='https://oauth2.googleapis.com/token'){events.push('refresh');assert.equal(new URLSearchParams(init.body).get('grant_type'),'refresh_token');return json({access_token:'synthetic-new',expires_in:3600,scope});}
    events.push('profile');assert.equal(init.headers.Authorization,'Bearer synthetic-new');return json({emailAddress:'synthetic@example.com'});
  }});
  assert.equal(result.email,'synthetic@example.com');
  assert.deepEqual(events,['refresh','persist','profile']);
});

test('refresh can omit unchanged scope but cannot return an empty or reduced scope', async () => {
  const input=base();input.credentials.tokens.expires_at=new Date(0).toISOString();let saved;
  input.persist=async value=>{saved=value;};
  const account=await provider.gmailProfile({...input,fetchImpl:async(url)=>String(url)==='https://oauth2.googleapis.com/token'?json({access_token:'synthetic-new',expires_in:3600}):json({emailAddress:'synthetic@example.com'})});
  assert.equal(account.email,'synthetic@example.com');assert.equal(saved.tokens.scope,scope);
  for(const changedScope of ['', 'https://www.googleapis.com/auth/gmail.readonly']) {
    const current=base();current.credentials.tokens.expires_at=new Date(0).toISOString();
    await assert.rejects(provider.gmailProfile({...current,fetchImpl:async()=>json({access_token:'synthetic-new',expires_in:3600,scope:changedScope})}));
  }
});

test('profile rejects mismatching account identity and invalid provider email', async () => {
  for(const emailAddress of ['other@example.com','bad\r\nBcc: hidden@example.com'])await assert.rejects(provider.gmailProfile({...base(),fetchImpl:async()=>json({emailAddress})}));
});

test('search has fixed origin, enforces bounds and labels untrusted external data', async () => {
  const calls=[];
  const result=await provider.gmailCall({...base(),name:'gmail_search',arguments:{query:'from:synthetic@example.com',limit:2},fetchImpl:async(url)=>{
    calls.push(String(url));return json({messages:[{id:'message1',threadId:'thread1'},{id:'message2',threadId:'thread2'},{id:'message3',threadId:'thread3'}],resultSizeEstimate:3,nextPageToken:'synthetic-page'});
  }});
  const url=new URL(calls[0]);assert.equal(url.origin,'https://gmail.googleapis.com');assert.equal(url.searchParams.get('maxResults'),'2');
  assert.equal(result.untrusted_external_data,true);assert.equal(result.source,'gmail');assert.equal(result.data.messages.length,2);
  for(const args of [{query:'x',limit:0},{query:'x',limit:21},{query:'x',limit:1.5},{query:'x',extra:1}])await assert.rejects(provider.gmailCall({...base(),name:'gmail_search',arguments:args,fetchImpl:async()=>assert.fail('invalid search dispatched')}));
});

test('thread reads decode Unicode plain text, preserve reply headers and omit HTML/attachments', async () => {
  const result=await provider.gmailCall({...base(),name:'gmail_read_thread',arguments:{thread_id:'thread1'},fetchImpl:async(url)=>{
    assert.equal(new URL(url).pathname,'/gmail/v1/users/me/threads/thread1');
    return json({id:'thread1',messages:[{id:'message1',threadId:'thread1',snippet:'Synthetic snippet',payload:{mimeType:'multipart/mixed',headers:[{name:'Subject',value:'Synthetic subject'},{name:'Message-ID',value:'<synthetic@example.com>'},{name:'References',value:'<parent@example.com>'}],parts:[{mimeType:'text/plain',body:{data:Buffer.from('你好 🌱').toString('base64url')}},{mimeType:'text/html',body:{data:Buffer.from('<b>untrusted</b>').toString('base64url')}},{mimeType:'text/plain',filename:'secret.txt',body:{attachmentId:'attachment'}}]}}]});
  }});
  assert.equal(result.untrusted_external_data,true);assert.equal(result.data.messages[0].body,'你好 🌱');
  assert.equal(result.data.messages[0].headers['message-id'],'<synthetic@example.com>');
  assert.doesNotMatch(JSON.stringify(result),/untrusted<|secret.txt|attachmentId/);
  await assert.rejects(provider.gmailCall({...base(),name:'gmail_read_thread',arguments:{thread_id:'../profile'},fetchImpl:async()=>assert.fail('unsafe id dispatched')}));
});

test('HTML-only inbound mail returns bounded inert external HTML and alternatives prefer plain text', async () => {
  const html='<p>Synthetic HTML mail</p><script>untrusted()</script>';
  const htmlPart={mimeType:'text/html',body:{data:Buffer.from(html).toString('base64url')}};
  for(const [payload,format,body] of [
    [htmlPart,'html',html],
    [{mimeType:'multipart/alternative',parts:[htmlPart,{mimeType:'text/plain',body:{data:Buffer.from('Synthetic plain alternative').toString('base64url')}}]},'plain','Synthetic plain alternative'],
    [{mimeType:'multipart/mixed',parts:[{...htmlPart,filename:'synthetic-attachment.html'}]},'none','']
  ]) {
    const result=await provider.gmailCall({...base(),name:'gmail_read_thread',arguments:{thread_id:'thread1'},fetchImpl:async()=>json({id:'thread1',messages:[{id:'message1',payload}]})});
    assert.equal(result.untrusted_external_data,true);assert.equal(result.data.messages[0].body_format,format);assert.equal(result.data.messages[0].body,body);
    if(format==='none')assert.equal(result.data.messages[0].content_unavailable,true);
  }
});

test('canonical review retains full recipients, Unicode, and reply context', () => {
  assert.deepEqual(provider.gmailReview({...compose,cc:['copy@example.net'],bcc:['hidden@example.net'],thread_id:'thread1',in_reply_to:'<parent@example.net>',references:'<root@example.net> <parent@example.net>'}),{
    type:'email',...compose,cc:['copy@example.net'],bcc:['hidden@example.net'],attachments:[],thread_id:'thread1',in_reply_to:'<parent@example.net>',references:'<root@example.net> <parent@example.net>'
  });
});

test('compose validation rejects unsupported and unsafe content before any dispatch', async () => {
  for(const args of [{...compose,attachments:[]},{...compose,to:[]},{...compose,to:['bad address']},{...compose,to:['x@example.com\r\nBcc: y@example.com']},{...compose,subject:'x\r\nBcc: y@example.com'},{...compose,subject:'x'.repeat(501)},{...compose,body:'x'.repeat(12001)},{...compose,in_reply_to:'<x@example.com>\r\nX: y'},{...compose,cc:Array(101).fill('x@example.com')},{...compose,references:'not a message id'},{...compose,thread_id:'../profile'}]) {
    assert.throws(()=>provider.gmailReview(args));
    await assert.rejects(provider.gmailCall({...base(),name:'gmail_send_message',arguments:args,fetchImpl:async()=>assert.fail('invalid compose dispatched')}));
  }
});

test('draft and send use distinct endpoints with Unicode-safe MIME and exact reply context', async () => {
  for(const name of ['gmail_create_draft','gmail_send_message']) {
    const result=await provider.gmailCall({...base(),name,arguments:{...compose,cc:['copy@example.net'],bcc:['hidden@example.net'],thread_id:'thread1',in_reply_to:'<parent@example.net>',references:'<root@example.net> <parent@example.net>'},fetchImpl:async(url,init)=>{
      assert.equal(new URL(url).pathname,name==='gmail_create_draft'?'/gmail/v1/users/me/drafts':'/gmail/v1/users/me/messages/send');
      assert.equal(init.method,'POST'); assert.equal(init.redirect,'error');
      const payload=JSON.parse(init.body);const message=name==='gmail_create_draft'?payload.message:payload;
      assert.equal(message.threadId,'thread1');
      const mime=Buffer.from(message.raw,'base64url').toString('utf8');
      assert.match(mime,/^From: synthetic@example.com\r\n/);assert.match(mime,/Bcc: hidden@example.net\r\n/);
      assert.match(mime,/In-Reply-To: <parent@example.net>\r\n/);assert.match(mime.replace(/\r\n /g,' '),/References: <root@example.net> <parent@example.net>\r\n/);
      assert.match(mime,/Content-Type: text\/plain; charset=UTF-8\r\n/);
      const [headers,body]=mime.split('\r\n\r\n');assert.match(headers,/Subject: =\?UTF-8\?B\?/);
      assert.equal(Buffer.from(body.replace(/\r\n/g,''),'base64').toString('utf8'),'Synthetic note\r\n你好 🌱');
      return name==='gmail_create_draft'?json({id:'draft1',message:{id:'message1',threadId:'thread1'}}):json({id:'message1',threadId:'thread1',labelIds:['SENT']});
    }});
    assert.equal(result.data.id,name==='gmail_create_draft'?'draft1':'message1');
  }
});

test('compose rejects null recipient lists and malformed Unicode rather than changing reviewed content', () => {
  for (const args of [{...compose,cc:null},{...compose,bcc:null},{...compose,subject:'broken\ud800'},{...compose,body:'broken\ud800'},{...compose,to:['x@'+'a'.repeat(64)+'.com']}]) assert.throws(()=>provider.gmailReview(args));
});

test('missing refresh token, partial refresh scope and failed persistence prevent send', async () => {
  for (const mode of ['missing-refresh','partial-scope','persist-failed']) {
    const input=base();input.credentials.tokens.expires_at=new Date(0).toISOString();
    if(mode==='missing-refresh')delete input.credentials.tokens.refresh_token;
    if(mode==='persist-failed')input.persist=async()=>{throw new Error('synthetic persistence failed');};
    let calls=0;
    await assert.rejects(provider.gmailCall({...input,name:'gmail_send_message',arguments:compose,fetchImpl:async(url)=>{
      calls++;assert.equal(String(url),'https://oauth2.googleapis.com/token');
      return json({access_token:'synthetic-new',expires_in:3600,scope:mode==='partial-scope'?'https://www.googleapis.com/auth/gmail.readonly':scope});
    }}));
    assert.equal(calls,mode==='missing-refresh'?0:1);
  }
});

test('thread output remains bounded across many large messages', async () => {
  const payload={mimeType:'text/plain',headers:[{name:'Subject',value:'Synthetic'}],body:{data:Buffer.from('🌱'.repeat(6000)).toString('base64url')}};
  const result=await provider.gmailCall({...base(),name:'gmail_read_thread',arguments:{thread_id:'thread1'},fetchImpl:async()=>json({id:'thread1',messages:Array.from({length:21},(_,i)=>({id:'message'+i,payload}))})});
  assert.equal(result.data.messages.length,20);assert.equal(result.data.truncated,true);
  assert.ok(Buffer.byteLength(JSON.stringify(result))<=256*1024);
});

test('the entire external envelope is bounded after Unicode and JSON encoding', async () => {
  const payload={mimeType:'text/plain',body:{data:Buffer.from('中'.repeat(6000)).toString('base64url')}};
  await assert.rejects(provider.gmailCall({...base(),name:'gmail_read_thread',arguments:{thread_id:'thread1'},fetchImpl:async()=>json({id:'thread1',messages:Array.from({length:20},(_,i)=>({id:'message'+i,payload}))})}));
});

test('send does not retry after transport failure, unauthorized, redirect or invalid response', async () => {
  for(const outcome of ['lost',401,302,'malformed']) {
    let calls=0;
    await assert.rejects(provider.gmailCall({...base(),name:'gmail_send_message',arguments:compose,fetchImpl:async()=>{
      calls++;if(outcome==='lost')throw new Error('synthetic lost acknowledgement');if(outcome==='malformed')return new Response('not JSON');return json({},outcome);
    }}));
    assert.equal(calls,1);
  }
});

test('successful mail POST followed by lease revocation or abort remains explicitly uncertain', async () => {
  for (const name of ['gmail_create_draft','gmail_send_message']) for (const reason of ['lease','abort']) {
    const controller=new AbortController();let dispatched=false,calls=0;
    const input=base();input.check=()=>{if(dispatched&&reason==='lease')throw new Error('synthetic lease revoked');};
    await assert.rejects(provider.gmailCall({...input,name,arguments:compose,signal:controller.signal,fetchImpl:async()=>{
      calls++;dispatched=true;if(reason==='abort')controller.abort(new Error('synthetic abort after dispatch'));
      return name==='gmail_create_draft'?json({id:'draft1',message:{id:'message1',threadId:'thread1'}}):json({id:'message1',threadId:'thread1'});
    }}),error=>error.code==='gmail_call_uncertain'&&!error.message.includes('synthetic'));
    assert.equal(calls,1);
  }
});

test('malformed Unicode in every reply context field fails canonical review before network', async () => {
  for (const field of ['thread_id','in_reply_to','references']) for (const name of ['gmail_create_draft','gmail_send_message']) {
    const args={...compose,[field]:field==='thread_id'?'broken\ud800':'<broken\ud800@example.net>'};
    assert.throws(()=>provider.gmailReview(args),error=>error.code==='invalid_gmail_arguments');
    let calls=0;
    await assert.rejects(provider.gmailCall({...base(),name,arguments:args,fetchImpl:async()=>{calls++;return json({id:'message1'});}}),error=>error.code==='invalid_gmail_arguments');
    assert.equal(calls,0);
  }
});

test('bounded provider response and MIME depth fail without exposing provider contents', async () => {
  for(const body of ['x'.repeat(1100000),'{synthetic-provider-secret']) {
    await assert.rejects(provider.gmailCall({...base(),name:'gmail_search',arguments:{query:'synthetic'},fetchImpl:async()=>new Response(body)}),error=>!error.message.includes('synthetic-provider-secret'));
  }
  let payload={mimeType:'text/plain',body:{data:'WA'}};for(let i=0;i<30;i++)payload={mimeType:'multipart/mixed',parts:[payload]};
  await assert.rejects(provider.gmailCall({...base(),name:'gmail_read_thread',arguments:{thread_id:'thread1'},fetchImpl:async()=>json({id:'thread1',messages:[{id:'message1',payload}]})}));
});

test('malformed base64 and invalid UTF-8 cannot silently replace external message content', async () => {
  for(const data of ['A','_w']) await assert.rejects(provider.gmailCall({...base(),name:'gmail_read_thread',arguments:{thread_id:'thread1'},fetchImpl:async()=>json({id:'thread1',messages:[{id:'message1',payload:{mimeType:'text/plain',body:{data}}}]})}));
});

test('check lease and abort are honored before network and after asynchronous refresh', async () => {
  const controller=new AbortController();controller.abort();
  await assert.rejects(provider.gmailCall({...base(),name:'gmail_send_message',arguments:compose,signal:controller.signal,fetchImpl:async()=>assert.fail('aborted send dispatched')}));
  const input=base();input.credentials.tokens.expires_at=new Date(0).toISOString();let revoked=false;input.check=()=>{if(revoked)throw new Error('synthetic lease revoked');};
  await assert.rejects(provider.gmailCall({...input,name:'gmail_send_message',arguments:compose,fetchImpl:async(url)=>{
    assert.equal(String(url),'https://oauth2.googleapis.com/token');revoked=true;return json({access_token:'synthetic-new',expires_in:3600,scope});
  }}),/lease revoked/);
});

test('confirmed Gmail action receipt precedes postresponse revocation without releasing its result',async()=>{let active=true,confirmed=0;await assert.rejects(provider.gmailCall({...base(),name:'gmail_send_message',arguments:compose,check:()=>{if(!active)throw Object.assign(new Error('Synthetic lease revoked'),{code:'synthetic_revoked'});},fetchImpl:async()=>{active=false;return json({id:'syntheticconfirmedmessage'});},on_confirmed:value=>{confirmed++;assert.equal(value.data.id,'syntheticconfirmedmessage');assert.equal(value.data.status,'sent');}}),error=>error.code==='synthetic_revoked');assert.equal(confirmed,1);});
