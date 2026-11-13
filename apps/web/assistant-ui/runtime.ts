import type { ThreadMessageLike } from '@assistant-ui/react';
import type { Run, SavedMessage, Snapshot } from './types';

function parts(run?: Run): Exclude<ThreadMessageLike['content'], string>[number][] {
  const result: Exclude<ThreadMessageLike['content'], string>[number][] = [];
  // Only render reasoning explicitly supplied by the service. No invented steps.
  if (run?.reasoning) result.push({ type: 'reasoning', text: run.reasoning });
  for (const tool of run?.tool_requests || []) {
    const approvalID = `${run!.id}:${tool.id}`;
    const pending = ['pending', 'awaiting_approval'].includes(tool.status);
    const settled = ['complete', 'denied', 'cancelled', 'failed', 'uncertain'].includes(tool.status);
    result.push({ type: 'tool-call', toolCallId: approvalID, toolName: tool.tool,
      args: JSON.parse(JSON.stringify(tool.arguments || {})), argsText: JSON.stringify(tool.arguments || {}),
      ...(settled ? { result: tool.result ?? { status: tool.status }, isError: ['failed', 'uncertain'].includes(tool.status) } : {}),
      ...(pending ? { approval: { id: approvalID } } : {}) });
  }
  return result;
}

export function toThreadMessages(snapshot: Snapshot): ThreadMessageLike[] {
  const completed = new Map(snapshot.runs.filter(run => run.status === 'complete' && run.message_id).map(run => [run.message_id, run]));
  const consumed = new Set<string>();
  function convert(message: SavedMessage, run?: Run): ThreadMessageLike {
    if (run) consumed.add(run.id);
    return { id: run ? `run:${run.id}` : message.id, role: message.role === 'assistant' ? 'assistant' : 'user',
      content: [...(message.role === 'assistant' ? parts(run) : []), { type: 'text', text: message.text || message.content || '' }],
      ...(message.created_at && Number.isFinite(Date.parse(message.created_at)) ? { createdAt: new Date(message.created_at) } : {}),
      ...(message.role === 'assistant' ? { status: message.status === 'failed' ? { type: 'incomplete', reason: 'error' } as const : { type: 'complete', reason: 'stop' } as const } : {}),
      metadata: { custom: { original: message, run, eventOnly: false } } };
  }
  const messages = snapshot.messages.map(message => convert(message, completed.get(message.id)));
  for (const run of snapshot.runs) {
    if (consumed.has(run.id) || ['unavailable', 'not_requested'].includes(run.status)) continue;
    const content = parts(run);
    const displayText = run.status !== 'complete' || run.awaitingSavedMessage;
    if (run.partial_text && displayText) content.push({ type: 'text', text: run.partial_text });
    const active = ['pending', 'running', 'dispatching', 'approved'].includes(run.status);
    if (!content.length && !active && run.status !== 'failed') continue;
    messages.push({ id: `run:${run.id}`, role: 'assistant', content,
      status: run.status === 'awaiting_approval' ? { type: 'requires-action', reason: 'tool-calls' } : active ? { type: 'running' } : run.status === 'failed' ? { type: 'incomplete', reason: 'error' } : { type: 'complete', reason: 'stop' },
      metadata: { custom: { run, eventOnly: (!run.partial_text || !displayText) && !!run.tool_requests?.length } } });
  }
  return messages;
}
