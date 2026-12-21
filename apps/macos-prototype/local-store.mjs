import {prepareLocal} from './local-workspace.mjs';
import { orderedRecords, cleanupLocalTrash } from './card-state.mjs';
import { initializeCapabilities, publicLibrary, agentAbilities } from './capability-library.mjs';
import { readPreferences } from './web/preferences.mjs';
import { mkdirSync, readFileSync, writeFileSync, renameSync, existsSync,openSync,closeSync,fsyncSync,unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';


// Only the unchanged, single-version built-in was preselected by setup.
// Preserve edited methods, custom imports, historical profiles and receipts.
function retireBundledPlanning(data) {
  const library = data.capabilityLibrary;
  const method = library?.skills.find(skill => skill.id === 'quiet-planning');
  if (method?.kind !== 'instruction' || method.versions.length !== 1) return;
  const [original] = method.versions;
  if (original.version !== 1 || original.name !== 'Quiet planning' ||
      createHash('sha256').update(original.instructions || '').digest('hex') !==
        '6ece65ac4e16b0859e4d94f15f2d879de480d3a454c1902b287e34da7c32ef97') return;
  library.skills = library.skills.filter(item => item !== method);
  for (const agent of data.agents) {
    const grants = agent.capabilities?.skills;
    if (!grants?.some(item => item.id === method.id)) continue;
    agent.capabilities.skills = grants.filter(item => item.id !== method.id);
    agent.revision = (agent.revision || 0) + 1;
  }
}

export class LocalStore {
  constructor(directory, { owner = null, archive = false } = {}) {
    this.directory = directory;
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    this.path = join(directory, 'workspace.json');
    const saved=existsSync(this.path)?readFileSync(this.path):null;
    this.diskHash=saved?createHash('sha256').update(saved).digest('hex'):null;
    this.data = saved ? JSON.parse(saved.toString('utf8')) : {
      format: 1, agents: [], threads: [], runs: [], receipts: {},
      records: []
    };
    if (archive && (!saved || this.data.owner)) throw new Error('Open this workspace through its verified account.');
    if (archive) prepareLocal(this.data,directory);
    if (owner && this.data.owner && (this.data.owner.id !== owner.id || this.data.owner.origin !== owner.origin || this.data.owner.email?.trim().toLowerCase() !== owner.email?.trim().toLowerCase())) throw new Error('The saved workspace belongs to another account.');
    for (const run of this.data.runs) {
      if (['running', 'starting', 'cancel_requested', 'queued', 'awaiting_approval', 'waiting_for_agent'].includes(run.status)) {
        run.status = 'interrupted'; run.error = 'The app closed before this run was confirmed. Review the result before asking again.';
      }
    }
    this.indexCaptureReceipts();
    cleanupLocalTrash(this);
    // Earlier clients saved drafts without their runtime generation. After a reset their origin cannot be inferred.
    for(const thread of this.data.threads){
      if(thread.runtimeGeneration>0&&thread.replyDraft&&thread.replyDraft.generation===undefined){
        (thread.unboundReplyDrafts||=[]).push(thread.replyDraft);delete thread.replyDraft;
      }
    }
    retireBundledPlanning(this.data);
    initializeCapabilities(this);
    for (const run of this.data.runs) for (const request of run.toolRequests || []) { if (request.status === 'dispatching') request.status = 'uncertain'; else if (['awaiting_approval', 'approved'].includes(request.status)) request.status = 'interrupted'; }
    this.save();
  }
  indexCaptureReceipts() {
    // Capture identities outlive visible rows and Trash expiry. Keep only
    // identity and request hashes; never retain another copy of original text.
    this.data.captureReceipts ||= {};
    const originals=[...this.data.records,...Object.values(this.data.cardState?.trash||{}).map(item=>item.record)];
    for(const record of originals)if(record?.receipt&&!Object.hasOwn(this.data.captureReceipts,record.receipt))Object.defineProperty(this.data.captureReceipts,record.receipt,{enumerable:true,writable:true,configurable:true,value:{id:record.id,requestHash:record.captureRequestHash||null,textHash:createHash('sha256').update(record.text||'').digest('hex')}});
  }
  save() {
    const disk=existsSync(this.path)?createHash('sha256').update(readFileSync(this.path)).digest('hex'):null;
    if(disk!==this.diskHash)throw Object.assign(new Error('The local desk changed outside this window. Reopen it before writing; its originals are kept.'),{status:409});
    this.indexCaptureReceipts();
    // Encoding once serves both the write and the digest; hashing the string
    // again would pay the same UTF-8 conversion a second time.
    const bytes=Buffer.from(JSON.stringify(this.data)),temporary=this.path+'.new-'+randomUUID();
    const fd=openSync(temporary,'wx',0o600);
    try{writeFileSync(fd,bytes);fsyncSync(fd);}finally{closeSync(fd);}
    // Never reuse an interrupted save: its opaque bytes belong in the archive.
    try{renameSync(temporary,this.path);}catch(error){try{unlinkSync(temporary);}catch{}throw error;}
    this.diskHash=createHash('sha256').update(bytes).digest('hex');
    const directoryFD=openSync(this.directory,'r');try{fsyncSync(directoryFD);}finally{closeSync(directoryFD);}
    this.recordsRevisionDirty=true;
  }
  // Readers compare revisions far more often than the desk is written, so the
  // digest is computed on demand instead of on every save.
  get recordsRevision(){
    if(this.recordsRevisionDirty||!this.recordsRevisionValue){
      this.recordsRevisionValue=createHash('sha256').update(JSON.stringify({records:this.data.records,cardState:this.data.cardState})).digest('hex');
      this.recordsRevisionDirty=false;
    }
    return this.recordsRevisionValue;
  }
  require(collection, id) {
    const value = this.data[collection].find(item => item.id === id);
    if (!value) throw Object.assign(new Error('This item was not found.'), { status: 404 });
    return value;
  }
  snapshot(host) {
    const records = orderedRecords(this);
    return {
      host, library: publicLibrary(this), preferences:readPreferences(this.data.preferences),
      agents: this.data.agents.map(({ skillPaths, ...agent }) => ({ ...agent, skills: agent.kind === 'tormie' ? (agent.accountSetup?.skills || []).filter(x => x.enabled).map(x => x.name) : agentAbilities(this, agent).skills.filter(x => x.enabled).map(x => x.name), abilities: agentAbilities(this, agent), skillCount: agent.kind === 'tormie' ? (agent.accountSetup?.skills || []).filter(x => x.enabled).length : agent.capabilities?.skills.filter(x => x.enabled).length ?? skillPaths?.length ?? 0 })),
      recordsRevision: this.recordsRevision, records: records.slice(0, 80), recordsTotal: records.length, hasMoreRecords: records.length > 80,
      threads: this.data.threads.map(({ sessionFile, previousSessions, unboundReplyDrafts, profile, ...thread }) => {
        const earlier=previousSessions?.findLast(session=>session.replyDraft?.text);
        const prior=earlier?{...earlier.replyDraft,generation:earlier.generation}:unboundReplyDrafts?.at(-1);
        return {...thread,...(prior?{earlierReplyDraft:prior}:{}),requiresNewConversation:Boolean(profile?.skillPaths?.length&&!profile.capabilitySnapshot)};
      }),
      runs: this.data.runs.map(({ profile, ...run }) => ({ ...run, agentRevision: run.agentRevision ?? profile?.revision, model: profile ? { provider: profile.provider, id: profile.model } : undefined,
        artifacts: (run.artifacts || []).map(({ localPath, previewPath, ...artifact }) => artifact)
      }))
    };
  }
}
