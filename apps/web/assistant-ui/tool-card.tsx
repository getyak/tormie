import { useContext, createContext, useState } from 'react';
import type { ToolCallMessagePartProps } from '@assistant-ui/react';
import { Check, ChevronDown, CircleAlert, LoaderCircle, ShieldCheck, Wrench, X } from 'lucide-react';
import type { Host, Snapshot } from './types';

export const ConversationContext = createContext<{ host: Host; snapshot: Snapshot; sourceTrigger: ReturnType<typeof import('../card-citations.mjs').createCardCitations>['sourceTrigger'] }>(null!);
const labels: Record<string, string> = { pending: 'Permission needed', awaiting_approval: 'Permission needed', dispatching: 'Running on connected service…', running: 'Running on connected service…', approved: 'Allowed · waiting for service', complete: 'External result', denied: 'Declined · no tool was run', cancelled: 'Cancelled · no further tool will run', failed: 'Tool failed', uncertain: 'Outcome unconfirmed · check the external service before trying again' };
const json = (value: unknown) => JSON.stringify(value, null, 2);
function Result({ value }: { value: unknown }) {
  const [open, setOpen] = useState(false);
  const content = value && typeof value === 'object' && 'content' in value && Array.isArray(value.content) ? value.content : [];
  const text = content.filter((part): part is { type: string; text: string } => !!part && typeof part === 'object' && part.type === 'text' && typeof part.text === 'string').map(part => part.text).join('\n\n');
  // Treat external tool output as untrusted plain text, including embedded HTML.
  const display = text || (typeof value === 'string' ? value : value && typeof value === 'object' && 'text' in value && typeof value.text === 'string' ? value.text : json(value));
  return <><div className="aui-result-text">{display}</div><details className="aui-json" onToggle={event => setOpen(event.currentTarget.open)}><summary><ChevronDown size={14} />Raw result</summary>{open && <pre>{json(value)}</pre>}</details></>;
}
export function ToolCard({ toolCallId, respondToApproval }: ToolCallMessagePartProps) {
  const { snapshot } = useContext(ConversationContext);
  const run = snapshot.runs.find(run => run.tool_requests?.some(item => `${run.id}:${item.id}` === toolCallId));
  const item = run?.tool_requests?.find(item => `${run!.id}:${item.id}` === toolCallId);
  if (!item) return null;
  const pending = ['pending', 'awaiting_approval'].includes(item.status);
  const running = ['running', 'dispatching', 'approved'].includes(item.status);
  const caution = ['failed', 'uncertain'].includes(item.status);
  const busy = snapshot.toolState.busy.has(toolCallId), error = snapshot.toolState.errors.get(toolCallId);
  const choice = snapshot.toolState.decisions.get(toolCallId);
  const Icon = pending ? ShieldCheck : running ? LoaderCircle : caution ? CircleAlert : item.status === 'complete' ? Check : X;
  const errorText = typeof item.error === 'string' ? item.error : item.error?.message;
  return <article className="chat-tool-event aui-tool" data-chat-tool={toolCallId} data-state={item.status}>
    <header className="aui-tool-heading"><span className="aui-tool-icon"><Wrench size={17} /></span><div><span className="aui-tool-service">{item.service}</span><h3>{item.tool}</h3></div><Icon size={17} className={running ? 'aui-spin' : ''} /></header>
    <p className="chat-tool-state" role="status">{labels[item.status] || 'Status unavailable'}</p>
    {pending && <p className="aui-tool-explanation">Review what will be sent to {item.service}. Your choice applies to this request once.</p>}
    <details className="chat-tool-arguments aui-arguments" open={pending || undefined}>
      <summary><ChevronDown size={14} />Arguments</summary>
      <dl>{Object.entries(item.arguments || {}).map(([key, value]) => <div key={key}><dt>{key.replace(/_/g, ' ')}</dt><dd>{typeof value === 'string' ? value : json(value)}</dd></div>)}</dl>
      <details className="aui-json"><summary>Exact JSON</summary><pre>{json(item.arguments)}</pre></details>
    </details>
    {item.result !== undefined && <section className="chat-tool-result"><h4>Result from {item.service}</h4><Result value={item.result} /></section>}
    {errorText && <p className="aui-error">{errorText}</p>}
    {error && <p className="aui-error" role="alert">{error}</p>}
    {pending && <div className="chat-tool-actions"><button type="button" className="aui-button aui-primary" disabled={busy} onClick={() => respondToApproval({ approved: true })}>{busy ? 'Saving choice…' : choice === true && error ? 'Retry Allow once' : 'Allow once'}</button><button type="button" className="aui-button" disabled={busy} onClick={() => respondToApproval({ approved: false })}>{choice === false && error ? 'Retry Decline' : 'Decline'}</button></div>}
  </article>;
}
