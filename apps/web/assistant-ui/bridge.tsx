import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import { AssistantRuntimeProvider, useExternalStoreRuntime } from '@assistant-ui/react';
import { ConversationContext } from './tool-card';
import { Conversation } from './thread';
import { toThreadMessages } from './runtime';
import type { Host, Run, SavedMessage, Snapshot, ToolState } from './types';
import { createCardCitations, citationFromHref } from '../card-citations.mjs';
import { collectInspectedSources } from '../insight-sources.mjs';

export function mountAssistantChat({ root, scroller, ...host }: Host & { root: HTMLElement; scroller: HTMLElement }) {
  let snapshot: Snapshot = { messages: [], runs: [], toolState: { busy: new Set(), errors: new Map(), decisions: new Map() }, suppressEmpty: false };
  const listeners = new Set<() => void>();
  let disposed = false;
  const citations = createCardCitations({ root, getOwner: host.getCitationOwner,
    resolveSource: anchor => {
      const row = anchor.closest<HTMLElement>('[data-message-id],[data-run-id]');
      const message = snapshot.messages.find(item => item.id === row?.dataset.savedMessageId);
      const run = snapshot.runs.find(item => item.id === row?.dataset.runId);
      return citationFromHref(anchor.getAttribute('href'), collectInspectedSources(message?.citation_sources ?? message?.sources ?? message?.references ?? [], run?.tool_requests || []));
    }, loadSource: host.loadCitationSource, onOpenSource: host.onCitationSource });
  const subscribe = (listener: () => void) => { listeners.add(listener); return () => listeners.delete(listener); };
  const getSnapshot = () => snapshot;
  function update(next: Partial<Snapshot>) { if (disposed) return; snapshot = { ...snapshot, ...next }; listeners.forEach(listener => listener()); }
  function reconcileRuns(runs: Run[], authoritative = false) {
    return runs.map(run => {
      const prior = snapshot.runs.find(item => item.id === run.id);
      const awaitingSavedMessage = !authoritative && run.status === 'complete' && !snapshot.messages.some(message => message.id === run.message_id) && !!(prior?.awaitingSavedMessage || prior && ['pending', 'running', 'awaiting_approval'].includes(prior.status));
      return { ...run, awaitingSavedMessage };
    });
  }
  function App() {
    const state = useSyncExternalStore(subscribe, getSnapshot);
    const [latest, setLatest] = useState(false);
    const following = useRef(true);
    const onNew = useCallback(async (message: { content: readonly { type: string; text?: string }[] }) => { await host.onSend(message.content.filter(part => part.type === 'text').map(part => part.text || '').join('\n')); }, []);
    const runtime = useExternalStoreRuntime({ messages: toThreadMessages(state), convertMessage: message => message, isRunning: state.runs.some(run => ['pending', 'running', 'dispatching'].includes(run.status)), onNew,
      onRespondToToolApproval: ({ approvalId, approved }) => host.onDecision(approvalId, approved) });
    useEffect(() => {
      const scroll = () => { const near = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 72; following.current = near; if (near) setLatest(false); };
      scroller.addEventListener('scroll', scroll, { passive: true });
      return () => scroller.removeEventListener('scroll', scroll);
    }, []);
    useLayoutEffect(() => {
      citations.reconcile();
      if (!scroller.clientHeight) return;
      if (following.current) scroller.scrollTop = scroller.scrollHeight;
      else setLatest(true);
    }, [state.messages, state.runs]);
    // A hidden split pane can reopen without a data update.
    useEffect(() => { const observer = new ResizeObserver(() => { if (following.current && scroller.clientHeight) scroller.scrollTop = scroller.scrollHeight; }); observer.observe(scroller); return () => observer.disconnect(); }, []);
    return <AssistantRuntimeProvider runtime={runtime}><ConversationContext.Provider value={{ host, snapshot: state }}><Conversation latest={latest} onLatest={() => { following.current = true; scroller.scrollTop = scroller.scrollHeight; setLatest(false); }} /></ConversationContext.Provider></AssistantRuntimeProvider>;
  }
  const reactRoot = createRoot(root); reactRoot.render(<App />);
  return {
    messages(messages: SavedMessage[], suppressEmpty = false) { update({ messages, suppressEmpty }); },
    replaceRuns(runs: Run[]) { update({ runs: reconcileRuns(runs, true) }); },
    updateRun(run: Run) { update({ runs: reconcileRuns(snapshot.runs.some(item => item.id === run.id) ? snapshot.runs.map(item => item.id === run.id ? run : item) : [...snapshot.runs, run]) }); },
    tools(runs: Run[], toolState: ToolState, authoritative = false) { update({ runs: reconcileRuns(runs, authoritative), toolState: { busy: new Set(toolState.busy), errors: new Map(toolState.errors), decisions: new Map(toolState.decisions) } }); },
    dispose() { disposed = true; citations.dispose(); listeners.clear(); reactRoot.unmount(); }
  };
}
