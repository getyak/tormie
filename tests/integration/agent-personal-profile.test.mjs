import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'node:http';
import {promisify} from 'node:util';
import {execFile} from 'node:child_process';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {configuration} from '../../server/config.mjs';
import {createApplication} from '../../server/http.mjs';
import {TormieClient} from '../../packages/cli/client.mjs';

test('profile-only stdio MCP and native CLI use the same signed-in release',async t=>{
  const directory=mkdtempSync(join(tmpdir(),'tormie-profile-'));
  const quote='I always want the route first when writing a travel story.';
  const value='Begin travel stories with the route.';
  let decisions=0;
  const fetchImpl=async(_url,options)=>{
    const payload=JSON.parse(options.body);
    assert.ok(payload.tools.some(tool=>tool.function.name==='tormie_memory_remember'));
    assert.equal(JSON.parse(payload.messages[1].content).text,quote);
    decisions++;
    return Response.json({choices:[{finish_reason:'tool_calls',message:{role:'assistant',content:null,
      tool_calls:[{id:'travel',type:'function',function:{name:'tormie_memory_remember',
        arguments:JSON.stringify({section:'ongoing',basis:'stated',quote,value})}}]}}]});
  };
  const app=createApplication({config:configuration({TORMIE_DATA_DIR:directory,DEEPSEEK_API_KEY:'synthetic'}),
    startBackgroundWork:false,fetchImpl});
  // Exercise automatic scheduling in isolation. No unrelated feedback or
  // discovery worker should be able to satisfy the model request.
  app.store.personalMemory.start();
  const server=createServer(app.handle);
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{
    server.closeAllConnections();await new Promise(r=>server.close(r));await app.close();
    rmSync(directory,{recursive:true,force:true});
  });
  const origin='http://127.0.0.1:'+server.address().port;
  const {id}=app.store.createUser('synthetic-profile@example.invalid','synthetic-password');
  const owner=new TormieClient({baseUrl:origin,token:app.store.issueSession(id).token,expectedUserId:id});
  const change=body=>owner.request('/personal-memory',{method:'POST',body});
  const privacy=await owner.request('/privacy');
  await owner.request('/privacy',{method:'PUT',body:{ai_processing:true,voice_transcription:false,disclosure_version:privacy.disclosure.version}});
  await change({action:'settings',settings:{notes:true,messages:false,chat:true,timezone:'UTC'}});
  const capture=await owner.request('/library/captures',{method:'POST',key:crypto.randomUUID(),
    body:{text:quote,kind:'text',meta:{source:'web'}}});
  await app.store.personalMemory.worker;
  const {items:[row]}=await owner.request('/personal-memory');
  assert.equal(decisions,1);
  assert.equal(row.value,value);
  const {history}=await owner.request('/personal-memory/'+row.id);
  assert.equal(history[0].source.id,capture.record.id);
  assert.equal(history[0].source.quote,quote);
  await change({action:'save',section:'ongoing',value:'Private draft.'});
  const grant=await change({action:'grant',selection:[{id:row.id,revision:1}],name:'Travel writer',days:1});
  const env={TORMIE_API_URL:origin,TORMIE_EXPECTED_USER_ID:id,TORMIE_TOKEN:grant.token,TORMIE_MCP_SCOPES:'profile:read',PATH:process.env.PATH};
  const client=new Client({name:'profile-regression',version:'1.0'});
  const transport=new StdioClientTransport({command:process.execPath,args:['packages/mcp/index.mjs'],env,stderr:'pipe'});
  await client.connect(transport);
  t.after(()=>client.close());
  const read=async()=>client.callTool({name:'tormie_profile_get',arguments:{}});
  const response=await read();
  const data=response.structuredContent.data;
  assert.deepEqual(data.items,[{section:'ongoing',value:row.value}]);
  assert.doesNotMatch(JSON.stringify(data),/Private draft|@example|quote|source_id/);
  const binary=process.env.TORMIE_TEST_NATIVE_CLI;
  const cli=async(...args)=>{
    try{return (await promisify(execFile)(binary,['profile','show',...args],{env})).stdout;}
    catch(error){throw new Error('CLI profile check failed: '+error.stderr?.slice(0,240));}
  };
  if(binary){
    assert.deepEqual(JSON.parse(await cli()),data);
    assert.equal(JSON.parse(await cli('--if-revision',data.revision)).unchanged,true);
    assert.match(await cli('--format','markdown'),/^# About me\s+## Over time\s+- Begin travel stories with the route\./u);
  }
  await change({action:'revoke',id:grant.id});
  assert.equal((await read()).isError,true);
  if(binary)await assert.rejects(()=>cli(),/failed/);
});
