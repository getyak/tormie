import { icon } from './icons.mjs';
import { agentIdentityMarkup } from './mentions.mjs';

const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const pending = new Set(['queued','starting','running','awaiting_approval','waiting_for_agent','cancel_requested']);
export const active = run => pending.has(run?.status);
export const workStatus = status => ({queued:'Waiting',starting:'Connecting',running:'Working',awaiting_approval:'Needs your approval',waiting_for_agent:'Waiting for another Agent',completed:'Completed',failed:'Couldn’t finish',cancelled:'Stopped',cancel_requested:'Stopping…',interrupted:'Needs checking'})[status] || status || 'Status unavailable';

export function requestErrorDetails(run) {
  const detail = run.requestError;
  if (!detail || !['rejected','uncertain'].includes(detail.kind)) return '';
  const status = Number.isInteger(detail.status) ? `HTTP ${detail.status} · ` : '';
  return `<p class="small muted">${detail.kind === 'rejected' ? 'Request rejected' : 'Request outcome unconfirmed'} · ${esc(status)}${esc(detail.code)}${detail.attemptKind === 'rejected' ? ' · Latest attempt rejected' : ''}</p>`;
}

export function requestRecovery(run, author) {
  if (author?.kind !== 'tormie' || !run.remoteRequest) return '';
  const rejected = run.status === 'failed' && run.requestError?.kind === 'rejected' && !run.remoteRunId && !run.admissionUncertain;
  if (run.status !== 'interrupted' && !rejected) return '';
  const privacy = run.requestError?.recovery === 'privacy' ? '<button class="button subtle" data-action="review-request-privacy">Review AI permissions</button>' : '';
  return privacy + `<button class="button subtle" data-action="reconcile-account" data-id="${esc(run.id)}">${rejected ? 'Retry original request' : 'Check original request'}</button>`;
}

export function sourceSnapshot(thread, record) {
  return thread.originalText ?? (thread.recordVersion === record?.version ? record.text : record?.versions?.find(item => item.version === thread.recordVersion)?.text);
}

export function workSources(run,thread,record) {
  if(run.delegation)return (run.delegation.sources || []).map(ref=>({version:ref.version,text:ref.quote,label:'Selected excerpt',recordId:ref.record_id}));
  if(run.recordVersion && run.recordVersion!==thread.recordVersion){
    const anchor=thread.priorAnchors?.[run.recordVersion];
    if(!anchor)return [];
    thread={...thread,...anchor};
  }
  return [{version:thread.recordVersion,text:sourceSnapshot(thread,record),label:thread.sourceLayer==='derived_transcript'?'Derived transcript':thread.sourceLayer==='original_text'?'Original note':'Source text',recordId:thread.recordId}];
}

export function workIdentity(author, run) {
  return `<span class="work-avatar" aria-hidden="true">${agentIdentityMarkup(author || {name:'Agent'})}</span><span class="work-agent"><strong>${esc(author?.name || 'Agent')}</strong><span class="work-location">${author?.kind === 'tormie' ? 'Your account' : 'On My Mac'}</span></span><span class="work-status" data-status="${esc(run.status)}">${esc(workStatus(run.status))}</span>`;
}

// Receipts are supplied by the existing tool renderer. This view never invokes a
// tool, changes permissions or substitutes a current original for an old source.
export function workCard({run, thread, author, record, text, preview, discussing = false, receipts = ''}) {
  const id = esc(run.id);
  const step = active(run) ? run.activity?.at(-1)?.label : null;
  const header = `<button id="record-work-${id}" class="record-feedback" data-action="show-discussion" data-id="${esc(record.id)}" data-thread="${esc(thread.id)}" aria-label="Open ${esc(author?.name || 'Agent')} reply">
      <span class="feedback-meta">${workIdentity(author,run)}${icon('right',14)}</span>
      ${(run.recordVersion??thread.recordVersion) !== record.version ? `<span class="work-source-version">Based on version ${esc(run.recordVersion??thread.recordVersion)}</span>` : ''}
      ${!discussing && (step || preview) ? `<span class="feedback-preview">${esc(step || preview)}</span>` : ''}
    </button>`;
  // The inspector already owns the evidence, tool decisions and result for this thread.
  if (discussing) {
    return `<div class="record-work-item work-card discussion-current" data-record-run="${id}" data-status="${esc(run.status)}">${header}</div>`;
  }
  const sources = workSources(run,thread,record);
  const sourceMarkup=sources.map((ref,index)=>`<div class="work-source"><p class="work-source-label">${esc(ref.label)} · version ${esc(ref.version)}</p><p class="work-source-excerpt">${esc(ref.text?.slice(0,240) ?? 'This earlier original is not available in this view.')}${ref.text?.length>240?'…':''}</p><button class="text-button" id="work-inspect-${id}-${index}" data-action="work-source" data-run-id="${id}" data-source-index="${index}">Inspect source</button></div>`).join('');
  const approval = run.toolRequests?.find(item => item.status === 'awaiting_approval');
  const activities = (run.activity || []).map(item => `<div class="work-step" data-status="${esc(item.status)}"><span class="work-step-mark" aria-hidden="true"></span><div><strong>${esc(item.label)}</strong>${item.detail ? `<p>${esc(item.detail)}</p>` : ''}</div></div>`).join('');
  const artifacts = (run.artifacts || []).map(file => `<button class="artifact" data-action="artifact" data-id="${esc(file.id)}"><span class="file-icon">${icon('file',20)}</span><div><strong>${esc(file.name)}</strong><span>Saved in ${esc(file.workspaceLabel || 'your workspace')}</span></div>${icon('open',15)}</button>`).join('');
  const result = text ? `<button class="read-result" id="read-result-${id}" data-action="read-record-result" data-run-id="${id}">${pending.has(run.status) ? 'Read partial reply' : 'Read result'} ${icon('open',13)}</button>` : '';
  return `<div class="record-work-item work-card" data-record-run="${id}" data-status="${esc(run.status)}">
    ${header}
    ${approval ? `<div class="work-decision"><span>${esc(approval.connectionName || 'Tool request')}</span><button class="button primary" id="work-approval-${id}" data-cap-action="review-tool" data-run-id="${id}" data-request-id="${esc(approval.id)}">Review tool call</button></div>` : ''}
    ${run.error ? `<p class="work-next-step">${esc(run.error)}</p>` : ''}
    ${requestRecovery(run,author)}
    ${['failed','interrupted'].includes(run.status)&&!run.requestError?'<p class="work-next-step">Open the discussion to review and ask again.</p>':''}
    <div class="work-facets">
      <details class="work-sources" data-keep="work-sources-${id}"><summary id="work-sources-${id}">${icon('right',12)}<span>Sources</span><span class="work-facet-count">${run.delegation?`${sources.length} selected excerpts`:'Selected note'}${run.memorySources?.length ? ` + ${esc(run.memorySources.length)} Memory` : ''}</span></summary><div class="work-facet-body">${sourceMarkup}${run.memorySources?.length ? `<button class="text-button" data-action="account-memory-sources" data-run-id="${id}">Inspect Account Memory</button>` : run.memorySourcesRedacted ? '<p class="small muted">Account Memory sources are unavailable in this session.</p>' : ''}</div></details>
      <details class="work-activity" data-keep="work-activity-${id}"><summary id="work-activity-${id}">${icon('right',12)}<span>Activity</span><span class="work-facet-count">${(run.activity || []).length} steps · ${(run.toolRequests || []).length} calls</span></summary><div class="work-facet-body">${requestErrorDetails(run)}${activities || '<p class="small muted">No activity recorded yet.</p>'}${receipts}</div></details>
      <details class="work-results" data-keep="work-results-${id}"><summary id="work-results-${id}">${icon('right',12)}<span>Results</span><span class="work-facet-count">${text ? pending.has(run.status) ? 'Partial reply' : run.status === 'completed' ? 'Reply ready' : 'Partial reply kept' : 'No reply yet'}${run.artifacts?.length ? ` · ${run.artifacts.length} files` : ''}</span></summary><div class="work-facet-body">${result.replace('Read result','Open reply')}${artifacts}${!text && !artifacts ? '<p class="small muted">Results will appear here when available.</p>' : ''}</div></details>
    </div>
    ${!pending.has(run.status) && text ? result.replace(`id="read-result-${id}"`, `id="work-read-${id}"`) : ''}
  </div>`;
}
