import {docsURL, guides, reviewed} from '../packages/knowledge/product-guide.mjs';
import {fail} from './store.mjs';

export const helpTool = {type:'function', function:{
  name:'tormie_help',
  description:'Read official Tormie help. Use platforms for current client availability and downloads, capabilities for this chat’s access, or choose a guide. Use the returned Markdown citation verbatim for public facts only. Distinguish previews, invitations and companions from public access.',
  parameters:{type:'object', properties:{topic:{type:'string',enum:Object.keys(guides)}},required:['topic'],additionalProperties:false}
}};

export function helpAvailable(row,input) {
  return row.kind==='conversation' && input.agent_id==='tormie' && input.tools_authorized &&
    !!input.tool_session_hash && !input.terminal_read_tools && !input.proactive && !input.workspace_proposal_only &&
    !input.note_research && !input.note_edit_target && input.capability_manifest?.mode!=='none';
}

export function productHelp(args, runtime) {
  const {input,row} = runtime;
  if(!helpAvailable(row,input) || !runtime.localActor()) fail(403,'tool_scope_denied','Product help requires an interactive Tormie chat.');
  const {topic}=args;
  if(Object.keys(args).length!==1 || typeof topic!=='string' || !Object.hasOwn(guides,topic))
    fail(400,'invalid_help_topic','Choose a listed Tormie help topic.');
  const source=docsURL+'#'+topic;
  const result={topic,reviewed,source,citation:`[Tormie Docs](${source})`,...guides[topic]};
  if(topic==='platforms'){
    const names=access=>result.platforms.filter(p=>p.access===access).map(p=>p.name);
    const available=names('public');
    result.availability={
      public_entry_count:available.length, public_entry_points:available,
      invitation_only:names('invitation'), private_preview:names('private'),
      dependent_companions:names('companion'), listed_platform_count:result.platforms.length
    };
  }
  if(topic==='capabilities'){
    // Project only operations admitted for the current run. No connection names,
    // credentials, account identifiers or assumptions about device installation.
    const core=runtime.core;
    const connections=input.builtin_tools_only ? [] : input.capability_manifest?.connections;
    const gmail=connections?.filter(c=>c.kind==='gmail' && c.location==='account' && c.status==='connected' && c.grantRevision!==undefined);
    result.chat={
      scope:'Private runtime snapshot, separate from public docs. Granted operations for this chat only. Approval may still be required. Device version and live provider availability are unknown.',
      notes: ['tormie_notes_search','tormie_notes_read','tormie_notes_stats'].filter(name=>core?.has(name)),
      web: ['web_search','web_fetch'].filter(name=>core?.has(name)),
      gmail: [...new Set(gmail?.flatMap(c=>c.tools.map(t=>t.name)))]
    };
  }
  return result;
}

// A model may wrap a public link in the internal note-citation scheme.
// Only unwrap links to the exact public topic returned on this turn.
export function normalizeHelpLinks(text,input) {
  if(!text.includes('](#tormie-source/https://tormie.com/docs/#'))return text;
  for(const request of input.tool_state?.requests??[]){
    if(request.connection_id!=='tormie-help' || request.status!=='complete' || request.tool!==helpTool.function.name)continue;
    const topic=request.arguments?.topic;
    if(typeof topic!=='string' || !Object.hasOwn(guides,topic))continue;
    const url=docsURL+'#'+topic;
    if(request.result?.source===url)text=text.replaceAll(`](#tormie-source/${url})`,`](${url})`);
  }
  return text;
}
