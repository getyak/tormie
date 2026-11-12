import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtempSync,rmSync,mkdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {createApplication} from '../../../server/http.mjs';
import {configuration} from '../../../server/config.mjs';
import {cardToolDefinitions} from '../../../server/card-tools.mjs';
import {CardConnection,installCardConnection} from '../card-connection.mjs';
import {CapabilityRuntime} from '../capability-runtime.mjs';
import {startCodexCardBridge} from '../codex-card-bridge.mjs';

const waitFor=async predicate=>{const until=Date.now()+5000;while(!predicate()){if(Date.now()>until)throw new Error('Native review did not arrive');await new Promise(resolve=>setTimeout(resolve,5));}};

test('actual shared HTTP, native card broker and separate MCP process preserve scope and reviewed saves',{timeout:30000},async t=>{
 const directory=mkdtempSync(join(tmpdir(),'tormie-card-composition-'));
 const app=createApplication({config:configuration({TORMIE_DATA_DIR:join(directory,'shared'),TORMIE_AI_PROVIDER:'none'})});
 const http=createServer(app.handle);await new Promise(resolve=>http.listen(0,'127.0.0.1',resolve));
 t.after(async()=>{await new Promise(resolve=>http.close(resolve));await app.close();rmSync(directory,{recursive:true,force:true});});
 const user=app.store.createUser('synthetic-codex-composition@example.invalid','synthetic-password');
 const session=app.store.issueSession(user.id);
 const first=app.store.createRecord(user.id,{text:'Synthetic current card: explicit evidence.'},'first');
 const second=app.store.createRecord(user.id,{text:'Synthetic other card: a counter-signal.'},'second');
 const originalTexts=[first.text,second.text];
 const native={data:{agents:[],runs:[],records:[{...first,syncState:'synced'},{...second,syncState:'synced'}],capabilityLibrary:{skills:[],connections:[]}}};
 const definition=installCardConnection(native,cardToolDefinitions);
 const requests=[];
 const account={status:'signed_in',store:native,epoch:1,current:(epoch,store)=>epoch===1&&store===native,async signedInRequest(path,input={}){
  requests.push({path,body:input.body});
  const response=await fetch('http://127.0.0.1:'+http.address().port+'/api/v1/'+path,{method:input.method||'GET',headers:{Authorization:'Bearer '+session.token,'Content-Type':'application/json',...(input.receipt?{'Idempotency-Key':input.receipt}:{})},...(input.body?{body:JSON.stringify(input.body)}:{})});
  const result=await response.json();if(!response.ok)throw Object.assign(new Error(result.error?.message||result.message||'Shared card request failed'),{status:response.status,code:result.error?.code||result.error||'card_tool_blocked'});return result;
 }};
 const cards=new CardConnection({account,definitions:cardToolDefinitions});
 const runtime=new CapabilityRuntime({current:(store,epoch)=>account.current(epoch,store),publish:()=>{},validate:(store,context)=>cards.validateTurn(store,context),call:(...args)=>cards.call(...args),approvalTimeoutMs:5000});t.after(()=>runtime.close());
 async function open(scope){
  const tools=['tormie_notes_read','tormie_collection_save'],grant={id:'tormie-cards',tools,autoApprovedTools:['tormie_notes_read'],scope,allowCollectionSave:true};
  const agent={id:randomUUID(),kind:'codex',enabled:true,revision:1,capabilities:{connections:[grant]}};native.data.agents.push(agent);
  const profile={capabilitySnapshot:{connections:[{...structuredClone(grant),generation:definition.generation,tools:definition.tools.filter(tool=>tools.includes(tool.name))}]}};
  const run={id:randomUUID(),threadId:randomUUID(),agentId:agent.id,recordId:first.id,recordVersion:1,status:'running',profile,toolRequests:[]};native.data.runs.push(run);
  const token=runtime.register(run.threadId,{profile,store:native,epoch:1});runtime.begin(run,native,1);
  const root=join(directory,scope);mkdirSync(root,{mode:0o700});
  const bridge=await startCodexCardBridge({directory:root,tools:profile.capabilitySnapshot.connections[0].tools,runId:run.id,broker:input=>input.operation==='context-check'?runtime.validateContext(token,input):input.operation==='describe'?runtime.describe(token,input):runtime.invoke(token,input),onCancel:()=>runtime.end(run)});t.after(()=>bridge.close());
  const client=new Client({name:'synthetic-shared-composition',version:'1'},{capabilities:{}});await client.connect(new StdioClientTransport({command:process.execPath,args:[fileURLToPath(new URL('../codex-card-mcp.mjs',import.meta.url)),bridge.socketPath],env:{PATH:process.env.PATH},stderr:'pipe'}));t.after(()=>client.close());return {client,run};
 }
 const selected=await open('selected');
 const own=await selected.client.callTool({name:'tormie_notes_read',arguments:{record_id:first.id,version:1}});assert.equal(own.isError,undefined);assert.equal(JSON.parse(own.content[0].text).text,first.text);
 const outside=await selected.client.callTool({name:'tormie_notes_read',arguments:{record_id:second.id,version:1}});assert.equal(outside.isError,true);assert.equal(selected.run.toolRequests.at(-1).status,'blocked');
 assert.equal((await selected.client.callTool({name:'tormie_notes_read',arguments:{record_id:first.id,version:1}})).isError,undefined,'a rejected foreign reference must not poison valid evidence');
 const library=await open('library');assert.equal((await library.client.callTool({name:'tormie_notes_read',arguments:{record_id:second.id,version:1}})).isError,undefined);
 const count=()=>app.store.db.prepare('SELECT count(*) AS n FROM card_collections WHERE user_id=?').get(user.id).n;
 const args={title:'Synthetic reviewed topic',draft:{refs:[{record_id:first.id,version:1},{record_id:second.id,version:1}]},reviewed:true,expected_revision:0};
 const decline=library.client.callTool({name:'tormie_collection_save',arguments:args});await waitFor(()=>runtime.pending.size===1);assert.equal(count(),0);let request=library.run.toolRequests.at(-1);assert.deepEqual(request.arguments,args);runtime.decide(native,library.run.id,request.id,false);assert.equal((await decline).isError,true);assert.equal(count(),0);
 const approve=library.client.callTool({name:'tormie_collection_save',arguments:args});await waitFor(()=>runtime.pending.size===1);request=library.run.toolRequests.at(-1);runtime.decide(native,library.run.id,request.id,true);const saved=await approve;assert.equal(saved.isError,undefined);assert.equal(count(),1);assert.equal(JSON.parse(saved.content[0].text).collection.derived,true);
 assert.throws(()=>runtime.decide(native,library.run.id,request.id,true),/waiting|already/);assert.equal(count(),1);
 assert.deepEqual([app.store.getRecord(user.id,first.id).record.text,app.store.getRecord(user.id,second.id).record.text],originalTexts);
 assert.ok(requests.some(item=>item.path==='card-tools/call'&&item.body.scope.kind==='selected'));assert.ok(requests.some(item=>item.path==='card-tools/call'&&item.body.scope.kind==='library'));
});
