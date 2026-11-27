import {grantSyntheticProcessing} from '../helpers/privacy.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {createApplication} from '../../server/http.mjs';
import {configuration} from '../../server/config.mjs';
import {sha} from '../../server/store.mjs';
const empty=()=>({connections:[],skills:[],links:[]});
async function fixture(t){const directory=mkdtempSync(join(tmpdir(),'tormie-skill-history-')),app=createApplication({config:configuration({TORMIE_DATA_DIR:directory,TORMIE_AI_PROVIDER:'none'})});t.after(async()=>{await app.close();rmSync(directory,{recursive:true,force:true});});const user=app.store.createUser('synthetic-skill-history@example.invalid','synthetic-password').id,session=app.store.issueSession(user),conversation=app.agents.sharedConversation(user),note=app.store.createRecord(user,{text:'Synthetic note whose citation remains valid.'},'note'),skill=app.capabilities.skills.create(user,{name:'Synthetic private instructions',instructions:'Read references/private.txt.',resources:[{path:'references/private.txt',text:'SYNTHETIC_PRIVATE_SKILL_TEXT'}],requires:[]});app.capabilities.saveAgent(user,'tormie',{expected_revision:0,mode:'custom',setup:{...empty(),skills:[{id:skill.id,version:1}]}});Object.assign(app.runs.config.ai,{enabled:true,key:'synthetic-key',base_url:'https://synthetic.invalid/v1',model:'synthetic-first-model',input_budget:48000,output_tokens:256,timeout_ms:5000});grantSyntheticProcessing(app,user);const bodies=[];let phase='skill';app.runs.fetch=async(_url,options)=>{const body=JSON.parse(options.body);bodies.push({phase,body});const request=phase==='skill'&&!body.messages.some(m=>m.role==='tool');return Response.json({choices:[{finish_reason:request?'tool_calls':'stop',message:request?{tool_calls:[{id:randomUUID(),type:'function',function:{name:'tormie_skill_read',arguments:JSON.stringify({id:skill.id,version:skill.version,hash:skill.hash,path:'references/private.txt'})}}]}:{content:phase==='skill'?'SYNTHETIC_PRIVATE_SKILL_TEXT grounded in the selected note.':phase==='suffix'?'SYNTHETIC_DERIVATIVE_SUFFIX.':'Synthetic clean continuation.'}}]});};const run=async({agent='tormie',reply,mode}={})=>{if(mode)phase=mode;const message=app.store.createMessage(user,{text:'Continue the synthetic discussion.',conversation_id:conversation.id,sources:[{record_id:note.id,version:1}]},randomUUID());const created=app.runs.insert(user,{kind:'conversation',agent_id:agent,conversation_id:conversation.id,message_id:message.id,sources:message.sources,reply_to_message_id:reply,tools_authorized:true,tool_session_hash:sha(session.token)});app.store.db.prepare("UPDATE runs SET status='running',lease=? WHERE id=?").run('proof-'+created.id,created.id);await app.runs.execute(app.runs.owned(user,created.id),new AbortController());return app.runs.get(user,created.id);};return {app,user,session,conversation,note,skill,bodies,run};}

test('actual service Skill-derived answer and its admitted derivative suffix cannot replay after Skill revocation',async t=>{const f=await fixture(t),original=await f.run();assert.equal(original.status,'complete',JSON.stringify(original.error));assert.equal(original.grounding.state,'verified_sources');for(let i=0;i<24;i++)f.app.store.createMessage(f.user,{text:'Synthetic older-history filler '+i,conversation_id:f.conversation.id},'filler-'+i);const suffix=await f.run({mode:'suffix'});assert.equal(suffix.status,'complete',JSON.stringify(suffix.error));assert.match(JSON.stringify(f.bodies.find(b=>b.phase==='suffix').body),/SYNTHETIC_PRIVATE_SKILL_TEXT/);f.app.capabilities.saveAgent(f.user,'tormie',{expected_revision:1,mode:'custom',setup:empty()});f.app.runs.config.ai.model='synthetic-second-model';grantSyntheticProcessing(f.app,f.user);const after=await f.run({mode:'after'});assert.equal(after.status,'complete',JSON.stringify(after.error));const body=f.bodies.find(b=>b.phase==='after').body;assert.doesNotMatch(JSON.stringify(body),/SYNTHETIC_PRIVATE_SKILL_TEXT|SYNTHETIC_DERIVATIVE_SUFFIX/);assert.equal(f.app.conversationTools.evidence.inspect(f.user,f.app.conversationTools.evidence.message(f.user,original.message_id),undefined,{agent_id:'tormie',capability_manifest:f.app.capabilities.resolve(f.user,'tormie')}).state,'ineligible');});

test('actual Agent switch cannot inherit Skill-derived text and authorized same-Agent quotes become unavailable after revocation',async t=>{const f=await fixture(t),original=await f.run();assert.equal(original.status,'complete');const context={agent_id:'tormie',capability_manifest:f.app.capabilities.resolve(f.user,'tormie'),...f.app.agents.contexts.state(f.user,f.conversation.id)};assert.equal(f.app.conversationTools.evidence.reply(f.user,f.conversation.id,original.message_id,undefined,context).evidence.state,'eligible');const other=f.app.agents.create(f.user,{name:'Synthetic other responder'},'other');f.app.capabilities.saveAgent(f.user,other.id,{expected_revision:0,mode:'none'});const switched=await f.run({agent:other.id,mode:'switch'});assert.equal(switched.status,'complete',JSON.stringify(switched.error));assert.doesNotMatch(JSON.stringify(f.bodies.find(b=>b.phase==='switch').body),/SYNTHETIC_PRIVATE_SKILL_TEXT/);assert.throws(()=>f.app.conversationTools.evidence.reply(f.user,f.conversation.id,original.message_id,undefined,{agent_id:other.id,capability_manifest:f.app.capabilities.resolve(f.user,other.id)}),{code:'reply_unavailable'});f.app.capabilities.saveAgent(f.user,'tormie',{expected_revision:1,mode:'custom',setup:empty()});assert.throws(()=>f.app.conversationTools.evidence.reply(f.user,f.conversation.id,original.message_id,undefined,{agent_id:'tormie',capability_manifest:f.app.capabilities.resolve(f.user,'tormie')}),{code:'reply_unavailable'});});

test('pre-provenance Skill turns and derivative records remain withheld after revocation and quoted user references keep their dependency',async t=>{const f=await fixture(t),original=await f.run(),recipient={agent_id:'tormie',capability_manifest:f.app.capabilities.resolve(f.user,'tormie')},reply=f.app.conversationTools.evidence.reply(f.user,f.conversation.id,original.message_id,undefined,recipient),quoted=f.app.store.insertMessage(f.user,{text:'A synthetic referenced follow-up.',conversation_id:f.conversation.id,sources:[]},'user',reply);const suffix=await f.run({mode:'suffix'});assert.equal(suffix.status,'complete');for(const id of [original.id,suffix.id]){const row=f.app.runs.owned(f.user,id),input=JSON.parse(row.input);delete input.capability_evidence;delete input.capability_provenance_version;f.app.store.db.prepare('UPDATE runs SET input=? WHERE id=?').run(JSON.stringify(input),id);}f.app.capabilities.saveAgent(f.user,'tormie',{expected_revision:1,mode:'custom',setup:empty()});const after=await f.run({mode:'legacy-after'});assert.equal(after.status,'complete',JSON.stringify(after.error));assert.doesNotMatch(JSON.stringify(f.bodies.find(b=>b.phase==='legacy-after').body),/SYNTHETIC_PRIVATE_SKILL_TEXT|SYNTHETIC_DERIVATIVE_SUFFIX|A synthetic referenced follow-up/);const current={agent_id:'tormie',capability_manifest:f.app.capabilities.resolve(f.user,'tormie')};assert.equal(f.app.conversationTools.evidence.inspect(f.user,f.app.conversationTools.evidence.message(f.user,quoted.id),undefined,current).state,'ineligible');});
test('Skill instruction and resource schemas load progressively in the account Run',async t=>{
 const f=await fixture(t);
 f.app.runs.config.ai.tool_namespaces=true;
 const calls=[
  ['load_tool_namespace',{namespace:'skills'}],
  ['tormie_skills_list',{}],
  ['tormie_skill_read',{id:f.skill.id,version:1,hash:f.skill.hash}],
  ['tormie_skill_read',{id:f.skill.id,version:1,hash:f.skill.hash,path:'references/private.txt'}]
 ];
 const inputs=[];
 f.app.runs.fetch=async(_url,{body})=>{
  inputs.push(JSON.parse(body));
  const call=calls[inputs.length-1];
  const message=call?{tool_calls:[{id:randomUUID(),type:'function',function:{name:call[0],arguments:JSON.stringify(call[1])}}]}:
   {content:'A grounded synthetic answer using the chosen Skill.'};
  return Response.json({choices:[{message,finish_reason:call?'tool_calls':'stop'}]});
 };
 const result=await f.run();
 assert.equal(result.status,'complete',JSON.stringify(result.error));
 const schemaNames=input=>input.tools.map(tool=>tool.function.name);
 assert.ok(!schemaNames(inputs[0]).some(name=>name.startsWith('tormie_skill')));
 assert.ok(schemaNames(inputs[1]).includes('tormie_skills_list'));
 assert.ok(!schemaNames(inputs[1]).includes('tormie_skill_read'));
 assert.ok(schemaNames(inputs[2]).includes('tormie_skill_read'));
 assert.doesNotMatch(JSON.stringify(inputs.slice(0,4)),/SYNTHETIC_PRIVATE_SKILL_TEXT/);
 assert.match(JSON.stringify(inputs[4]),/SYNTHETIC_PRIVATE_SKILL_TEXT/);
});
