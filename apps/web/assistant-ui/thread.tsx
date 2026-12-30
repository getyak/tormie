import { renderAnswerView } from '../answer-view.mjs';
import { useContext, useLayoutEffect, useRef } from 'react';
import { ActionBarPrimitive, MessagePrimitive, ThreadPrimitive, useAuiState, type ReasoningMessagePartProps } from '@assistant-ui/react';
import { MarkdownTextPrimitive } from '@assistant-ui/react-markdown';
import { ArrowDown, Check, ChevronDown, Copy, FileText, MessageSquareQuote, Share2 } from 'lucide-react';
import { ConversationContext, ToolCard } from './tool-card';
import type { Run, SavedMessage } from './types';
import { citationAttributes } from '../card-citation-core.mjs';
import { collectMessageCitationSources } from '../insight-sources.mjs';

import {renderContact} from '../contact-card.mjs';
function Contacts({original}:{original:SavedMessage}) {
  const node=useRef<HTMLDivElement>(null);
  const {host}=useContext(ConversationContext);
  const key=JSON.stringify(original.contact_cards);
  useLayoutEffect(()=>{
    if(!host.contactRequest || !node.current)return;
    node.current.replaceChildren(...(original.contact_cards||[]).map(c=>renderContact(c,host.contactRequest!)));
  },[key,host]);
  return <div ref={node}/>;
}
function Answer({ original }: { original: SavedMessage }) {
  const node = useRef<HTMLDivElement>(null);
  const { host } = useContext(ConversationContext);
  const answered = useAuiState(s => {
    const list = s.thread.messages;
    const index = list.findIndex(message => (message.metadata?.custom as { original?: SavedMessage } | undefined)?.original?.id === original.id);
    return index >= 0 && list.slice(index + 1).some(message => message.role === 'user');
  });
  useLayoutEffect(() => {
    const panel = renderAnswerView(original, { onSource:host.onCitationSource, onDraft:host.onDraft, onOption:host.onOption, answered });
    if (panel) node.current?.replaceChildren(panel);
    return () => panel?.remove();
  }, [original,host,answered]);
  return <div ref={node} />;
}

function Markdown() {
  const message = useAuiState(s => s.message);
  const original = message.metadata.custom?.original as SavedMessage | undefined;
  const run = message.metadata.custom?.run as Run | undefined;
  const sources = collectMessageCitationSources(original, run?.tool_requests || []);
  return <MarkdownTextPrimitive className="message-body aui-markdown" smooth={false} defer skipHtml
    components={{ a: ({ node, ...props }) => {
      if (props.href?.startsWith('#tormie-source/')) {
        const attributes = citationAttributes(props.href, sources);
        return attributes ? <a {...props} {...attributes} /> : <span className="card-citation-unavailable" title="This source is unavailable">{props.children}</span>;
      }
      return <a {...props} target="_blank" rel="noopener noreferrer" />;
    }, img: ({ node, ...props }) => <a href={props.src}>View image</a> }} />;
}
function Reasoning({ text, status }: ReasoningMessagePartProps) {
  return <details className="aui-reasoning"><summary><ChevronDown size={14} />{status.type === 'running' ? 'Thinking…' : 'Reasoning'}</summary><div>{text}</div></details>;
}
function CopyButton() {
  const copied = useAuiState(s => s.message.isCopied);
  return <ActionBarPrimitive.Copy className="aui-icon-button" aria-label="Copy message" title={copied ? 'Copied' : 'Copy'}>{copied ? <Check size={15} /> : <Copy size={15} />}</ActionBarPrimitive.Copy>;
}
export function Message() {
  const { host } = useContext(ConversationContext);
  const message = useAuiState(s => s.message);
  const original = message.metadata.custom?.original as SavedMessage | undefined;
  const run = message.metadata.custom?.run as Run | undefined;
  const eventOnly = message.metadata.custom?.eventOnly === true;
  const assistant = message.role === 'assistant';
  const sources = original?.sources || original?.references || [];
  const running = message.status?.type === 'running';
  const failed = message.status?.type === 'incomplete' && message.status.reason === 'error';
  return <MessagePrimitive.Root className={`${eventOnly ? 'aui-run-event' : `message ${assistant ? 'assistant' : 'user'}`} aui-message`} data-message-id={original?.id} data-saved-message-id={original?.id} data-run-id={run?.id}>
    {!eventOnly && <div className="aui-message-author">{assistant && <span className="aui-avatar"><img src="/design/assets/tormie/app-icon.png" alt="" /></span>}<span>{assistant ? 'Tormie' : 'You'}</span>{original?.created_at && <time dateTime={original.created_at}>{Number.isFinite(Date.parse(original.created_at)) ? new Intl.DateTimeFormat('en', { hour: 'numeric', minute: '2-digit' }).format(new Date(original.created_at)) : ''}</time>}</div>}
    <div className="aui-message-content"><MessagePrimitive.Parts components={{ Text: assistant ? Markdown : undefined, Reasoning, tools: { Fallback: ToolCard }, Empty: () => running ? <span className="aui-writing" role="status">Writing<span>…</span></span> : null }} /></div>
    {assistant && !!original?.contact_cards?.length && <Contacts original={original} />}
    {assistant && !!original?.answer_view && <Answer original={original} />}
    {sources.length > 0 && <details className="message-sources aui-sources" open={!assistant || undefined}><summary><FileText size={14} />Sources <span>{sources.length}</span><ChevronDown size={13} /></summary><div className="aui-source-grid" onClick={event => { const button = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-source-record]'); if (button) host.onSource(button.dataset.sourceRecord!, button.dataset.sourceVersion!); }} dangerouslySetInnerHTML={{ __html: sources.map(source => host.sourceHTML(source, assistant)).join('') }} /></details>}
    {failed && <p className="aui-error" role="alert">{run?.error?.message || 'The reply did not finish. Your message was saved.'}</p>}
    {original && <ActionBarPrimitive.Root className="aui-message-actions" hideWhenRunning={false}><CopyButton /><button type="button" className="aui-icon-button" aria-label="Reply to this message" title="Reply" onClick={() => host.onReply(original.text || original.content || '')}><MessageSquareQuote size={15} /></button><button type="button" className="aui-icon-button" aria-label="Share this message as a card" title="Share card" onClick={() => host.onShare(original.id)}><Share2 size={15} /></button><details className="aui-more-actions"><summary aria-label="More message actions">•••</summary><button type="button" className="aui-button" onClick={() => host.onSelect(original.id)}>Select messages</button></details></ActionBarPrimitive.Root>}
  </MessagePrimitive.Root>;
}
export function Conversation({ latest, onLatest }: { latest: boolean; onLatest: () => void }) {
  const { host, snapshot } = useContext(ConversationContext);
  return <ThreadPrimitive.Root className="aui-thread">
    <ThreadPrimitive.Empty>{!snapshot.suppressEmpty && <div className="workspace-empty companion-empty aui-empty"><img src="/design/assets/tormie/app-icon.png" alt="" /><h3>A little room to think.</h3><p>Start with what’s on your mind,<br />or bring a note into the conversation.</p><button type="button" id="browseRecords" className="aui-button" onClick={host.onBrowse}>Browse records</button></div>}</ThreadPrimitive.Empty>
    <ThreadPrimitive.Messages components={{ UserMessage: Message, AssistantMessage: Message }} />
    {latest && <button type="button" className="aui-latest aui-button" onClick={onLatest}><ArrowDown size={15} />Latest</button>}
  </ThreadPrimitive.Root>;
}
