import { createHash } from 'node:crypto';
import { contextAllows } from './conversation-evidence.mjs';
import { WORKSPACE_CORE, WORKSPACE_DIRECTORIES, patchWorkspaceMemory, workspaceAllows, workspacePath } from './agent-workspace.mjs';
import { fail } from './store.mjs';

const roots = [...WORKSPACE_CORE, 'HEARTBEAT.md'];
const paths = [...roots, ...WORKSPACE_DIRECTORIES.map(directory=>directory+'*')];
const scheduledPaths=['memory/*','blogs/*'];
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const workspaceTool = { type:'function', function:{
  name:'tormie_agent_workspace',
  description:'List files or read one exact workspace path. On explicit request propose changes for owner review. For lasting preferences read MEMORY.md then prefer memory.edits with its base_hash. Read each target entry in full. Use the tormie-entry ID to update or remove only that entry. Add needs title and text. Other file changes use changes instead, with complete contents and base_hash for replace. For a dated journal use memory/YYYY-MM-DD.md. A pending proposal has not changed any file or permission.',
  parameters:{type:'object',properties:{action:{type:'string',enum:['list','read','propose']},
    directory:{type:'string',enum:WORKSPACE_DIRECTORIES},path:{type:'string',maxLength:260},offset:{type:'integer',minimum:0},
    limit:{type:'integer',minimum:1,maximum:2000},rationale:{type:'string',maxLength:600},
    memory:{type:'object',required:['base_hash','edits'],additionalProperties:false,properties:{
      base_hash:{type:'string',minLength:64,maxLength:64},
      edits:{type:'array',minItems:1,items:{type:'object',required:['op'],additionalProperties:false,properties:{
        op:{type:'string',enum:['add','update','remove']},id:{type:'string'},title:{type:'string'},text:{type:'string'}
      }}}
    }},
    changes:{type:'array',minItems:1,maxItems:8,items:{type:'object',properties:{op:{type:'string',enum:['create','replace','delete']},
      path:{type:'string',maxLength:260},base_hash:{type:'string',maxLength:64},content:{type:'string',maxLength:12000}},required:['op','path'],additionalProperties:false}}},
    required:['action'],additionalProperties:false}
}};
export const scheduledWorkspaceTool={type:'function',function:{...workspaceTool.function,
  description:'Submit a dated journal entry or private blog draft for owner review. This proposal does not modify the workspace or publish anything.',
  parameters:{type:'object',properties:{action:{type:'string',enum:['propose']},
    rationale:workspaceTool.function.parameters.properties.rationale,changes:workspaceTool.function.parameters.properties.changes},
    required:['action','changes'],additionalProperties:false}}};

export class RunWorkspaceTools {
  constructor(service,row,input,proof,{actorId}={}){Object.assign(this,{service,row,input,evidenceProof:proof,actorId});}
  available(){return !!(this.service.workspace&&this.input.workspace_selection&&this.input.workspace_tools_authorized===true&&
    !this.input.terminal_read_tools&&this.input.capability_manifest?.mode!=='none');}
  // Only an authored argument error can be repaired in the same turn.
  // Approval, stale revisions, access changes and unknown faults still stop.
  attempt(args){
    try{return {result:this.invoke(args)};}
    catch(error){
      if(this.input.workspace_proposal_only || !['invalid_workspace_path','invalid_workspace_arguments',
        'invalid_workspace_changes','invalid_workspace_memory','workspace_file_missing'].includes(error.code))throw error;
      return {error:{code:error.code,retryable:true,
        hint:'Nothing changed. List paths, then read MEMORY.md including the full target entry. Use memory with base_hash and edits. For add supply title and text, update needs id and text, remove only id. Do not mix memory with changes. Owner approval is required.'}};
    }
  }
  sourceAllowed(refs){
    const ceiling=this.input.workspace_source_ceiling;
    return contextAllows(this.input,refs)&&!refs.some(ref=>this.service.library?.isExcluded(this.row.user_id,ref.record_id))&&
      (!ceiling||refs.every(ref=>ceiling.some(source=>['record_id','version','coordinate','source_hash'].every(key=>source[key]===ref[key]))));
  }
  messageAllowed(id){
    const tools=this.service.conversationTools, message=tools?.evidence.message(this.row.user_id,id);
    if(!message)return false;
    const evidence=tools.evidence.inspect(this.row.user_id,message,undefined,this.input,this.evidenceProof);
    if(evidence.state!=='eligible'||!this.sourceAllowed(evidence.sources))return false;
    if(message.conversation_id===this.row.conversation_id)return true;
    try{return tools.toolPolicy(this.row.user_id,this.input.agent_id,'tormie_conversations_read',this.input.conversation_tool_grant).auto_approved===true;}
    catch{return false;}
  }
  snapshot(selected,metadataOnly=false){
    return this.service.workspace.snapshot(this.row.user_id,this.input.agent_id,this.input.workspace_selection.revision,{
      paths:selected,metadataOnly,includeEvidence:!metadataOnly,currentEligibility:true,allowSources:this.input.space_sources_authorized===true,
      liveBindings:true,capabilityManifest:this.input.capability_manifest,
      sourceAllowed:refs=>this.sourceAllowed(refs),messageAllowed:id=>this.messageAllowed(id)
    });
  }
  memoryChange(memory){
    if(!memory||typeof memory!=='object'||Object.keys(memory).some(key=>!['base_hash','edits'].includes(key)))
      fail(400,'invalid_workspace_arguments','Supply a Memory read hash and edits.');
    const ranges=[];
    for(const read of this.input.workspace_tool_reads||[]){
      if(read.arguments.action!=='read'||read.arguments.path!=='MEMORY.md')continue;
      const result=this.inspect(read.arguments,read.proof);
      if(memory.base_hash!==result.base_hash)fail(409,'workspace_file_conflict','Read the current version of MEMORY.md.');
      const start=read.arguments.offset??0;
      ranges.push([start,start+Array.from(result.text).length]);
    }
    if(!ranges.length)fail(400,'invalid_workspace_memory','Read MEMORY.md before proposing edits.');
    const file=this.snapshot(['MEMORY.md']).files[0];
    if(!file||file.hash!==memory.base_hash)fail(409,'workspace_file_conflict','Memory changed before the proposal.');
    const content=patchWorkspaceMemory(file.content,memory.edits,ranges,this.row.id);
    return {path:'MEMORY.md',op:'replace',base_hash:file.hash,content};
  }
  invoke(args){
    if(!this.available())fail(403,'workspace_tools_unavailable','This invocation has no workspace tool access.');
    const scheduled=this.input.workspace_proposal_only===true;
    if(scheduled&&args.action!=='propose')fail(403,'workspace_tools_unavailable','Scheduled work can only submit a journal or blog proposal.');
    const keys={list:['directory','offset','limit'],read:['path','offset','limit'],propose:['changes','rationale','memory']}[args.action];
    if(!Array.isArray(keys)||Object.keys(args).some(key=>key!=='action'&&!keys.includes(key))||
       args.offset!==undefined&&(!Number.isSafeInteger(args.offset)||args.offset<0)||
       args.limit!==undefined&&(!Number.isInteger(args.limit)||args.limit<1||args.limit>2000))
      fail(400,'invalid_workspace_arguments','Provide bounded workspace tool arguments.');
    if(args.action==='list'){
      if(args.directory!==undefined&&!WORKSPACE_DIRECTORIES.includes(args.directory))
        fail(400,'invalid_workspace_path','Choose one workspace directory.');
      const selection=args.directory?[args.directory+'*']:paths;
      const snapshot=this.snapshot(selection,true);
      const live=this.service.workspace.current?.(this.row.user_id,this.input.agent_id,{paths:selection,metadataOnly:true,
        liveBindings:true,capabilityManifest:this.input.capability_manifest});
      const visible=live?snapshot.files.filter(file=>live.files.some(item=>item.path===file.path)):snapshot.files;
      const offset=args.offset??0, limit=Math.min(args.limit??20,20);
      const files=visible.slice(offset,offset+limit);
      return {revision:snapshot.revision,files,next_offset:offset+files.length<visible.length?offset+files.length:null};
    }
    if(args.action==='read'){
      const path=workspacePath(args.path);
      if(path==='BOOTSTRAP.md')fail(403,'workspace_path_denied','Setup instructions are limited to Agent initialization.');
      const snapshot=this.snapshot([path]),file=snapshot.files[0];
      if(!file)fail(404,'workspace_file_missing','That file is unavailable in this workspace version.');
      if(this.service.workspace.current&&!this.service.workspace.current(this.row.user_id,this.input.agent_id,{paths:[path],metadataOnly:true,
        liveBindings:true,capabilityManifest:this.input.capability_manifest})?.files.some(item=>item.path===path))
        fail(409,'workspace_file_withdrawn','This workspace file was removed.');
      const parts=Array.from(file.content),offset=args.offset??0,end=offset+Math.min(args.limit??1000,2000);
      return {path,revision:file.revision,base_revision:snapshot.revision,base_hash:file.hash,text:parts.slice(offset,end).join(''),
        next_offset:end<parts.length?end:null,source_refs:file.source_refs||[],message_ids:file.message_ids||[],...(file.binding?{binding:file.binding}:{})};
    }
    if(args.memory!==undefined){
      if(scheduled||args.changes!==undefined)fail(400,'invalid_workspace_arguments','Memory edits require a separate interactive proposal.');
      args={...args,changes:[this.memoryChange(args.memory)]};
    }
    if(!Array.isArray(args.changes)||args.changes.length<1||args.changes.length>8||
       scheduled&&args.changes.some(change=>!change||change.op==='delete'||!workspaceAllows(scheduledPaths,workspacePath(change.path)))||
       args.changes.some(change=>!change||typeof change!=='object'||typeof change.content==='string'&&Buffer.byteLength(change.content)>12000)||
       args.rationale!==undefined&&(typeof args.rationale!=='string'||args.rationale.length>600))
      fail(400,'invalid_workspace_arguments','Propose at most eight bounded file changes.');
    const proposal={base_revision:scheduled?this.input.workspace_proposal_revision:this.input.workspace_selection.revision,
      changes:args.changes,rationale:args.rationale??'',...(scheduled&&this.input.sources?.length?{sources:this.input.sources}:{} )};
    const actor={id:this.actorId??'run:'+this.row.id,paths:scheduled?scheduledPaths:paths,
      allowSources:scheduled||this.input.space_sources_authorized===true};
    const receipt=this.service.workspace.propose(this.row.user_id,scheduled?this.input.workspace_proposal_agent:this.input.agent_id,actor,proposal,
      'run:'+this.row.id+':'+this.service.store.receiptHash(proposal));
    return {proposal:receipt};
  }
  inspect(args,proof){
    if(!['read','list'].includes(args.action))fail(409,'workspace_read_receipt_invalid','The workspace read receipt cannot be verified.');
    const result=this.invoke(args);
    if(hash(result)!==proof)fail(409,'workspace_content_withdrawn','A workspace tool result changed before use. Start a new request.');
    return result;
  }
  proof(result){return hash(result);}
}
