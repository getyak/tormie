import {randomUUID} from 'node:crypto';
import {fail} from './store.mjs';

import {taskDecision} from '../packages/capabilities/action-operation.mjs';
export {operation} from '../packages/capabilities/action-operation.mjs';

export class ActionPermissions {
  constructor(store) {
    this.store=store;
    this.db=store.db;
    this.db.exec(`CREATE TABLE IF NOT EXISTS agent_action_permissions(
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      binding TEXT NOT NULL, run_id TEXT NOT NULL, request_id TEXT NOT NULL, agent_id TEXT NOT NULL,
      service TEXT NOT NULL, tool TEXT NOT NULL, effect TEXT NOT NULL, created_at TEXT NOT NULL,
      UNIQUE(user_id,binding))`);
  }
  resolve(row,input,op) {
    const decision=taskDecision(input.tool_state?.requests||[],op);
    if(decision!=='ask')return decision;
    if(op.choices.includes('always')&&this.db.prepare('SELECT 1 FROM agent_action_permissions WHERE user_id=? AND binding=?').get(row.user_id,op.key))return 'always';
    return 'ask';
  }
  // This executes inside the same transaction as the exact decision receipt.
  remember(row,request,op,scope) {
    if(!op.choices.includes(scope))fail(400,'invalid_permission_scope','This action needs an exact decision.');
    request.permission=scope;
    if(scope!=='always')return;
    this.db.prepare(`INSERT INTO agent_action_permissions VALUES(?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(user_id,binding) DO NOTHING`).run(randomUUID(),row.user_id,op.key,row.id,request.id,op.agent,op.service,op.tool,op.effect,new Date().toISOString());
  }
  list(user) {
    return this.db.prepare('SELECT id,agent_id,service,tool,effect,created_at,run_id,request_id FROM agent_action_permissions WHERE user_id=? ORDER BY created_at DESC').all(user)
      .map(({run_id,request_id,...entry})=>{
        const row=this.db.prepare('SELECT input FROM runs WHERE id=? AND user_id=?').get(run_id,user);
        const input=row&&JSON.parse(row.input);
        const request=input?.tool_state?.requests?.find(item=>item.id===request_id);
        return {...entry,agent:input?.agent_name||entry.agent_id,
          ...(entry.effect==='create_note'?{}:request?{arguments:request.arguments}:{})};
      });
  }
  revoke(user,id) {
    this.db.prepare('DELETE FROM agent_action_permissions WHERE user_id=? AND id=?').run(user,id);
    return {revoked:true};
  }
}
