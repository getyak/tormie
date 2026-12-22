import { escapeHTML as esc } from './api.mjs';
import {pluginMark} from './plugin-art.mjs';
import { emailReview } from './workspace-chat-tools.mjs';

const labels = { connecting: 'Connecting', connected: 'Connected', authorization_required: 'Authorization required', unavailable: 'Unavailable', disconnected: 'Disconnected' };
const path = '/agents/tormie/connections';
const orderedKeys=(_key,value)=>value&&typeof value==='object'&&!Array.isArray(value)
  ?Object.fromEntries(Object.keys(value).sort().map(key=>[key,value[key]])):value;

// Connection credentials have their own short-lived form, never a chat draft,
// browser storage item, telemetry field or model input.
export function createConnections({ request, dialog, getDialogRevision, isCurrent, sharedAdvertised = () => false }) {
  let revision = 0, items = [], presets = [], awaitingAuthorization = false, disposed = false;
  let shared=false,accountItems=[],agents=[],selectedAgent='tormie';
  let ready=false,knownShared=false,refreshGeneration=0;
  const canWrite=()=>valid()&&ready&&(shared||!sharedAdvertised());
  function setReady(value){
    ready=value;
    const target=body();
    for(const id of ['connectionPresets','connectionsList','toolReview','connectionAgentScope'])target.querySelector('#'+id).inert=!value;
    target.querySelector('#connectionForm button').disabled=!value;
  }
  const libraryPath=()=>shared?'/connections':path;
  const agentPath=()=>'/agents/'+encodeURIComponent(selectedAgent)+'/connections';
  const invocations = new Map();
  const body = () => document.querySelector('#dialogBody');
  const valid = () => !disposed && isCurrent() && revision === getDialogRevision() && document.querySelector('#accountDialog')?.open;
  function authorization(value) {
    try { const url = new URL(value, location.origin); return url.origin === location.origin && !url.username && !url.password && !url.hash && url.pathname === '/api/v1/connections/oauth/start' ? value : null; } catch { return null; }
  }
  function feedback(value) { if (valid()) body().querySelector('#connectionsStatus').textContent = value; }
  function projectItems(){return accountItems.map(item=>{const grant=(item.grants||[]).find(grant=>grant.agent_id===selectedAgent);return {...item,enabled:grant?.enabled===true,auto_approved_tools:grant?.auto_approved_tools||[],granted_tools:grant?.tools||[]};});}
  function renderAgentScope(){
    const target=body().querySelector('#connectionAgentScope');if(!target)return;
    target.innerHTML=shared?`<label for="connectionAgent">Account tools for</label><select id="connectionAgent">${agents.map(agent=>`<option value="${esc(agent.id)}" ${agent.id===selectedAgent?'selected':''}>${esc(agent.name||agent.id)}</option>`).join('')}</select><p class="dialog-note">Connect an account once, then choose tools for each Agent. Sending email always asks.</p>`:'';
    const select=target.querySelector('select');if(select)select.onchange=()=>{selectedAgent=select.value;items=projectItems();body().querySelector('#toolReview').replaceChildren();renderList();};
  }
  async function refresh() {
    const generation=++refreshGeneration;
    setReady(false);feedback('Loading connections…');
    try {
      const results=await Promise.allSettled([request('/connections'),request(path),request('/agents/tormie/connection-presets'),request('/agents')]);if(!valid()||generation!==refreshGeneration)return;
      const library=results[0];
      if(library.status==='fulfilled'){
        if(!Array.isArray(library.value?.connections)||typeof library.value?.gmail?.available!=='boolean')throw new Error('The connection library could not be verified. Refresh to try again.');
        shared=true;knownShared=true;
      }else{
        if(library.reason?.status!==404||sharedAdvertised()||knownShared)throw library.reason;
        shared=false;
      }
      if(shared){accountItems=results[0].value.connections;agents=results[3].status==='fulfilled'?results[3].value.agents||[]:[];if(!agents.some(x=>x.id==='tormie'))agents.unshift({id:'tormie',name:'Tormie'});if(!agents.some(x=>x.id===selectedAgent))selectedAgent='tormie';items=projectItems();}
      else{if(results[1].status!=='fulfilled')throw results[1].reason;items=results[1].value.connections||[];}
      presets=results[2].status==='fulfilled'?results[2].value.presets||[]:[];
      if(shared&&!presets.some(x=>x.id==='gmail'))presets=[{id:'gmail',name:'Gmail',description:'Read selected mail, save drafts and send after confirmation.',auth_type:'oauth',available:results[0].value.gmail.available===true,reason:'Gmail authorization needs operator setup.'},...presets];
      renderAgentScope();renderPresets();renderList();setReady(true);feedback('');
      if(awaitingAuthorization&&!items.some(item=>item.status==='authorization_required')){awaitingAuthorization=false;body().querySelector('#connectionAuthorization').replaceChildren();}
    }
    catch (error) { feedback(error.message || 'Connections did not load. Try refreshing.'); }
  }
  function renderList() {
    if (!valid()) return;
    const list = body().querySelector('#connectionsList');
    list.innerHTML = items.length ? items.map(item => `<article class="service-connection" data-connection="${esc(item.id)}"><div class="service-connection-heading"><h3>${pluginMark({id:item.preset_id,name:item.name})}${esc(item.name)}</h3><span class="connection-status">${esc(labels[item.status]||'Unavailable')}</span></div><p class="connection-url">${esc(item.account?.email||item.url)}</p>${item.enabled===false&&item.status==='connected'?'<p class="dialog-note">Not enabled for this Agent.</p>':''}${item.error?`<p class="inline-error">${esc(typeof item.error==='string'?item.error:item.error.message||'The connection is unavailable.')}</p>`:''}${item.status==='connected'?`<p class="dialog-note">${item.tools.length} ${item.tools.length===1?'tool':'tools'} available. Choose exact tools and when they may run.</p><details><summary>Advanced tools and permissions</summary>${typeof item.enabled==='boolean'?`<form class="connection-policy" data-policy="${esc(item.id)}"><label><input type="checkbox" name="enabled" ${item.enabled?'checked':''}> Enable ${esc(item.name)} in Chat</label><p class="dialog-note">These permissions apply only to the selected Agent. Sending email always requires an exact review.</p>${item.tools.map((tool,index)=>`${shared?`<label><input type="checkbox" data-grant-tool="${index}" ${(item.granted_tools||[]).includes(tool.name)?'checked':''}> Grant ${esc(tool.name)}</label>`:''}${tool.requires_confirmation?'<p class="dialog-note">Always ask before running this action.</p>':`<label><input type="checkbox" data-auto-tool="${index}" ${(item.auto_approved_tools||[]).includes(tool.name)?'checked':''}> Allow ${esc(tool.name)} without asking</label>`}`).join('')}<button type="submit" class="quiet-button">Save permissions</button></form>`:''}<div class="connection-tools">${item.tools.map((tool,index)=>`<button type="button" class="quiet-button" data-tool="${index}" data-service="${esc(item.id)}" ${item.enabled===false||shared&&!(item.granted_tools||[]).includes(tool.name)?'disabled':''}>Review ${esc(tool.name)}</button>`).join('')}</div></details>`:''}<div class="dialog-actions">${item.status!=='disconnected'?`<button type="button" class="quiet-button" data-reconnect="${esc(item.id)}">${item.status==='authorization_required'?'Authorize':'Reconnect'}</button><button type="button" class="quiet-button" data-disconnect="${esc(item.id)}">Disconnect</button>`:''}</div></article>`).join(''):'<p class="dialog-note">No services connected. Add a service when you have a task for it.</p>';
    list.querySelectorAll('[data-policy]').forEach(form => form.onsubmit = async event => {
      event.preventDefault(); const item = items.find(item => item.id === form.dataset.policy), button = form.querySelector('button');
      if (!canWrite() || !item || button.disabled) return;
      const enabled = form.querySelector('[name="enabled"]').checked;
      const tools=shared?[...form.querySelectorAll('[data-grant-tool]:checked')].map(input=>item.tools[Number(input.dataset.grantTool)].name):item.tools.map(tool=>tool.name);
      const auto_approved_tools = [...form.querySelectorAll('[data-auto-tool]:checked')].map(input => item.tools[Number(input.dataset.autoTool)].name).filter(name=>tools.includes(name));
      button.disabled = true;
      try { await request(agentPath() + '/' + encodeURIComponent(item.id) + '/policy', { method: 'PUT', body: { enabled, auto_approved_tools,...(shared?{tools,expected_generation:item.generation}:{}) } }); if (valid()) { await refresh(); feedback('Connection permissions saved.'); } }
      catch (error) { feedback(error.message); } finally { if (valid()) button.disabled = false; }
    });
    list.querySelectorAll('[data-reconnect]').forEach(button => button.onclick = async () => {
      if(!canWrite())return;
      button.disabled = true; feedback('Checking the service…');
      try { const result = await request(libraryPath() + '/' + encodeURIComponent(button.dataset.reconnect) + '/connect', { method: 'POST', body: {} }); if (valid()) { await refresh(); showAuthorization(result.authorization_url); } }
      catch (error) { feedback(error.message); } finally { if (valid()) button.disabled = false; }
    });
    list.querySelectorAll('[data-disconnect]').forEach(button => button.onclick = async () => {
      if(!canWrite())return;
      button.disabled = true;
      try { await request(libraryPath() + '/' + encodeURIComponent(button.dataset.disconnect), { method: 'DELETE' }); if (valid()) { body().querySelector('#toolReview').replaceChildren(); body().querySelector('#connectionAuthorization').replaceChildren(); awaitingAuthorization = false; await refresh(); } }
      catch (error) { feedback(error.message); } finally { if (valid()) button.disabled = false; }
    });
    list.querySelectorAll('[data-tool]').forEach(button => button.onclick = () => review(items.find(item => item.id === button.dataset.service), Number(button.dataset.tool)));
  }
  function renderPresets() {
    if (!valid()) return;
    const target = body().querySelector('#connectionPresets');
    target.innerHTML = presets.length ? '<h3>Common services</h3><div class="connection-presets">' + presets.map((preset, index) => `<article class="connection-preset"><h3>${pluginMark(preset)}${esc(preset.name)}</h3><p class="dialog-note">${esc(preset.description || '')}</p>${preset.available ? `<form data-preset="${index}">${preset.auth_type === 'bearer' ? `<label>${esc(preset.name)} access token<input type="password" name="token" required autocomplete="off" spellcheck="false"></label>` : ''}<button type="submit" class="quiet-button">Connect ${esc(preset.name)}</button></form>` : `<p class="dialog-note">${esc(preset.reason || 'This service is not available yet.')}</p>`}</article>`).join('') + '</div>' : '';
    target.querySelectorAll('[data-preset]').forEach(form => form.onsubmit = async event => {
      event.preventDefault(); const preset = presets[Number(form.dataset.preset)], button = form.querySelector('button'), token = form.querySelector('[name="token"]');
      if (!canWrite() || button.disabled || !preset?.available) return;
      let payload = { preset_id: preset.id, ...(token ? { auth: { type: 'bearer', token: token.value } } : {}) };
      if (token) token.value = ''; button.disabled = true; feedback('Checking the selected service…');
      try { const response = await request(libraryPath(), { method: 'POST', body: payload }); if (valid()) { await refresh(); showAuthorization(response.authorization_url); } }
      catch (error) { feedback(error.message); }
      finally { payload = null; if (token) token.value = ''; if (valid()) button.disabled = false; }
    });
  }
  function showAuthorization(value) {
    if (!valid()) return;
    const target = body().querySelector('#connectionAuthorization'), safe = authorization(value);
    target.replaceChildren(); awaitingAuthorization = false;
    if (!value) return;
    if (!safe) { feedback('The authorization link was not accepted. Refresh or reconnect the service.'); return; }
    awaitingAuthorization = true;
    target.innerHTML = `<p>Continue in the service’s authorization page, then return here and refresh.</p><a class="solid-button" target="_blank" rel="noopener noreferrer" href="${esc(safe)}">Continue authorization</a><p class="dialog-note">Canceling leaves the service unconnected. You can authorize again later.</p>`;
  }
  function review(item, index) {
    const tool=item?.tools[index];if(!tool||!valid())return;
    const target=body().querySelector('#toolReview'),agent=selectedAgent,mail=tool.name==='gmail_send_message';
    target.innerHTML=`<section class="connection-tool-review"><h3>${esc(tool.name)}</h3><p>${esc(tool.description||'This service did not provide a description.')}</p><p class="dialog-note">Provided by ${esc(item.name)}. Review the exact content before running.</p><details><summary>Expected arguments</summary><pre>${esc(JSON.stringify(tool.inputSchema||{},null,2))}</pre></details><form id="connectionToolForm"><label for="connectionToolArguments">Arguments (JSON)</label><textarea id="connectionToolArguments" rows="5" spellcheck="false">{}</textarea><label class="connection-approval"><input id="approveConnectionTool" type="checkbox" required> ${mail?`Review these arguments for ${esc(item.name)}.`:`Send these arguments to ${esc(item.name)} and run ${esc(tool.name)} once.`}</label><button type="submit" class="solid-button">${shared&&mail?'Prepare send review':'Run reviewed tool'}</button></form><div id="preparedToolReview"></div><p id="toolStatus" role="status"></p><pre id="toolResult" class="original-content" hidden></pre></section>`;
    const form=target.querySelector('form'),editor=form.querySelector('textarea'),prepared=target.querySelector('#preparedToolReview');let editRevision=0;
    editor.oninput=()=>{editRevision++;prepared.replaceChildren();form.querySelector('input').checked=false;};
    form.onsubmit=async event=>{
      event.preventDefault();const status=target.querySelector('#toolStatus'),button=form.querySelector('button'),output=target.querySelector('#toolResult');
      let args;try{args=JSON.parse(editor.value);if(!args||Array.isArray(args)||typeof args!=='object')throw new Error();}catch{status.textContent='Enter arguments as a JSON object.';return;}
      if(!canWrite()||!form.querySelector('input').checked||button.disabled)return;
      const version=editRevision,live=()=>canWrite()&&form.isConnected&&selectedAgent===agent&&editRevision===version;
      const identity=JSON.stringify([agent,item.id,tool.name,args],orderedKeys);
      if(!invocations.has(identity))invocations.set(identity,{key:crypto.randomUUID()});const invocation=invocations.get(identity);
      button.disabled=true;status.textContent=shared?'Preparing the exact tool review…':'Running the reviewed tool…';output.hidden=true;prepared.replaceChildren();
      const showResult=result=>{
        if(result==null)throw new Error('The service did not return its tool result.');
        output.textContent=JSON.stringify(result,null,2);output.hidden=false;status.textContent='Tool result · returned by '+item.name;
      };
      try{
        if(!shared){const response=await request(path+'/'+encodeURIComponent(item.id)+'/call',{method:'POST',idempotencyKey:invocation.key,body:{name:tool.name,arguments:args,approved:true}});if(live())showResult(response.result);invocations.delete(identity);return;}
        const callPath='/agents/'+encodeURIComponent(agent)+'/connections/'+encodeURIComponent(item.id)+'/calls';
        if(!invocation.call){const response=await request(callPath,{method:'POST',idempotencyKey:invocation.key,body:{name:tool.name,arguments:args}});invocation.call=response.call;}
        if(!live())return;const call=invocation.call;if(!call?.id)throw new Error('The service did not return an inspectable review.');
        const receiptPath=callPath+'/'+encodeURIComponent(call.id);
        const observe=response=>{
          if(response.call?.id!==call.id)throw new Error('The service returned a different tool receipt.');
          const state=response.call.status;
          if(state==='prepared')return false;
          if(state==='complete'){
            if(live())showResult(response.result);
          }else if(['denied','expired','cancelled'].includes(state)){
            if(live())status.textContent=state==='denied'?'Declined · no tool was run':state==='expired'?'Review expired · no tool was run':'Cancelled · no tool was run';
          }else{
            invocation.inspect=true;
            if(live())status.textContent=mail?'Delivery is unconfirmed. Inspect Gmail before sending again.':'The tool outcome is unconfirmed. Inspect the connected service.';
            if(live())prepared.replaceChildren();
            return true;
          }
          invocations.delete(identity);if(live())prepared.replaceChildren();return true;
        };
        if(invocation.inspect||call.status!=='prepared'){
          if(observe(await request(receiptPath))||!live())return;
          invocation.inspect=false;
        }
        const decide=async approved=>{
          if(!live()||invocation.deciding)return;invocation.deciding=true;button.disabled=true;prepared.querySelectorAll('button').forEach(item=>item.disabled=true);
          status.textContent=approved?'Running the exact reviewed request…':'Canceling the request…';
          try{
            const confirmation=approved&&mail?{type:'email_send',review_digest:call.review_digest}:undefined;
            const response=await request(receiptPath+'/decision',{method:'POST',idempotencyKey:call.id+':'+approved,body:{approved,automatic:false,...(confirmation?{confirmation}:{})}});
            observe(response);
          }catch(error){
            if(error.status===409){
              invocation.inspect=true;
              try{if(observe(await request(receiptPath)))return;}catch{}
            }
            if(live()){
              prepared.replaceChildren();status.textContent=(mail?'Delivery is unconfirmed. Inspect Gmail before retrying this receipt. ':'The tool outcome is not confirmed. Retrying reuses this receipt. ')+error.message;
            }
          }finally{invocation.deciding=false;if(live())button.disabled=false;}
        };
        if(mail){
          const preview=emailReview(call.review);
          if(!preview||!/^[a-f0-9]{64}$/.test(call.review_digest))throw new Error('The full email preview is unavailable. Open it in a supported client before sending.');
          prepared.innerHTML=preview+'<div class="dialog-actions"><button type="button" class="solid-button" data-send-email>Send email</button><button type="button" class="quiet-button" data-cancel-email>Cancel send</button></div>';
          prepared.querySelector('[data-send-email]').onclick=()=>decide(true);prepared.querySelector('[data-cancel-email]').onclick=()=>decide(false);status.textContent='Review the full email before sending.';
        }else await decide(true);
      }catch(error){if(live())status.textContent='The tool outcome is not confirmed. Retrying reuses this request. '+error.message;}
      finally{if(valid()&&form.isConnected){button.disabled=false;form.querySelector('input').checked=false;}}
    };
    target.scrollIntoView({block:'nearest'});
  }
  function open() {
    if (disposed || !isCurrent()) return;
    awaitingAuthorization = false;
    dialog('Tormie’s connections', `<p class="dialog-note">Connect a remote service to make its tools available to Tormie. Connecting discovers tools only. It does not read your records or run a tool.</p><button type="button" id="refreshConnections" class="quiet-button">Refresh connections</button><p id="connectionsStatus" role="status">Loading connections…</p><div id="connectionAgentScope"></div><div id="connectionAuthorization"></div><div id="connectionPresets"></div><div id="connectionsList"></div><div id="toolReview"></div><details class="connection-add"><summary>Add a remote MCP service</summary><form id="connectionForm"><label for="connectionName">Service name</label><input id="connectionName" required maxlength="120" autocomplete="off"><label for="connectionURL">Remote HTTPS endpoint</label><input id="connectionURL" type="url" required placeholder="https://service.example/mcp" autocomplete="off" spellcheck="false"><label for="connectionAuth">Authorization</label><select id="connectionAuth"><option value="none">No credentials</option><option value="bearer">Access token</option><option value="oauth">Authorize in browser</option></select><div id="connectionOAuthFields" hidden><label for="connectionClientID">Registered OAuth client ID (optional)</label><input id="connectionClientID" autocomplete="off" spellcheck="false"><label for="connectionClientSecret">OAuth client secret (if required)</label><input id="connectionClientSecret" type="password" autocomplete="off" spellcheck="false"></div><div id="connectionTokenField" hidden><label for="connectionToken">Service access token</label><input id="connectionToken" type="password" autocomplete="off" spellcheck="false"></div><p class="dialog-note">Only connect a service you trust. This endpoint receives connection requests and arguments for tools you choose to run. Keep secrets out of Chat.</p><button type="submit" class="solid-button">Connect service</button></form></details>`);
    revision = getDialogRevision();
    body().querySelector('#refreshConnections').onclick = refresh;
    body().querySelector('#connectionAuth').onchange = event => { const bearer = event.target.value === 'bearer'; body().querySelector('#connectionTokenField').hidden = !bearer; body().querySelector('#connectionOAuthFields').hidden=event.target.value!=='oauth';body().querySelector('#connectionClientSecret').value=''; const token = body().querySelector('#connectionToken'); token.required = bearer; token.value = ''; };
    const form = body().querySelector('#connectionForm');
    form.onsubmit = async event => {
      event.preventDefault(); const button = form.querySelector('button'), token = form.querySelector('#connectionToken');
      if (!canWrite() || button.disabled) return;
      const endpoint = form.querySelector('#connectionURL').value;
      try { const url = new URL(endpoint); if (url.protocol !== 'https:' || url.username || url.password || url.hash) throw new Error(); }
      catch { feedback('Enter a remote HTTPS endpoint without embedded credentials.'); return; }
      const type = form.querySelector('#connectionAuth').value,clientID=form.querySelector('#connectionClientID').value.trim(),clientSecret=form.querySelector('#connectionClientSecret');
      let payload = { name: form.querySelector('#connectionName').value, url: endpoint, auth: { type, ...(type === 'bearer' ? { token: token.value } : {}),...(type==='oauth'&&clientID?{client_id:clientID,...(clientSecret.value?{client_secret:clientSecret.value}:{})}:{}) } };
      token.value = '';clientSecret.value='';button.disabled = true; feedback('Checking the service and its available tools…');
      try { const response = await request(libraryPath(), { method: 'POST', body: payload }); if (valid()) { form.reset(); body().querySelector('#connectionTokenField').hidden = true;body().querySelector('#connectionOAuthFields').hidden=true;token.required = false; await refresh(); showAuthorization(response.authorization_url); } }
      catch (error) { if (valid()) { await refresh(); feedback(error.message || 'The connection was not confirmed.'); } }
      finally { payload = null; token.value = '';clientSecret.value='';if (valid()) button.disabled = !ready; }
    };
    refresh();
  }
  const onFocus = () => { if (valid() && awaitingAuthorization) refresh(); };
  window.addEventListener('focus', onFocus);
  return { open, dispose() { disposed = true; invocations.clear(); window.removeEventListener('focus', onFocus); } };
}
