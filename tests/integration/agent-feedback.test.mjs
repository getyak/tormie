import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {createServer} from 'node:http';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {createApplication} from '../../server/http.mjs';
import {configuration} from '../../server/config.mjs';

async function fixture(t,granted,allowed=granted){
 const directory=mkdtempSync(join(tmpdir(),'tormie-feedback-mcp-'));const app=createApplication({config:configuration({TORMIE_DATA_DIR:directory})});
 const user=app.store.createUser('synthetic-mcp@example.invalid','synthetic-pass');const {token}=app.store.issueSession(user.id,{kind:'api',scopes:granted});
 const server=createServer(app.handle);await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const client=new Client({name:'synthetic-feedback',version:'1'},{capabilities:{}});
 const transport=new StdioClientTransport({command:process.execPath,args:[resolve('packages/mcp/index.mjs')],env:{...process.env,TORMIE_API_URL:`http://127.0.0.1:${server.address().port}`,TORMIE_TOKEN:token,TORMIE_MCP_SCOPES:allowed.join(',')},stderr:'pipe'});
 t.after(async()=>{await client.close();server.closeAllConnections();await new Promise(r=>server.close(r));await app.close();rmSync(directory,{recursive:true,force:true});});
 await client.connect(transport);return {client,app,user,token,origin:`http://127.0.0.1:${server.address().port}`};
}
const report={action:'feedback_draft',kind:'missing-capability',subject:'markdown-export',summary:'Add Markdown export for selected records.',idempotency_key:'draft-one'};

test('one feedback MCP tool handles local draft, exact-confirmed file and pull check',async t=>{
 const {client,app}=await fixture(t,['feedback:read','feedback:write']);
 const tools=(await client.listTools()).tools;assert.deepEqual(tools.map(x=>x.name),['tormie_workspace_status','tormie_feedback']);
 const drafted=await client.callTool({name:'tormie_feedback',arguments:report});assert.ok(!drafted.isError);const text=JSON.parse(drafted.content[0].text);assert.equal(text.draft.surface,'mcp');
 const missing=await client.callTool({name:'tormie_feedback',arguments:{...report,idempotency_key:undefined}});assert.equal(missing.isError,true);
 const file=await client.callTool({name:'tormie_feedback',arguments:{action:'feedback_file',draft_id:text.draft.id,confirmed_summary:text.draft.summary,idempotency_key:'file-one'}});assert.equal(file.isError,true);assert.match(file.content[0].text,/feedback_not_configured/);
 const checked=await client.callTool({name:'tormie_feedback',arguments:{action:'feedback_check',subject:'markdown-export'}});assert.ok(!checked.isError);assert.equal(JSON.parse(checked.content[0].text).availability,'unavailable');
 assert.equal(app.store.db.prepare('SELECT COUNT(*) AS n FROM feedback_drafts').get().n,1);
});

test('MCP local scope allowlist cannot escalate to write or attach source context',async t=>{
 const {client}=await fixture(t,['records:read','feedback:read','feedback:write'],['feedback:read']);
 const denied=await client.callTool({name:'tormie_feedback',arguments:report});assert.equal(denied.isError,true);
});


test('filing a source-linked draft enforces the MCP local read allowlist even if the token grants read',async t=>{
 const {client,app,user,token,origin}=await fixture(t,['records:read','feedback:write'],['feedback:write']);
 const record=app.store.createRecord(user.id,{text:'Synthetic source kept local.'},'source');
 const {TormieClient}=await import('../../packages/cli/client.mjs');const external=new TormieClient({baseUrl:origin,token});
 const drafted=await external.feedback({...report,idempotency_key:undefined,context_ref:`tormie:record:${record.id}:v1`},'external-draft',{sourceReadAllowed:true});
 const result=await client.callTool({name:'tormie_feedback',arguments:{action:'feedback_file',draft_id:drafted.draft.id,confirmed_summary:drafted.draft.summary,idempotency_key:'file-source'}});
 assert.equal(result.isError,true);assert.match(result.content[0].text,/scope_denied/);
});
