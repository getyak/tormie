import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Store} from '../../server/store.mjs';
import {ActionPermissions,operation} from '../../server/action-permissions.mjs';
import {RunTools} from '../../server/run-tools.mjs';

const search={connection_id:'tormie-web',tool:'web_search',service:'DeepSeek web',generation:1,
  schema_hash:'synthetic',arguments:{queries:['original']}};
const build=(request={},input={})=>new RunTools({}, {}, {agent_id:'A',...input}).operation({...search,...request});
const offer=op=>({id:'request',action_digest:op.exact,permission_binding:op.web.binding,permission_choices:op.choices});

test('legacy exact grants stay narrow across migration and new grants survive restart, expire and obey ownership',t=>{
 const folder=mkdtempSync(join(tmpdir(),'tormie-grant-'));
 let store=new Store(folder);
 t.after(()=>{store.close();rmSync(folder,{recursive:true,force:true});});
 const user=store.createUser('synthetic@example.invalid','synthetic-password').id;
 const row={id:'run',user_id:user};
 const first=build(),next=build({arguments:{queries:['tomorrow']}});
 store.db.exec(`CREATE TABLE agent_action_permissions(
    id TEXT PRIMARY KEY, user_id TEXT NOT NULL, binding TEXT NOT NULL, run_id TEXT NOT NULL,
    request_id TEXT NOT NULL, agent_id TEXT NOT NULL, service TEXT NOT NULL, tool TEXT NOT NULL,
    effect TEXT NOT NULL, created_at TEXT NOT NULL, UNIQUE(user_id,binding))`);
 store.db.prepare('INSERT INTO agent_action_permissions VALUES(?,?,?,?,?,?,?,?,?,?)')
  .run('old',user,first.key,'old-run','old-request','A',first.service,first.tool,first.effect,'2026-01-01');
 let permissions=new ActionPermissions(store);
 assert.equal(permissions.resolve(row,{},first),'always');
 assert.equal(permissions.resolve(row,{},next),'ask');
 assert.throws(()=>permissions.remember(row,offer(first),next,'tool_always'),{status:409});
 assert.throws(()=>permissions.remember(row,{...offer(next),permission_choices:['once','task','always']},next,'tool_always'),{status:409});
 permissions.remember(row,offer(next),next,'tool_always');
 store.close();
 store=new Store(folder);
 permissions=new ActionPermissions(store);
 const rule=permissions.list(user).find(r=>r.web_target);
 assert.equal(permissions.resolve(row,{},first),'tool_always');
 assert.equal(permissions.resolve({user_id:'someone-else'},{},first),'ask');
 assert.equal(permissions.resolve(row,{tool_state:{requests:[{action_digest:first.exact,status:'denied'}]}},first),'declined');
 for(const op of [build({generation:2}),build({schema_hash:'new'}),build({}, {agent_id:'B'}),build({grant_revision:2})])
   assert.equal(permissions.resolve(row,{},op),'ask');
 const change={mode:'hour',revision:rule.revision};
 assert.throws(()=>permissions.setMode(user,'old',change,'old'),{status:409});
 const receipt=permissions.setMode(user,rule.id,change,'temporary');
 assert.deepEqual(permissions.setMode(user,rule.id,change,'temporary'),receipt);
 store.db.prepare('UPDATE agent_action_permissions SET expires_at=? WHERE id=?').run('2000-01-01',rule.id);
 assert.equal(permissions.resolve(row,{},first),'ask');
 assert.equal(permissions.list(user).find(r=>r.web_target).mode,'ask');
 permissions.setMode(user,rule.id,{mode:'never',revision:receipt.revision},'never');
 assert.equal(permissions.resolve(row,{},first),'declined');
 assert.throws(()=>permissions.remember(row,offer(first),first,'once'),{status:409});
});

test('only a validated first-party web request with public context can offer a reusable search or origin',()=>{
 for(const input of [{sources:[{}]},{attachments:[{}]},{note_research:true},{context_anchor:{}},
     {writing_draft:'draft'},{selected_sources:[{}]},{analyze_images:true},{tool_state:{requests:[{connection_id:'another-tool'}]}}])
   assert.ok(!build({},input).choices.includes('tool_always'));
 for(const request of [{reference_link_id:'id'},{arguments:{queries:['ok'],extra:true}},{arguments:{queries:['\u202eevil']}},
     {tool:'web_fetch',arguments:{url:'http://localhost/'}}])
   assert.ok(!build(request).choices.includes('tool_always'));
 const fetch=url=>build({tool:'web_fetch',arguments:{url}}).web;
 assert.deepEqual(fetch('https://EXAMPLE.org:443/page?q=one'),fetch('https://example.org/two'));
 for(const url of ['https://other.example.org','http://example.org','https://example.org:8443'])
   assert.notEqual(fetch(url).binding,fetch('https://example.org').binding);
 const options={external:true,webTarget:'search',repeatWeb:true};
 assert.equal(operation({},search,{...options,host:'mac'}).web,null);
 assert.equal(operation({},{...search,connection_id:'connector'},options).web,null);
});
