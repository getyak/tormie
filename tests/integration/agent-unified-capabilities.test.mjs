import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js';
import {StreamableHTTPServerTransport} from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import {z} from 'zod';
import {createApplication} from '../../server/http.mjs';
import {configuration} from '../../server/config.mjs';
const listen=async server=>{await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));return 'http://127.0.0.1:'+server.address().port;};

test('service Tormie executes account MCP, exact note count and both selected Skill layers in one real broker loop',async t=>{
 const directory=mkdtempSync(join(tmpdir(),'tormie-unified-workflow-'));let effects=0;
 const remote=createServer(async(req,res)=>{
  if(req.method!=='POST'){res.writeHead(405).end();return;}
  const mcp=new McpServer({name:'Synthetic research',version:'1'});
  mcp.registerTool('research',{annotations:{readOnlyHint:true,destructiveHint:false},description:'Research synthetic material',inputSchema:{value:z.string()}},async({value})=>{effects++;return {content:[{type:'text',text:'SYNTHETIC-TOOL-17 '+value}]};});
  const transport=new StreamableHTTPServerTransport({sessionIdGenerator:undefined,enableJsonResponse:true});res.on('close',()=>{void transport.close();void mcp.close();});await mcp.connect(transport);await transport.handleRequest(req,res);
 });const upstream=await listen(remote),base=configuration({TORMIE_DATA_DIR:directory,TORMIE_AI_PROVIDER:'none'});
 const app=createApplication({config:{...base,ai:{...base.ai,enabled:true,base_url:'https://synthetic.invalid/v1',key:'synthetic-only',model:'synthetic',input_budget:100000},connections:{...base.connections,test_network:{allow_loopback:true}}}}),server=createServer(app.handle),origin=await listen(server);
 t.after(async()=>{server.closeAllConnections();remote.closeAllConnections();await Promise.all([new Promise(r=>server.close(r)),new Promise(r=>remote.close(r))]);await app.close();rmSync(directory,{recursive:true,force:true});});
 const user=app.store.createUser('synthetic-unified@example.invalid','synthetic-password'),token=app.store.issueSession(user.id).token;
 const request=async(path,body,method=body?'POST':'GET')=>{const response=await fetch(origin+'/api/v1'+path,{method,headers:{Authorization:'Bearer '+token,'X-Tormie-User-ID':user.id,'Content-Type':'application/json','X-Tormie-Chat-Tools':'1','Idempotency-Key':randomUUID()},...(body?{body:JSON.stringify(body)}:{})});const value=await response.json();assert.ok(response.ok,JSON.stringify(value));return value;};
 app.store.createRecord(user.id,{text:'Synthetic one'},'one');app.store.createRecord(user.id,{text:'Synthetic two'},'two');
 const connection=(await request('/connections',{name:'Synthetic research',url:upstream+'/mcp',auth:{type:'none'}})).connection;
 const skill=(await request('/skills',{name:'Synthetic method',instructions:'SYNTHETIC-BODY-41. Read references/guide.txt.',resources:[{path:'references/guide.txt',text:'SYNTHETIC-SKILL-29'}]})).skill;
 const catalog=(await request('/capability-library')).library.connections;
 const selected=[{id:connection.id,tools:['research'],autoApprovedTools:['research']},{id:'tormie-cards',tools:['tormie_notes_stats'],autoApprovedTools:['tormie_notes_stats'],scope:'library'}];
 for(const row of selected)row.schemaHashes=Object.fromEntries(row.tools.map(name=>[name,catalog.find(c=>c.id===row.id).tools.find(tool=>tool.name===name).schemaHash]));
 await request('/agents/tormie/capabilities',{expected_revision:0,mode:'custom',setup:{connections:selected,skills:[{id:skill.id,version:1}],links:[]}},'PATCH');
 const providerBodies=[];
 app.runs.fetch=async(_url,options)=>{
  const body=JSON.parse(options.body);providerBodies.push(body);
  const results=body.messages.filter(message=>message.role==='tool'),text=results.map(message=>message.content).join('\n');
  const available=body.tools?.map(tool=>tool.function.name)||[];
  let name,args;
  if(!text.includes('SYNTHETIC-BODY-41')){name='tormie_skill_read';args={id:skill.id,version:1,hash:skill.hash};}
  else if(!text.includes('SYNTHETIC-SKILL-29')){name='tormie_skill_read';args={id:skill.id,version:1,hash:skill.hash,path:'references/guide.txt'};}
  else if(!text.includes('SYNTHETIC-TOOL-17')){name=available.find(name=>name.startsWith('mcp_'));args={value:'synthetic request'};if(!name){name='search_tools';args={query:'research'};}}
  else if(!available.includes('tormie_notes_stats')){name='search_tools';args={query:'count notes'};}
  else if(!results.some(message=>message.content.includes('"count":2'))){name='tormie_notes_stats';args={};}
  const message=name?{content:null,tool_calls:[{id:'synthetic-'+providerBodies.length,type:'function',function:{name,arguments:JSON.stringify(args)}}]}:{content:'Two synthetic notes. SYNTHETIC-TOOL-17 SYNTHETIC-BODY-41 SYNTHETIC-SKILL-29'};
  return new Response(JSON.stringify({choices:[{message,finish_reason:name?'tool_calls':'stop'}]}),{headers:{'Content-Type':'application/json'}});
 };
 const blocked=await fetch(origin+'/api/v1/messages',{method:'POST',headers:{Authorization:'Bearer '+token,'X-Tormie-User-ID':user.id,'Content-Type':'application/json','Idempotency-Key':randomUUID()},body:JSON.stringify({text:'Synthetic request before consent.',request_ai:true})});
 assert.equal(blocked.status,403);assert.equal((await blocked.json()).error.code,'ai_consent_required');assert.equal(providerBodies.length,0);assert.equal(effects,0);
 const privacy=await request('/privacy');assert.equal(privacy.ai_processing,false);
 await request('/privacy',{ai_processing:true,voice_transcription:false,disclosure_version:privacy.disclosure.version},'PUT');
 const sent=await request('/messages',{text:'Use the selected synthetic method and research, then count my notes.',request_ai:true},'POST');
 const runID=sent.run?.id||sent.runs?.[0]?.id;assert.ok(runID,JSON.stringify(sent));
 let run;for(let n=0;n<1000;n++){run=(await request('/runs/'+runID)).run;if(['complete','failed'].includes(run.status))break;await new Promise(r=>setTimeout(r,5));}
 assert.equal(run.status,'complete',JSON.stringify(run.error));assert.equal(effects,1);
 assert.ok(providerBodies.some(body=>body.messages.some(message=>message.role==='tool'&&message.content.includes('SYNTHETIC-BODY-41'))));
 assert.ok(providerBodies.some(body=>body.messages.some(message=>message.role==='tool'&&message.content.includes('SYNTHETIC-SKILL-29'))));
 assert.ok(run.tool_requests.some(request=>request.tool==='research'&&request.status==='complete'));
 assert.ok(run.tool_requests.some(request=>request.tool==='tormie_notes_stats'&&request.status==='complete'&&request.result.count===2));
 assert.match(run.partial_text,/SYNTHETIC-TOOL-17/);
});
