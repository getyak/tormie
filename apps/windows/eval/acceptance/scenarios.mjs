// W-S016 — first launch through a complete shared workspace journey.
//
// Each phase is one application launch. A phase is a list of ordinary product entry points;
// the runner records what it observed and writes one ledger row per declared case.
//
// The expected values come from the fixture manifest and from fixture-content.mjs, so a
// scenario never hard-codes a hash or an identifier that the fixture derives from its seed.

import { MESSAGE_ONLY_REPLY } from '../fixture-content.mjs';

export const OFFLINE_TEXT = '离线保存的原始记录 offline original captured while disconnected.';
export const SEARCH_NEEDLE = '中文笔记';

export function shot(evidence, name) {
  return { op: 'screenshot', path: evidence + '/' + name + '.png' };
}

export function note(automationId, name, extra = {}) {
  return { op: 'readText', automationId, name, ...extra };
}

export function check(kind, left, right, extra = {}) {
  return { op: 'assert', kind, left, right, ...extra };
}

export function row(fields) {
  return { op: 'ledger', ...fields };
}

/// Phase 1 — installed first launch, sign in, then capture a note while the service is unreachable.
export function phase1(v) {
  return {
    name: 'signin-offline-capture',
    steps: [
      { op: 'set', name: 'app.pid', value: String(v.pid) },
      { op: 'attach', pid: '${app.pid}', timeoutMs: 60000 },
      { op: 'window', state: 'maximize' },
      { op: 'waitFor', automationId: 'Tormie.SignIn.Origin', timeoutMs: 45000 },
      { op: 'setText', automationId: 'Tormie.SignIn.Origin', text: v.origin },
      { op: 'setText', automationId: 'Tormie.SignIn.Email', text: v.email },
      { op: 'setText', automationId: 'Tormie.SignIn.Password', text: v.password },
      { op: 'click', automationId: 'Tormie.SignIn.Submit' },
      { op: 'wait', ms: 4000 },
      { op: 'attach', pid: '${app.pid}', timeoutMs: 30000 },
      { op: 'window', state: 'maximize' },
      { op: 'waitFor', automationId: 'Tormie.Nav', timeoutMs: 45000 },
      note('Tormie.Status.Account', 'account'),
      note('Tormie.Status.Origin', 'origin'),
      check('equals', '${account}', v.email),
      check('equals', '${origin}', v.origin),
      shot(v.evidence, 'phase1-signed-in'),
      row({ case: 'W-S016', step: 'sign-in', account: '${account}', origin: '${origin}' }),

      { op: 'click', automationId: 'Tormie.Nav.Notes' },
      { op: 'waitFor', automationId: 'Tormie.Notes.List', timeoutMs: 30000 },
      note('Tormie.Notes.Total', 'totalOnline'),
      row({ case: 'W-S016', step: 'notes-online', total: '${totalOnline}' }),

      { op: 'control', method: 'POST', path: '/control/cut' },
      { op: 'wait', ms: 2500 },
      { op: 'click', automationId: 'Tormie.Notes.New' },
      { op: 'wait', ms: 1200 },
      { op: 'setText', automationId: 'Tormie.Notes.Editor', text: OFFLINE_TEXT },
      { op: 'click', automationId: 'Tormie.Notes.Save' },
      { op: 'wait', ms: 5000 },
      note('Tormie.Notes.Editor', 'editorAfterSave'),
      note('Tormie.Notes.SaveState', 'saveState'),
      note('Tormie.Status.Connection', 'connection'),
      note('Tormie.Status.PendingCount', 'pending'),
      check('equals', '${editorAfterSave}', OFFLINE_TEXT),
      check('contains', '${pending}', 'pending operation'),
      shot(v.evidence, 'phase1-offline-saved'),
      row({
        case: 'W-S016',
        step: 'offline-capture',
        text: '${editorAfterSave}',
        save_state: '${saveState}',
        connection: '${connection}',
        pending: '${pending}'
      }),
      { op: 'quit', pid: '${app.pid}' }
    ]
  };
}

/// Phase 2 — a fresh launch: the offline original is still there, then the service returns and it syncs.
export function phase2(v) {
  return {
    name: 'restart-verify-sync',
    steps: [
      { op: 'set', name: 'app.pid', value: String(v.pid) },
      { op: 'attach', pid: '${app.pid}', timeoutMs: 60000 },
      { op: 'window', state: 'maximize' },
      { op: 'waitFor', automationId: 'Tormie.Nav', timeoutMs: 45000 },
      { op: 'exists', automationId: 'Tormie.SignIn.Email', name: 'signInShown', timeoutMs: 2500 },
      check('false', '${signInShown}', ''),
      note('Tormie.Status.Account', 'account'),
      note('Tormie.Status.PendingCount', 'pendingAfterRestart'),
      check('equals', '${account}', v.email),
      check('contains', '${pendingAfterRestart}', 'pending operation'),
      row({ case: 'W-S016', step: 'restart-session', account: '${account}', pending: '${pendingAfterRestart}' }),

      { op: 'click', automationId: 'Tormie.Nav.Notes' },
      { op: 'waitFor', automationId: 'Tormie.Notes.List', timeoutMs: 30000 },
      { op: 'select', automationId: 'Tormie.Notes.Item', index: 0 },
      { op: 'wait', ms: 3000 },
      note('Tormie.Notes.Editor', 'editorAfterRestart'),
      check('equals', '${editorAfterRestart}', OFFLINE_TEXT),
      shot(v.evidence, 'phase2-restart-durable'),
      row({ case: 'W-S016', step: 'restart-offline-durable', text: '${editorAfterRestart}' }),

      { op: 'control', method: 'POST', path: '/control/restore' },
      { op: 'wait', ms: 2500 },
      { op: 'click', automationId: 'Tormie.Status.Sync' },
      { op: 'wait', ms: 9000 },
      note('Tormie.Status.PendingCount', 'pendingAfterSync'),
      note('Tormie.Status.Connection', 'connectionAfterSync'),
      note('Tormie.Notes.Total', 'totalAfterSync'),
      check('equals', '${pendingAfterSync}', 'No pending operations'),
      check('equals', '${connectionAfterSync}', 'Online'),
      shot(v.evidence, 'phase2-synced'),
      row({
        case: 'W-S016',
        step: 'sync-complete',
        pending: '${pendingAfterSync}',
        connection: '${connectionAfterSync}',
        total: '${totalAfterSync}'
      }),
      { op: 'quit', pid: '${app.pid}' }
    ]
  };
}

/// Phase 3 — cite an older version's exact original text, send it to Chat and read the reply back.
export function phase3(v) {
  return {
    name: 'cite-old-version-send-chat',
    steps: [
      { op: 'set', name: 'app.pid', value: String(v.pid) },
      { op: 'attach', pid: '${app.pid}', timeoutMs: 60000 },
      { op: 'window', state: 'maximize' },
      { op: 'waitFor', automationId: 'Tormie.Nav', timeoutMs: 45000 },
      // Establish the destination before staging a citation in its composer.
      { op: 'click', automationId: 'Tormie.Nav.Chat' },
      { op: 'click', automationId: 'Tormie.Chat.NewConversation' },
      { op: 'wait', ms: 3500 },
      { op: 'click', automationId: 'Tormie.Nav.Notes' },
      { op: 'waitFor', automationId: 'Tormie.Notes.List', timeoutMs: 30000 },

      { op: 'focus', automationId: 'Tormie.Notes.Search' },
      { op: 'setText', automationId: 'Tormie.Notes.Search', text: SEARCH_NEEDLE },
      { op: 'keys', keys: '{ENTER}' },
      { op: 'wait', ms: 3500 },
      { op: 'readAll', automationId: 'Tormie.Notes.Item', name: 'results', separator: '|' },
      check('contains', '${results}', SEARCH_NEEDLE),
      { op: 'select', automationId: 'Tormie.Notes.Item', index: 0 },
      { op: 'wait', ms: 3500 },
      note('Tormie.Notes.Editor', 'currentText'),
      check('contains', '${currentText}', 'known fixture edit'),
      row({ case: 'W-S016', step: 'open-fixture-note', results: '${results}' }),

      { op: 'click', automationId: 'Tormie.Notes.Actions' },
      { op: 'click', automationId: 'Tormie.Notes.History' },
      { op: 'wait', ms: 3000 },
      { op: 'readAll', automationId: 'Tormie.Notes.HistoryVersion', name: 'versions', separator: '|' },
      check('contains', '${versions}', '1'),
      row({ case: 'W-S016', step: 'history-listed', versions: '${versions}' }),
      { op: 'click', automationId: 'Tormie.Notes.HistoryOpen', last: true },
      { op: 'wait', ms: 3500 },
      note('Tormie.Notes.SnapshotText', 'snapshotText'),
      note('Tormie.Notes.SnapshotTitle', 'snapshotTitle'),
      // The snapshot is the earlier version: it carries the original opening text and none of
      // the later edit. The byte-exact original is proven by the fixture hashes and the
      // service contract tests; a UI Automation name is not a byte-for-byte channel.
      check('contains', '${snapshotTitle}', 'Version 1'),
      check('contains', '${snapshotText}', '中文笔记'),
      check('notContains', '${snapshotText}', 'known fixture edit'),
      shot(v.evidence, 'phase3-old-version-open'),
      row({
        case: 'W-S016',
        step: 'old-version-open',
        snapshot_title: '${snapshotTitle}',
        snapshot_text: '${snapshotText}'
      }),

      { op: 'click', automationId: 'Tormie.Notes.Actions' },
      { op: 'click', automationId: 'Tormie.Notes.ReferenceInChat' },
      { op: 'wait', ms: 3500 },
      { op: 'waitFor', automationId: 'Tormie.Chat.Composer', timeoutMs: 30000 },
      { op: 'readAll', automationId: 'Tormie.Chat.ReferenceChipText', name: 'chips', separator: '|' },
      // The chip is built from several text runs, so UI Automation joins them with spaces;
      // the record id and the version are therefore asserted separately.
      check('contains', '${chips}', v.recordId),
      check('contains', '${chips}', ' v 1'),
      row({ case: 'W-S016', step: 'reference-staged', chips: '${chips}' }),

      { op: 'setText', automationId: 'Tormie.Chat.Composer', text: 'Summarise the cited original.' },
      { op: 'click', automationId: 'Tormie.Chat.Send' },
      { op: 'wait', ms: 12000 },
      note('Tormie.Chat.RunState', 'runState'),
      { op: 'readAll', automationId: 'Tormie.Chat.MessageText', name: 'messages', separator: '|' },
      { op: 'readAll', automationId: 'Tormie.Chat.SourceLabel', name: 'sources', separator: '|' },
      check('equals', '${runState}', 'Run complete'),
      check('contains', '${messages}', v.replyText),
      check('contains', '${sources}', v.recordId + ' v1'),
      shot(v.evidence, 'phase3-chat-reply'),
      row({
        case: 'W-S016',
        step: 'chat-sent',
        run_state: '${runState}',
        messages: '${messages}',
        sources: '${sources}'
      }),
      { op: 'setText', automationId: 'Tormie.Chat.Composer', text: 'Unsent follow-up stays here.' },
      { op: 'click', automationId: 'Tormie.Chat.OpenSource', last: true },
      note('Tormie.Chat.SourceOriginal', 'citedOriginal'),
      check('contains', '${citedOriginal}', '中文笔记'),
      check('notContains', '${citedOriginal}', 'known fixture edit'),
      { op: 'keys', keys: '{ESC}' },
      note('Tormie.Chat.Composer', 'draftAfterSource'),
      check('equals', '${draftAfterSource}', 'Unsent follow-up stays here.'),
      { op: 'quit', pid: '${app.pid}' }
    ]
  };
}

export const DROP_TEXT = '回执丢失后仍只保存一次 dropped acknowledgement saved exactly once.';
export const KILL_TEXT = '强杀前保存的原始记录 saved before the process was killed.';

/// Phase 4 — the service commits a create and the client never sees the acknowledgement.
/// The replay must resolve to the original receipt, so the note exists exactly once.
export function phase4(v) {
  return {
    name: 'lost-acknowledgement',
    steps: [
      { op: 'set', name: 'app.pid', value: String(v.pid) },
      { op: 'attach', pid: '${app.pid}', timeoutMs: 60000 },
      { op: 'window', state: 'maximize' },
      { op: 'waitFor', automationId: 'Tormie.Nav', timeoutMs: 45000 },
      { op: 'click', automationId: 'Tormie.Nav.Notes' },
      { op: 'waitFor', automationId: 'Tormie.Notes.List', timeoutMs: 30000 },

      { op: 'control', method: 'POST', path: '/control/drop', body: { method: 'POST', path: '/api/v1/records', count: 1 } },
      { op: 'wait', ms: 1200 },
      { op: 'click', automationId: 'Tormie.Notes.New' },
      { op: 'wait', ms: 1200 },
      { op: 'setText', automationId: 'Tormie.Notes.Editor', text: DROP_TEXT },
      { op: 'click', automationId: 'Tormie.Notes.Save' },
      { op: 'wait', ms: 7000 },
      note('Tormie.Status.PendingCount', 'pendingAfterDrop'),
      check('contains', '${pendingAfterDrop}', 'pending operation'),
      shot(v.evidence, 'phase4-acknowledgement-lost'),
      row({ case: 'W-S007', step: 'acknowledgement-lost', pending: '${pendingAfterDrop}' }),

      { op: 'click', automationId: 'Tormie.Status.Sync' },
      { op: 'wait', ms: 10000 },
      note('Tormie.Status.PendingCount', 'pendingAfterReplay'),
      check('equals', '${pendingAfterReplay}', 'No pending operations'),
      { op: 'focus', automationId: 'Tormie.Notes.Search' },
      { op: 'setText', automationId: 'Tormie.Notes.Search', text: DROP_TEXT },
      { op: 'keys', keys: '{ENTER}' },
      { op: 'wait', ms: 4000 },
      { op: 'count', automationId: 'Tormie.Notes.Item', name: 'matches' },
      check('numericEquals', '${matches}', '1'),
      shot(v.evidence, 'phase4-replayed-once'),
      row({
        case: 'W-S007',
        step: 'replay-resolved-once',
        pending: '${pendingAfterReplay}',
        matches: '${matches}'
      }),
      { op: 'quit', pid: '${app.pid}' }
    ]
  };
}

/// Phase 5a — an offline original is durable, then the process is killed without a shutdown.
export function phase5a(v) {
  return {
    name: 'kill-with-pending',
    steps: [
      { op: 'set', name: 'app.pid', value: String(v.pid) },
      { op: 'attach', pid: '${app.pid}', timeoutMs: 60000 },
      { op: 'window', state: 'maximize' },
      { op: 'waitFor', automationId: 'Tormie.Nav', timeoutMs: 45000 },
      { op: 'click', automationId: 'Tormie.Nav.Notes' },
      { op: 'waitFor', automationId: 'Tormie.Notes.List', timeoutMs: 30000 },

      { op: 'control', method: 'POST', path: '/control/cut' },
      { op: 'wait', ms: 2500 },
      { op: 'click', automationId: 'Tormie.Notes.New' },
      { op: 'wait', ms: 1200 },
      { op: 'setText', automationId: 'Tormie.Notes.Editor', text: KILL_TEXT },
      { op: 'click', automationId: 'Tormie.Notes.Save' },
      { op: 'wait', ms: 5000 },
      note('Tormie.Notes.Editor', 'editorBeforeKill'),
      note('Tormie.Status.PendingCount', 'pendingBeforeKill'),
      check('equals', '${editorBeforeKill}', KILL_TEXT),
      check('contains', '${pendingBeforeKill}', 'pending operation'),
      shot(v.evidence, 'phase5-before-kill'),
      row({ case: 'W-S005', step: 'pending-before-kill', pending: '${pendingBeforeKill}' }),
      { op: 'kill', pid: '${app.pid}' }
    ]
  };
}

/// Phase 5b — the killed client's original and its obligation survive, and it delivers exactly once.
export function phase5b(v) {
  return {
    name: 'recover-after-kill',
    steps: [
      { op: 'set', name: 'app.pid', value: String(v.pid) },
      { op: 'attach', pid: '${app.pid}', timeoutMs: 60000 },
      { op: 'window', state: 'maximize' },
      { op: 'waitFor', automationId: 'Tormie.Nav', timeoutMs: 45000 },
      { op: 'exists', automationId: 'Tormie.SignIn.Email', name: 'signInShown', timeoutMs: 2500 },
      check('false', '${signInShown}', ''),
      note('Tormie.Status.Account', 'account'),
      note('Tormie.Status.PendingCount', 'pendingAfterKill'),
      check('equals', '${account}', v.email),
      check('contains', '${pendingAfterKill}', 'pending operation'),
      { op: 'click', automationId: 'Tormie.Nav.Notes' },
      { op: 'waitFor', automationId: 'Tormie.Notes.List', timeoutMs: 30000 },
      { op: 'select', automationId: 'Tormie.Notes.Item', index: 0 },
      { op: 'wait', ms: 3000 },
      note('Tormie.Notes.Editor', 'editorAfterKill'),
      check('equals', '${editorAfterKill}', KILL_TEXT),
      shot(v.evidence, 'phase5-recovered'),
      row({ case: 'W-S005', step: 'recovered-after-kill', pending: '${pendingAfterKill}', text: '${editorAfterKill}' }),

      { op: 'control', method: 'POST', path: '/control/restore' },
      { op: 'wait', ms: 2500 },
      { op: 'click', automationId: 'Tormie.Status.Sync' },
      { op: 'wait', ms: 10000 },
      note('Tormie.Status.PendingCount', 'pendingAfterRecovery'),
      check('equals', '${pendingAfterRecovery}', 'No pending operations'),
      { op: 'focus', automationId: 'Tormie.Notes.Search' },
      { op: 'setText', automationId: 'Tormie.Notes.Search', text: KILL_TEXT },
      { op: 'keys', keys: '{ENTER}' },
      { op: 'wait', ms: 4000 },
      { op: 'count', automationId: 'Tormie.Notes.Item', name: 'matches' },
      check('numericEquals', '${matches}', '1'),
      shot(v.evidence, 'phase5-delivered'),
      row({ case: 'W-S005', step: 'delivered-after-kill', pending: '${pendingAfterRecovery}', matches: '${matches}' }),
      { op: 'quit', pid: '${app.pid}' }
    ]
  };
}

/// Phase 6 — a second account on its own clean profile never sees the first account's originals.
export function phase6(v) {
  return {
    name: 'account-isolation',
    // The orchestrator starts this phase on its own clean profile.
    steps: [
      { op: 'set', name: 'app.pid', value: String(v.pid) },
      { op: 'attach', pid: '${app.pid}', timeoutMs: 60000 },
      { op: 'window', state: 'maximize' },
      // A clean profile builds its private state on first launch, so the surface is given room.
      { op: 'waitFor', automationId: 'Tormie.SignIn.Origin', timeoutMs: 90000 },
      { op: 'setText', automationId: 'Tormie.SignIn.Origin', text: v.origin },
      { op: 'setText', automationId: 'Tormie.SignIn.Email', text: v.emailB },
      { op: 'setText', automationId: 'Tormie.SignIn.Password', text: v.passwordB },
      { op: 'click', automationId: 'Tormie.SignIn.Submit' },
      { op: 'wait', ms: 4000 },
      { op: 'attach', pid: '${app.pid}', timeoutMs: 30000 },
      { op: 'window', state: 'maximize' },
      { op: 'waitFor', automationId: 'Tormie.Nav', timeoutMs: 45000 },
      note('Tormie.Status.Account', 'account'),
      check('equals', '${account}', v.emailB),
      { op: 'click', automationId: 'Tormie.Nav.Notes' },
      { op: 'waitFor', automationId: 'Tormie.Notes.List', timeoutMs: 30000 },
      note('Tormie.Notes.Total', 'total'),
      check('contains', '${total}', 'note'),
      { op: 'focus', automationId: 'Tormie.Notes.Search' },
      { op: 'setText', automationId: 'Tormie.Notes.Search', text: SEARCH_NEEDLE },
      { op: 'keys', keys: '{ENTER}' },
      { op: 'wait', ms: 4000 },
      { op: 'count', automationId: 'Tormie.Notes.Item', name: 'matches' },
      check('numericEquals', '${matches}', '0'),
      shot(v.evidence, 'phase6-account-isolation'),
      row({
        case: 'W-S001',
        step: 'other-account-sees-nothing',
        account: '${account}',
        total: '${total}',
        matches: '${matches}'
      }),
      { op: 'quit', pid: '${app.pid}' }
    ]
  };
}

export const CANCEL_TEXT = '取消竞态 cancel this run while the model is still answering.';
export const RECOVERY_TEXT = '运行恢复 run interrupted by a process kill.';

/// Phase 7 — a run is cancelled while the model is still answering. The reply that arrives
/// afterwards must never be published, and the person's own message must stay.
export function phase7(v) {
  return {
    name: 'cancel-beats-late-model-output',
    steps: [
      { op: 'set', name: 'app.pid', value: String(v.pid) },
      { op: 'attach', pid: '${app.pid}', timeoutMs: 60000 },
      { op: 'window', state: 'maximize' },
      { op: 'waitFor', automationId: 'Tormie.Nav', timeoutMs: 45000 },
      { op: 'click', automationId: 'Tormie.Nav.Chat' },
      { op: 'waitFor', automationId: 'Tormie.Chat.Composer', timeoutMs: 30000 },
      // A fresh conversation keeps this run's answer independent of an earlier citation.
      { op: 'click', automationId: 'Tormie.Chat.NewConversation' },
      { op: 'wait', ms: 3000 },

      // The service admits the model call and then waits, so the run exists and is running.
      { op: 'control', method: 'POST', path: '/control/model/hold', body: { count: 1 } },
      { op: 'setText', automationId: 'Tormie.Chat.Composer', text: CANCEL_TEXT },
      { op: 'click', automationId: 'Tormie.Chat.Send' },
      { op: 'wait', ms: 4000 },
      note('Tormie.Chat.RunState', 'runStateBeforeCancel'),
      check('contains', '${runStateBeforeCancel}', 'Run'),
      row({ case: 'W-S012', step: 'run-in-flight', run_state: '${runStateBeforeCancel}' }),

      { op: 'click', automationId: 'Tormie.Chat.RunCancel' },
      { op: 'wait', ms: 3000 },
      note('Tormie.Chat.RunState', 'runStateAfterCancel'),
      check('contains', '${runStateAfterCancel}', 'cancelled'),

      // The model answers only now, after the cancellation.
      { op: 'control', method: 'POST', path: '/control/model/release' },
      { op: 'wait', ms: 7000 },
      note('Tormie.Chat.RunState', 'runStateAfterRelease'),
      { op: 'readAll', automationId: 'Tormie.Chat.MessageText', name: 'messages', separator: '|' },
      check('contains', '${messages}', CANCEL_TEXT),
      check('notContains', '${messages}', MESSAGE_ONLY_REPLY),
      check('notContains', '${messages}', v.replyText),
      shot(v.evidence, 'phase7-cancelled'),
      row({
        case: 'W-S012',
        step: 'late-output-discarded',
        run_state: '${runStateAfterRelease}',
        messages: '${messages}'
      }),
      { op: 'quit', pid: '${app.pid}' }
    ]
  };
}

/// Phase 8a — the client is killed while a run is still answering.
export function phase8a(v) {
  return {
    name: 'run-interrupted-by-kill',
    steps: [
      { op: 'set', name: 'app.pid', value: String(v.pid) },
      { op: 'attach', pid: '${app.pid}', timeoutMs: 60000 },
      { op: 'window', state: 'maximize' },
      { op: 'waitFor', automationId: 'Tormie.Nav', timeoutMs: 45000 },
      { op: 'click', automationId: 'Tormie.Nav.Chat' },
      { op: 'waitFor', automationId: 'Tormie.Chat.Composer', timeoutMs: 30000 },
      // A fresh conversation keeps this run's answer independent of an earlier citation.
      { op: 'click', automationId: 'Tormie.Chat.NewConversation' },
      { op: 'wait', ms: 3000 },

      { op: 'control', method: 'POST', path: '/control/model/hold', body: { count: 1 } },
      { op: 'setText', automationId: 'Tormie.Chat.Composer', text: RECOVERY_TEXT },
      { op: 'click', automationId: 'Tormie.Chat.Send' },
      { op: 'wait', ms: 4000 },
      note('Tormie.Chat.RunState', 'runStateBeforeKill'),
      check('contains', '${runStateBeforeKill}', 'Run'),
      row({ case: 'W-S011', step: 'run-in-flight-before-kill', run_state: '${runStateBeforeKill}' }),
      { op: 'kill', pid: '${app.pid}' }
    ]
  };
}

/// Phase 8b — a fresh launch after that kill: the run finishes on the service and the reply is
/// readable in the conversation the person was writing in.
export function phase8b(v) {
  return {
    name: 'run-recovered-after-kill',
    steps: [
      { op: 'set', name: 'app.pid', value: String(v.pid) },
      { op: 'attach', pid: '${app.pid}', timeoutMs: 60000 },
      { op: 'window', state: 'maximize' },
      { op: 'waitFor', automationId: 'Tormie.Nav', timeoutMs: 45000 },

      { op: 'control', method: 'POST', path: '/control/model/release' },
      { op: 'wait', ms: 6000 },
      { op: 'click', automationId: 'Tormie.Nav.Chat' },
      { op: 'waitFor', automationId: 'Tormie.Chat.Composer', timeoutMs: 30000 },
      { op: 'wait', ms: 3000 },
      note('Tormie.Chat.RunState', 'runStateAfterRecovery'),
      { op: 'readAll', automationId: 'Tormie.Chat.MessageText', name: 'messages', separator: '|' },
      check('contains', '${messages}', RECOVERY_TEXT),
      check('contains', '${messages}', MESSAGE_ONLY_REPLY),
      check('contains', '${runStateAfterRecovery}', 'Run complete'),
      shot(v.evidence, 'phase8b-run-recovered'),
      row({
        case: 'W-S011',
        step: 'run-recovered-after-kill',
        run_state: '${runStateAfterRecovery}',
        messages: '${messages}'
      }),
      { op: 'quit', pid: '${app.pid}' }
    ]
  };
}