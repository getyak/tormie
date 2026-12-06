// Convergence, window-close recovery and in-place upgrade phases.
//
// Each phase is one application launch driven through ordinary entry points.

import { MESSAGE_ONLY_REPLY } from '../fixture-content.mjs';
import { check, note, row, shot } from './scenarios.mjs';

export const CONVERGE_TEXTS = Array.from({ length: 10 }, (_, index) => '十次捕获 cross-client capture ' + (index + 1) + '.');
export const UPGRADE_TEXT = '升级前保存的原始记录 saved before the in-place upgrade.';
export const CLOSE_TEXT = '窗口关闭 run interrupted by closing the window.';

/// Phase 15 — ten captures made while the service is unreachable converge on their own once it
/// returns, without the person pressing anything.
export function phase15(v) {
  const steps = [
    { op: 'set', name: 'app.pid', value: String(v.pid) },
    { op: 'attach', pid: '${app.pid}', timeoutMs: 60000 },
    { op: 'window', state: 'maximize' },
    { op: 'waitFor', automationId: 'Tormie.Nav', timeoutMs: 45000 },
    { op: 'click', automationId: 'Tormie.Nav.Notes' },
    { op: 'waitFor', automationId: 'Tormie.Notes.List', timeoutMs: 30000 },
    { op: 'control', method: 'POST', path: '/control/cut' },
    { op: 'wait', ms: 2500 }
  ];

  for (const text of CONVERGE_TEXTS) {
    steps.push(
      { op: 'click', automationId: 'Tormie.Notes.New' },
      { op: 'wait', ms: 700 },
      { op: 'setText', automationId: 'Tormie.Notes.Editor', text },
      { op: 'click', automationId: 'Tormie.Notes.Save' },
      { op: 'wait', ms: 1200 }
    );
  }

  steps.push(
    note('Tormie.Status.PendingCount', 'pendingOffline'),
    check('contains', '${pendingOffline}', 'pending operation'),
    { op: 'control', method: 'POST', path: '/control/restore' },
    { op: 'wait', ms: 2500 },
    // No manual sync is pressed: the background loop has to converge by itself.
    { op: 'wait', ms: 60000 },
    note('Tormie.Status.PendingCount', 'pendingAfterBackground'),
    check('equals', '${pendingAfterBackground}', 'No pending operations'),

    { op: 'focus', automationId: 'Tormie.Notes.Search' },
    { op: 'setText', automationId: 'Tormie.Notes.Search', text: CONVERGE_TEXTS[0] },
    { op: 'keys', keys: '{ENTER}' },
    { op: 'wait', ms: 4000 },
    { op: 'count', automationId: 'Tormie.Notes.Item', name: 'firstMatch' },
    check('numericEquals', '${firstMatch}', '1'),

    { op: 'focus', automationId: 'Tormie.Notes.Search' },
    { op: 'setText', automationId: 'Tormie.Notes.Search', text: CONVERGE_TEXTS[9] },
    { op: 'keys', keys: '{ENTER}' },
    { op: 'wait', ms: 4000 },
    { op: 'count', automationId: 'Tormie.Notes.Item', name: 'lastMatch' },
    check('numericEquals', '${lastMatch}', '1'),

    shot(v.evidence, 'phase15-converged'),
    row({
      case: 'W-P016',
      step: 'ten-captures-converged',
      pending: '${pendingAfterBackground}',
      first_match: '${firstMatch}',
      last_match: '${lastMatch}'
    }),
    { op: 'quit', pid: '${app.pid}' }
  );

  return { name: 'ten-captures-converge', steps };
}

/// Phase 16a — the window is closed the way a person closes it while a run is still answering.
export function phase16a(v) {
  return {
    name: 'run-interrupted-by-window-close',
    steps: [
      { op: 'set', name: 'app.pid', value: String(v.pid) },
      { op: 'attach', pid: '${app.pid}', timeoutMs: 60000 },
      { op: 'window', state: 'maximize' },
      { op: 'waitFor', automationId: 'Tormie.Nav', timeoutMs: 45000 },
      { op: 'click', automationId: 'Tormie.Nav.Chat' },
      { op: 'waitFor', automationId: 'Tormie.Chat.Composer', timeoutMs: 30000 },
      { op: 'click', automationId: 'Tormie.Chat.NewConversation' },
      { op: 'wait', ms: 3000 },

      { op: 'control', method: 'POST', path: '/control/model/hold', body: { count: 1 } },
      { op: 'setText', automationId: 'Tormie.Chat.Composer', text: CLOSE_TEXT },
      { op: 'click', automationId: 'Tormie.Chat.Send' },
      { op: 'wait', ms: 4000 },
      note('Tormie.Chat.RunState', 'runStateBeforeClose'),
      check('contains', '${runStateBeforeClose}', 'Run'),
      row({ case: 'W-S011', step: 'run-in-flight-before-close', run_state: '${runStateBeforeClose}' }),
      { op: 'quit', pid: '${app.pid}' }
    ]
  };
}

/// Phase 16b — a fresh launch after that close: the run finishes and the reply is readable.
export function phase16b(v) {
  return {
    name: 'run-recovered-after-window-close',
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
      note('Tormie.Chat.RunState', 'runStateAfterClose'),
      { op: 'readAll', automationId: 'Tormie.Chat.MessageText', name: 'messages', separator: '|' },
      check('contains', '${messages}', CLOSE_TEXT),
      check('contains', '${messages}', MESSAGE_ONLY_REPLY),
      check('contains', '${runStateAfterClose}', 'Run complete'),
      shot(v.evidence, 'phase16-run-recovered'),
      row({
        case: 'W-S011',
        step: 'run-recovered-after-close',
        run_state: '${runStateAfterClose}',
        messages: '${messages}'
      }),
      { op: 'quit', pid: '${app.pid}' }
    ]
  };
}

/// Phase 17a — an offline original is pending when the installation is upgraded in place.
export function phase17a(v) {
  return {
    name: 'pending-work-before-upgrade',
    // The orchestrator installs the next version in place after this phase quits.
    upgradeAfter: true,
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
      { op: 'setText', automationId: 'Tormie.Notes.Editor', text: UPGRADE_TEXT },
      { op: 'click', automationId: 'Tormie.Notes.Save' },
      { op: 'wait', ms: 5000 },
      note('Tormie.Status.PendingCount', 'pendingBeforeUpgrade'),
      note('Tormie.Status.Account', 'accountBeforeUpgrade'),
      check('contains', '${pendingBeforeUpgrade}', 'pending operation'),
      row({
        case: 'W-N036',
        step: 'pending-before-upgrade',
        account: '${accountBeforeUpgrade}',
        pending: '${pendingBeforeUpgrade}'
      }),
      { op: 'quit', pid: '${app.pid}' }
    ]
  };
}

/// Phase 17b — the upgraded installation keeps the account and delivers the pending original once.
export function phase17b(v) {
  return {
    name: 'account-and-pending-work-after-upgrade',
    steps: [
      { op: 'set', name: 'app.pid', value: String(v.pid) },
      { op: 'attach', pid: '${app.pid}', timeoutMs: 60000 },
      { op: 'window', state: 'maximize' },
      { op: 'waitFor', automationId: 'Tormie.Nav', timeoutMs: 45000 },
      { op: 'exists', automationId: 'Tormie.SignIn.Email', name: 'signInShown', timeoutMs: 2500 },
      check('false', '${signInShown}', ''),
      note('Tormie.Status.Account', 'accountAfterUpgrade'),
      note('Tormie.Status.PendingCount', 'pendingAfterUpgrade'),
      check('equals', '${accountAfterUpgrade}', v.email),
      check('contains', '${pendingAfterUpgrade}', 'pending operation'),

      { op: 'click', automationId: 'Tormie.Nav.Notes' },
      { op: 'waitFor', automationId: 'Tormie.Notes.List', timeoutMs: 30000 },
      { op: 'control', method: 'POST', path: '/control/restore' },
      { op: 'wait', ms: 2500 },
      { op: 'click', automationId: 'Tormie.Status.Sync' },
      { op: 'wait', ms: 10000 },
      note('Tormie.Status.PendingCount', 'pendingAfterRecovery'),
      check('equals', '${pendingAfterRecovery}', 'No pending operations'),

      { op: 'focus', automationId: 'Tormie.Notes.Search' },
      { op: 'setText', automationId: 'Tormie.Notes.Search', text: UPGRADE_TEXT },
      { op: 'keys', keys: '{ENTER}' },
      { op: 'wait', ms: 4000 },
      { op: 'count', automationId: 'Tormie.Notes.Item', name: 'matches' },
      check('numericEquals', '${matches}', '1'),
      shot(v.evidence, 'phase17-upgraded'),
      row({
        case: 'W-N036',
        step: 'account-and-pending-work-preserved',
        account: '${accountAfterUpgrade}',
        pending: '${pendingAfterRecovery}',
        matches: '${matches}'
      }),
      row({
        case: 'W-S024',
        step: 'recoverable-after-upgrade',
        pending: '${pendingAfterRecovery}',
        matches: '${matches}'
      }),
      { op: 'quit', pid: '${app.pid}' }
    ]
  };
}
