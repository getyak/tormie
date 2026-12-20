import {randomUUID} from 'node:crypto';
import {fail} from './store.mjs';
import {taskDecision} from '../packages/capabilities/action-operation.mjs';
export {operation} from '../packages/capabilities/action-operation.mjs';

const effectiveMode = rule => rule.mode==='hour' && !(Date.parse(rule.expires_at)>Date.now()) ? 'ask' : rule.mode;

export class ActionPermissions {
  constructor(store) {
    this.store=store;
    this.db=store.db;
    this.db.exec(`CREATE TABLE IF NOT EXISTS agent_action_permissions(
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      binding TEXT NOT NULL, run_id TEXT NOT NULL, request_id TEXT NOT NULL, agent_id TEXT NOT NULL,
      service TEXT NOT NULL, tool TEXT NOT NULL, effect TEXT NOT NULL, created_at TEXT NOT NULL,
      UNIQUE(user_id,binding))`);
    // Existing approvals retain their exact binding and never become tool grants.
    const columns=this.db.prepare('PRAGMA table_info(agent_action_permissions)').all();
    for(const [name,type] of Object.entries({web_target:'TEXT',mode:"TEXT NOT NULL DEFAULT 'always'",
      expires_at:'TEXT',revision:'INTEGER NOT NULL DEFAULT 1'})){
      if(!columns.some(c=>c.name===name))this.db.exec(`ALTER TABLE agent_action_permissions ADD COLUMN ${name} ${type}`);
    }
  }
  webMode(user,op) {
    if(!op.web)return null;
    const rule=this.db.prepare('SELECT mode,expires_at FROM agent_action_permissions WHERE user_id=? AND binding=?')
      .get(user,op.web.binding);
    return rule ? effectiveMode(rule) : null;
  }
  resolve(row,input,op) {
    const mode=this.webMode(row.user_id,op);
    if(mode==='never')return 'declined';
    const decision=taskDecision(input.tool_state?.requests||[],op);
    if(decision!=='ask')return decision;
    if(mode==='ask')return 'ask';
    if((mode==='always'||mode==='hour')&&op.choices.includes('tool_always'))return 'tool_always';
    if(op.choices.includes('always')&&this.db.prepare('SELECT 1 FROM agent_action_permissions WHERE user_id=? AND binding=?').get(row.user_id,op.key))return 'always';
    return 'ask';
  }
  // This executes inside the same transaction as the exact decision receipt.
  remember(row,request,op,scope) {
    if(!op.choices.includes(scope))fail(400,'invalid_permission_scope','This action needs an exact decision.');
    const wide=scope==='tool_task'||scope==='tool_always';
    if(wide && (!request.permission_choices?.includes(scope)||request.permission_binding!==op.web.binding))
      fail(409,'tool_permission_changed','Review the current permission scope.');
    const mode=this.webMode(row.user_id,op);
    if(op.web && (request.action_digest!==op.exact || mode==='never'||(scope==='always'&&mode==='ask')))
      fail(409,'tool_permission_changed','This request or its permission changed.');
    request.permission=scope;
    if(scope!=='always'&&scope!=='tool_always')return;
    this.db.prepare(`INSERT INTO agent_action_permissions
      (id,user_id,binding,run_id,request_id,agent_id,service,tool,effect,created_at,web_target)
      VALUES(?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(user_id,binding) DO UPDATE SET mode='always',expires_at=NULL,revision=revision+1,
        run_id=excluded.run_id,request_id=excluded.request_id,created_at=excluded.created_at`)
      .run(randomUUID(),row.user_id,wide?op.web.binding:op.key,row.id,request.id,op.agent,op.service,op.tool,op.effect,
        new Date().toISOString(),wide?op.web.target:null);
  }
  setMode(user,id,{mode,revision}={},key) {
    if(!['always','hour','ask','never'].includes(mode)||!Number.isSafeInteger(revision))
      fail(400,'invalid_permission_mode','Choose a valid web permission.');
    return this.store.receipt(user,'permission-mode:'+id,key,{mode,revision},()=>{
      const expires=mode==='hour'?new Date(Date.now()+3600000).toISOString():null;
      const changed=this.db.prepare(`UPDATE agent_action_permissions SET mode=?,expires_at=?,revision=revision+1
        WHERE user_id=? AND id=? AND web_target IS NOT NULL AND revision=?`).run(mode,expires,user,id,revision);
      if(!changed.changes)fail(409,'tool_permission_changed','Refresh saved permissions before making this change.');
      return {mode,expires_at:expires,revision:revision+1};
    });
  }
  list(user) {
    return this.db.prepare(`SELECT p.id,p.agent_id,p.service,p.tool,p.effect,p.created_at,p.web_target,p.mode,p.expires_at,p.revision,
      json_extract(r.input,'$.agent_name') AS agent,
      CASE WHEN p.web_target IS NULL AND p.effect!='create_note' THEN
        (SELECT value -> '$.arguments' FROM json_each(r.input,'$.tool_state.requests')
          WHERE json_extract(value,'$.id')=p.request_id LIMIT 1) END AS args
      FROM agent_action_permissions p LEFT JOIN runs r ON r.id=p.run_id AND r.user_id=p.user_id
      WHERE p.user_id=? ORDER BY p.created_at DESC`).all(user)
      .map(({args,web_target,mode,expires_at,revision,...entry})=>({
        ...entry,agent:entry.agent||entry.agent_id,
        ...(web_target?{web_target,mode:effectiveMode({mode,expires_at}),expires_at,revision}:
          args!=null?{arguments:JSON.parse(args)}:{})
      }));
  }
  revoke(user,id) {
    this.db.prepare('DELETE FROM agent_action_permissions WHERE user_id=? AND id=?').run(user,id);
    return {revoked:true};
  }
}
