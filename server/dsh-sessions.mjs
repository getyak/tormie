import {randomUUID} from 'node:crypto';
import {sha, Fault} from './store.mjs';
import {DSH_VERSION} from './config.mjs';

const policyFields = [
  'agent_id','context_revision','conversation_mode','history_sources_authorized',
  'history_space_authorized','workspace_history_authorized','space_sources_authorized',
  'memory_space_version','space_version','tools_authorized','builtin_tools_only',
  'card_tool_grant','conversation_tool_grant','capability_manifest','privacy_disclosure_version',
  'tool_origin','workspace_selection','workspace_tools_authorized','note_research','analyze_images',
  'analyze_card_images','image_tools','allow_reaction','agentroom_connector','dsh_interactive','schedule_cards','contact_cards','reminder_cards','reminder_card_states','personal_memory_allowed','answer_view_v1','note_edit_review'
];

export function nativeConversation(input) {
  return input.execution_engine==='dsh' && input.conversation_mode!=='feedback' && input.context_mode!=='message_only' &&
    !input.note_research_scope && !input.note_research_session && !input.writing_draft;
}

export class DshSessions {
  constructor(db) {
    this.db=db;
    db.exec(`CREATE TABLE IF NOT EXISTS dsh_checkpoints(
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      policy TEXT NOT NULL, generation TEXT NOT NULL, message_id TEXT,
      session_id TEXT, project TEXT, file TEXT, snapshot BLOB, PRIMARY KEY(user_id,conversation_id))`);
    if(!db.prepare('PRAGMA table_info(dsh_checkpoints)').all().some(column=>column.name==='reusable'))
      db.exec('ALTER TABLE dsh_checkpoints ADD COLUMN reusable INTEGER NOT NULL DEFAULT 1');
    const policies=['account_privacy','agent_module_spaces','agent_workspace_heads',
      'agent_card_tool_policies','agent_conversation_tool_policies','agent_connections',
      'connection_grants','markdown_workspace_grants','library_settings','library_page_access','agent_page_grants','collection_settings','conversation_contexts',
      'agent_capability_selection','portable_skills','portable_skill_versions'];
    // A tool may edit an entry during its own turn. Keep the active generation
    // valid for commit while preventing reuse of the prior provider log.
    const mutable=['collection_events','agent_tasks'];
    for(const table of [...policies,'records','messages','contact_cards','collection_cards',
      'personal_memory_cards','personal_items','personal_settings',...mutable]){
      if(!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table))continue;
      for(const action of policies.includes(table)?['INSERT','UPDATE','DELETE']:['UPDATE','DELETE']){
        const source=action==='INSERT'?'NEW':'OLD';
        db.exec(`CREATE TRIGGER IF NOT EXISTS invalidate_dsh_${table}_${action}
          AFTER ${action} ON ${table} BEGIN
          ${mutable.includes(table)?"UPDATE dsh_checkpoints SET reusable=0,snapshot=NULL":"DELETE FROM dsh_checkpoints"} WHERE user_id=${source}.user_id
          ${table==='conversation_contexts'?'AND conversation_id='+source+'.conversation_id':''};
          END`);
      }
    }
  }

  open(row,input,model,previous,eligible,personalMemory) {
    const key=[row.user_id,row.conversation_id];
    // The worker log may still contain a previously quoted preference. Tie
    // reuse to the current view, including edits, expiry and withdrawn items.
    // Only the policy digest is persisted, never another profile copy.
    const policy=sha(JSON.stringify([DSH_VERSION,model,...(personalMemory?.length?['personal',personalMemory]:[]),...(input.page_access?[input.page_access]:[]),...(input.collection_access?['collections',input.collection_access]:[]),...(input.terminal_read_tools ? ['terminal-read',input.tool_session_hash] : []),...policyFields.map(field=>input[field])]));
    const saved=this.db.prepare('SELECT * FROM dsh_checkpoints WHERE user_id=? AND conversation_id=?').get(...key);
    if(input.goal?.generation && (saved?.generation!==input.goal.generation || saved.policy!==policy))
      throw new Fault(409,'context_revision_conflict','Goal evidence changed. Start a new goal.');
    if(saved?.snapshot && saved.policy===policy && previous?.role==='assistant' && saved.message_id===previous.id){
      const evidence=eligible(previous);
      if(evidence)return {key,generation:saved.generation,evidence,
        checkpoint:{id:saved.session_id,project:saved.project,file:saved.file,log:saved.snapshot}};
    }
    const generation=randomUUID();
    this.db.prepare('INSERT OR REPLACE INTO dsh_checkpoints(user_id,conversation_id,policy,generation) VALUES(?,?,?,?)')
      .run(...key,policy,generation);
    return {key,generation};
  }

  check(session) {
    if(!session)return;
    if(!this.db.prepare('SELECT 1 FROM dsh_checkpoints WHERE user_id=? AND conversation_id=? AND generation=?')
      .get(...session.key,session.generation))
      throw new Fault(409,'context_revision_conflict','The conversation changed. Send the message again.');
  }

  discard(session) {
    this.db.prepare('DELETE FROM dsh_checkpoints WHERE user_id=? AND conversation_id=? AND generation=?')
      .run(...session.key,session.generation);
  }

  commit(session,messageID) {
    if(!session?.next)return;
    const {id,project,file,log}=session.next;
    const result=this.db.prepare(`UPDATE dsh_checkpoints SET message_id=?,generation=?,session_id=?,project=?,file=?,snapshot=CASE WHEN reusable=1 THEN ? ELSE NULL END
      WHERE user_id=? AND conversation_id=? AND generation=?`)
      .run(messageID,randomUUID(),id,project,file,log,...session.key,session.generation);
    if(!result.changes && session.checkpoint)this.check(session);
  }
}
