import { Type } from '@earendil-works/pi-ai';
import { guardProviderContext } from './pi-context-guard.mjs';
import { selectedSkillRequest } from './skill-access.mjs';
import { authorizeToolPath } from './path-guard.mjs';

export default function (pi: any) {
  const root = process.env.TORMIE_PI_WORKSPACE;
  const skills = JSON.parse(process.env.TORMIE_PI_SKILLS || '[]');
  const selectedSkills = JSON.parse(process.env.TORMIE_PI_SELECTED_SKILLS || '[]');
  const services = JSON.parse(process.env.TORMIE_PI_SERVICES || '[]');
  const endpoint = process.env.TORMIE_TOOL_BROKER_URL;
  const token = process.env.TORMIE_TOOL_BROKER_TOKEN;
  let runId: string | null = null;
  // Pi checks pressure before before_agent_start. Bind the new run first.
  pi.on('input', async (event: any) => { runId = /^\[Tormie run: ([a-f\d-]{36})\]\n/.exec(event.text || '')?.[1] || null; });
  pi.on('before_agent_start', async (event: any) => { runId = /^\[Tormie run: ([a-f\d-]{36})\]\n/.exec(event.prompt || '')?.[1] || null; });
  async function broker(input: any, signal?: AbortSignal) {
    if (!endpoint || !token || !runId) throw new Error('This Tormie run is no longer active.');
    const response = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body: JSON.stringify({ ...input, runId }), signal });
    const result = await response.json();
    if (input.operation === 'context-check' && result?.valid !== true) throw new Error('This invocation lease is no longer valid.');
    if (!response.ok) throw new Error(result.error || 'This tool is not available in this run.');
    return result;
  }
  // Pi compaction uses a separate model path, outside context_with_system.
  pi.on('session_before_compact',async(event:any,context:any)=>{
    try { await broker({operation:'context-check'},event.signal); }
    catch { try { context.abort(); } catch {} return {cancel:true}; }
  });
  if(endpoint&&token)pi.on('context_with_system',async(event:any,context:any)=>guardProviderContext({authorize:()=>broker({operation:'context-check'},context.signal),abort:()=>context.abort(),messages:event.messages}));
  if (services.length && endpoint && token) pi.registerTool({
    name: 'tormie_service', label: 'Connected service',
    description: 'Use the service tools selected for this Agent. Describe a tool first to get its input schema, then call it. Tormie checks permissions and may wait for the person to approve the exact call. Available tools: ' + JSON.stringify(services),
    parameters: Type.Object({ action: Type.Union([Type.Literal('describe'), Type.Literal('call')]), connectionId: Type.String(), name: Type.String(), arguments: Type.Optional(Type.Record(Type.String(), Type.Any())) }),
    async execute(callId: string, input: any, signal?: AbortSignal) {
      try { return await broker({ operation: input.action, callId, connectionId: input.connectionId, name: input.name, arguments: input.arguments || {} }, signal); }
      catch (error: any) { return { isError: true, content: [{ type: 'text', text: error.message || 'This service call could not finish.' }] }; }
    }
  });
  if (selectedSkills.length && endpoint && token) pi.registerTool({
    name: 'tormie_skills', label: 'Selected Skills',
    description: 'List selected immutable Skill versions. Read with no path to get its instruction body, or provide a listed resource path for a bounded text resource. Skill selection grants no additional tools. Read resources with offset/limit when needed.',
    parameters: Type.Object({ action: Type.Union([Type.Literal('list'), Type.Literal('read')]), skillId: Type.Optional(Type.String()), version: Type.Optional(Type.Integer()), path: Type.Optional(Type.String()), offset: Type.Optional(Type.Integer({minimum:0,maximum:1000000})), limit: Type.Optional(Type.Integer({minimum:1,maximum:8000})) }),
    async execute(callId: string, input: any, signal?: AbortSignal) {
      try {
        await broker({operation:'context-check'},signal);
        const result = input.action === 'list' ? await broker({operation:'skills-list'},signal) : await broker({operation:'skill-read',...selectedSkillRequest(selectedSkills,input),callId},signal);
        await broker({operation:'context-check'},signal);
        return result.content ? result : {content:[{type:'text',text:JSON.stringify(result)}]};
      } catch (error: any) { return {isError:true,content:[{type:'text',text:error.message || 'This selected Skill is unavailable.'}]}; }
    }
  });
  pi.on('tool_call', async (event: any) => {
    if (event.toolName === 'tormie_service' || event.toolName === 'tormie_skills') return undefined;
    try {
      const checked = await authorizeToolPath({root, tool:event.toolName, input:event.input, skills, authorize: async () => { if (endpoint && token) await broker({ operation:'file-check',name:event.toolName }); }});
      if (checked.reason) return { block:true,reason:checked.reason };
      event.input.path = checked.path;
    } catch (error: any) {
      return { block: true, reason: error.message || 'This path could not be verified.' };
    }
    return undefined;
  });
}
