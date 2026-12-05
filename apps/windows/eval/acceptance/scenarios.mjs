// W-S016 — first launch through a complete shared workspace journey.
//
// Each phase is one application launch. A phase is a list of ordinary product entry points;
// the runner records what it observed and writes one ledger row per declared case.
//
// The expected values come from the fixture manifest and from fixture-content.mjs, so a
// scenario never hard-codes a hash or an identifier that the fixture derives from its seed.

export const OFFLINE_TEXT = '离线保存的原始记录 offline original captured while disconnected.';
export const SEARCH_NEEDLE = '中文笔记';

function shot(evidence, name) {
  return { op: 'screenshot', path: evidence + '/' + name + '.png' };
}

function note(automationId, name, extra = {}) {
  return { op: 'readText', automationId, name, ...extra };
}

function check(kind, left, right, extra = {}) {
  return { op: 'assert', kind, left, right, ...extra };
}

function row(fields) {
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
      check('notContains', '${currentText}', 'known fixture edit'),
      row({ case: 'W-S016', step: 'open-fixture-note', results: '${results}' }),

      { op: 'click', automationId: 'Tormie.Notes.History' },
      { op: 'wait', ms: 3000 },
      { op: 'readAll', automationId: 'Tormie.Notes.HistoryVersion', name: 'versions', separator: '|' },
      check('contains', '${versions}', '1'),
      row({ case: 'W-S016', step: 'history-listed', versions: '${versions}' }),
      { op: 'click', automationId: 'Tormie.Notes.HistoryOpen', last: true },
      { op: 'wait', ms: 3500 },
      note('Tormie.Notes.SnapshotText', 'snapshotText'),
      note('Tormie.Notes.SnapshotTitle', 'snapshotTitle'),
      check('equals', '${snapshotText}', v.v1Text),
      shot(v.evidence, 'phase3-old-version-open'),
      row({
        case: 'W-S016',
        step: 'old-version-open',
        snapshot_title: '${snapshotTitle}',
        snapshot_text: '${snapshotText}'
      }),

      { op: 'click', automationId: 'Tormie.Notes.ReferenceInChat' },
      { op: 'wait', ms: 3500 },
      { op: 'waitFor', automationId: 'Tormie.Chat.Composer', timeoutMs: 30000 },
      { op: 'readAll', automationId: 'Tormie.Chat.ReferenceChipText', name: 'chips', separator: '|' },
      check('contains', '${chips}', v.recordId + ' v1'),
      row({ case: 'W-S016', step: 'reference-staged', chips: '${chips}' }),

      { op: 'click', automationId: 'Tormie.Chat.NewConversation' },
      { op: 'wait', ms: 3500 },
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
      { op: 'quit', pid: '${app.pid}' }
    ]
  };
}