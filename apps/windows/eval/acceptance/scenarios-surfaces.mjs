// Product surfaces and system cases beyond the first-launch journey.
//
// Each phase is one application launch, driven through the same ordinary entry points a person
// uses. The values a scenario asserts come from the fixture manifest or from the service
// contract, never from a hard-coded identifier.

import { MESSAGE_ONLY_REPLY } from '../fixture-content.mjs';
import { check, note, row, shot } from './scenarios.mjs';

export const SPACE_TITLE = 'Windows evaluation board';
export const SPACE_ITEM_TITLE = '手动条目 manual space item';
export const SPACE_ITEM_TEXT = '空间手动录入 manual entry saved as an original record.';
export const QUICK_TEXT = '快速捕获 quick capture saved from the floating window.';
export const DELETE_TEXT = '删除与撤销 delete and undo this note.';
export const REVOKE_TEXT = '撤销会话 revoked while the model was still answering.';
export const REPEAT_A = '反复中断 repeated interruption note A.';
export const REPEAT_B = '反复中断 repeated interruption note B.';

function authHeaders(v) {
  return {
    Authorization: 'Bearer ' + v.tokenA,
    'X-Tormie-User-ID': v.userId
  };
}

/// Phase 9 — Settings describes the real account, the real devices and the real outbox.
export function phase9(v) {
  return {
    name: 'settings-and-devices',
    steps: [
      { op: 'set', name: 'app.pid', value: String(v.pid) },
      { op: 'attach', pid: '${app.pid}', timeoutMs: 60000 },
      { op: 'window', state: 'maximize' },
      { op: 'waitFor', automationId: 'Tormie.Nav', timeoutMs: 45000 },
      { op: 'click', automationId: 'Tormie.Nav.Settings' },
      { op: 'waitFor', automationId: 'Tormie.Settings.Email', timeoutMs: 30000 },

      note('Tormie.Settings.Email', 'settingsEmail'),
      note('Tormie.Settings.UserId', 'settingsUserId'),
      note('Tormie.Settings.Origin', 'settingsOrigin'),
      note('Tormie.Settings.Capabilities', 'capabilities'),
      note('Tormie.Settings.OutboxSummary', 'outboxSummary'),
      check('equals', '${settingsEmail}', v.email),
      check('equals', '${settingsUserId}', v.userId),
      check('equals', '${settingsOrigin}', v.origin),
      check('notEmpty', '${capabilities}', ''),
      shot(v.evidence, 'phase9-settings'),
      row({
        case: 'W-P049',
        step: 'settings-scope',
        email: '${settingsEmail}',
        user_id: '${settingsUserId}',
        origin: '${settingsOrigin}',
        capabilities: '${capabilities}',
        outbox: '${outboxSummary}'
      }),

      { op: 'count', automationId: 'Tormie.Settings.DeviceRevoke', name: 'deviceCount' },
      check('greaterOrEqual', '${deviceCount}', '1'),
      row({ case: 'W-P004', step: 'devices-listed', devices: '${deviceCount}' }),

      // A manual sync from Settings must describe the queue it actually drained.
      { op: 'click', automationId: 'Tormie.Settings.SyncNow' },
      { op: 'wait', ms: 6000 },
      note('Tormie.Settings.Status', 'settingsStatus'),
      note('Tormie.Settings.OutboxSummary', 'outboxAfterSync'),
      row({ case: 'W-P054', step: 'manual-sync', status: '${settingsStatus}', outbox: '${outboxAfterSync}' }),
      { op: 'quit', pid: '${app.pid}' }
    ]
  };
}

/// Phase 10 — a manual Space entry is stored as an original record and keeps its status history.
export function phase10(v) {
  return {
    name: 'spaces-manual-entry',
    steps: [
      { op: 'set', name: 'app.pid', value: String(v.pid) },
      { op: 'attach', pid: '${app.pid}', timeoutMs: 60000 },
      { op: 'window', state: 'maximize' },
      { op: 'waitFor', automationId: 'Tormie.Nav', timeoutMs: 45000 },

      // A workspace has no Space until one exists, so the board is created through the same
      // service endpoint the product uses, before the page is opened.
      {
        op: 'http',
        method: 'POST',
        url: v.origin + '/api/v1/panels',
        headers: { ...authHeaders(v), 'Idempotency-Key': 'eval-panel-' + v.runId, 'Content-Type': 'application/json' },
        body: { title: SPACE_TITLE, kind: 'board' },
        store: 'panelCreated'
      },
      check('numericEquals', '${http.status}', '201'),

      { op: 'click', automationId: 'Tormie.Nav.Spaces' },
      { op: 'waitFor', automationId: 'Tormie.Spaces.Panels', timeoutMs: 30000 },
      { op: 'wait', ms: 2500 },
      note('Tormie.Spaces.PanelTitle', 'panelTitle'),
      check('equals', '${panelTitle}', SPACE_TITLE),

      { op: 'setText', automationId: 'Tormie.Spaces.NewTitle', text: SPACE_ITEM_TITLE },
      { op: 'setText', automationId: 'Tormie.Spaces.NewText', text: SPACE_ITEM_TEXT },
      { op: 'click', automationId: 'Tormie.Spaces.AddItem' },
      { op: 'wait', ms: 5000 },
      note('Tormie.Spaces.PageStatus', 'pageStatus'),
      check('contains', '${pageStatus}', 'was added to'),
      { op: 'count', automationId: 'Tormie.Spaces.Status', name: 'itemCount' },
      check('numericEquals', '${itemCount}', '1'),
      row({
        case: 'W-P047',
        step: 'manual-entry',
        panel: '${panelTitle}',
        status: '${pageStatus}',
        items: '${itemCount}'
      }),

      // The status list offers only states the service stores, and saving one records a new
      // revision, so the history keeps both states.
      { op: 'expand', automationId: 'Tormie.Spaces.Status' },
      { op: 'wait', ms: 800 },
      { op: 'select', automationId: 'Tormie.Spaces.StatusOption', index: 3 },
      { op: 'wait', ms: 800 },
      { op: 'click', automationId: 'Tormie.Spaces.SaveStatus' },
      { op: 'wait', ms: 5000 },
      note('Tormie.Spaces.PageStatus', 'statusAfterChange'),
      check('contains', '${statusAfterChange}', 'done'),
      shot(v.evidence, 'phase10-space-item'),
      row({ case: 'W-P047', step: 'status-history', status: '${statusAfterChange}' }),
      { op: 'quit', pid: '${app.pid}' }
    ]
  };
}

/// Phase 11 — the floating capture window keeps its own identity and saves a real note.
export function phase11(v) {
  return {
    name: 'quick-capture-window',
    steps: [
      { op: 'set', name: 'app.pid', value: String(v.pid) },
      { op: 'attach', pid: '${app.pid}', timeoutMs: 60000 },
      { op: 'window', state: 'maximize' },
      { op: 'waitFor', automationId: 'Tormie.Nav', timeoutMs: 45000 },
      { op: 'click', automationId: 'Tormie.Nav.Notes' },
      { op: 'waitFor', automationId: 'Tormie.Notes.List', timeoutMs: 30000 },

      { op: 'click', automationId: 'Tormie.Notes.QuickCapture' },
      { op: 'attach', pid: '${app.pid}', automationId: 'Tormie.QuickCapture.Title', timeoutMs: 30000 },
      { op: 'windows', pid: '${app.pid}', store: 'windowsWithCapture' },
      check('contains', '${windowsWithCapture}', 'Quick capture'),
      note('Tormie.QuickCapture.VoiceReason', 'voiceReason'),
      check('notEmpty', '${voiceReason}', ''),
      shot(v.evidence, 'phase11-quick-capture'),

      { op: 'setText', automationId: 'Tormie.QuickCapture.Editor', text: QUICK_TEXT },
      { op: 'click', automationId: 'Tormie.QuickCapture.Save' },
      { op: 'wait', ms: 5000 },

      // Saving closes the capture window and leaves the workspace as the only window.
      { op: 'attach', pid: '${app.pid}', automationId: 'Tormie.Nav', timeoutMs: 30000 },
      { op: 'windows', pid: '${app.pid}', store: 'windowsAfterSave' },
      check('notContains', '${windowsAfterSave}', 'Quick capture'),

      { op: 'focus', automationId: 'Tormie.Notes.Search' },
      { op: 'setText', automationId: 'Tormie.Notes.Search', text: QUICK_TEXT },
      { op: 'keys', keys: '{ENTER}' },
      { op: 'wait', ms: 4000 },
      { op: 'count', automationId: 'Tormie.Notes.Item', name: 'matches' },
      check('numericEquals', '${matches}', '1'),
      row({
        case: 'W-P006',
        step: 'quick-capture-saved',
        windows_with_capture: '${windowsWithCapture}',
        windows_after_save: '${windowsAfterSave}',
        matches: '${matches}'
      }),
      row({ case: 'W-N008', step: 'capture-window-immediate', voice_reason: '${voiceReason}' }),
      { op: 'quit', pid: '${app.pid}' }
    ]
  };
}

/// Phase 12 — a deleted note can be restored from the undo offer, and a second deletion sticks.
export function phase12(v) {
  return {
    name: 'delete-and-undo',
    steps: [
      { op: 'set', name: 'app.pid', value: String(v.pid) },
      { op: 'attach', pid: '${app.pid}', timeoutMs: 60000 },
      { op: 'window', state: 'maximize' },
      { op: 'waitFor', automationId: 'Tormie.Nav', timeoutMs: 45000 },
      { op: 'click', automationId: 'Tormie.Nav.Notes' },
      { op: 'waitFor', automationId: 'Tormie.Notes.List', timeoutMs: 30000 },

      { op: 'click', automationId: 'Tormie.Notes.New' },
      { op: 'wait', ms: 1200 },
      { op: 'setText', automationId: 'Tormie.Notes.Editor', text: DELETE_TEXT },
      { op: 'click', automationId: 'Tormie.Notes.Save' },
      { op: 'wait', ms: 6000 },

      { op: 'focus', automationId: 'Tormie.Notes.Search' },
      { op: 'setText', automationId: 'Tormie.Notes.Search', text: DELETE_TEXT },
      { op: 'keys', keys: '{ENTER}' },
      { op: 'wait', ms: 4000 },
      { op: 'count', automationId: 'Tormie.Notes.Item', name: 'matchesBefore' },
      check('numericEquals', '${matchesBefore}', '1'),

      { op: 'select', automationId: 'Tormie.Notes.Item', index: 0 },
      { op: 'wait', ms: 2500 },
      { op: 'click', automationId: 'Tormie.Notes.Actions' },
      { op: 'click', automationId: 'Tormie.Notes.Delete' },
      { op: 'wait', ms: 1200 },
      // The undo offer is deliberately short-lived, so it is observed and used immediately.
      { op: 'exists', automationId: 'Tormie.Notes.UndoButton', name: 'undoOffered', timeoutMs: 2500 },
      check('true', '${undoOffered}', ''),
      { op: 'click', automationId: 'Tormie.Notes.UndoButton' },
      { op: 'wait', ms: 3500 },

      { op: 'focus', automationId: 'Tormie.Notes.Search' },
      { op: 'setText', automationId: 'Tormie.Notes.Search', text: DELETE_TEXT },
      { op: 'keys', keys: '{ENTER}' },
      { op: 'wait', ms: 4000 },
      { op: 'count', automationId: 'Tormie.Notes.Item', name: 'matchesAfterUndo' },
      check('numericEquals', '${matchesAfterUndo}', '1'),
      shot(v.evidence, 'phase12-restored'),
      row({ case: 'W-P018', step: 'undo-restored', matches: '${matchesAfterUndo}' }),

      { op: 'select', automationId: 'Tormie.Notes.Item', index: 0 },
      { op: 'wait', ms: 2500 },
      { op: 'click', automationId: 'Tormie.Notes.Actions' },
      { op: 'click', automationId: 'Tormie.Notes.Delete' },
      { op: 'wait', ms: 5000 },
      { op: 'focus', automationId: 'Tormie.Notes.Search' },
      { op: 'setText', automationId: 'Tormie.Notes.Search', text: DELETE_TEXT },
      { op: 'keys', keys: '{ENTER}' },
      { op: 'wait', ms: 4000 },
      { op: 'count', automationId: 'Tormie.Notes.Item', name: 'matchesAfterDelete' },
      check('numericEquals', '${matchesAfterDelete}', '0'),
      row({ case: 'W-P018', step: 'deleted-for-good', matches: '${matchesAfterDelete}' }),
      { op: 'quit', pid: '${app.pid}' }
    ]
  };
}

/// Phase 13 — another device revokes this session while a run is still answering. The late
/// result must not reach the revoked client, and the workspace must retire to sign-in.
/// The orchestrator starts this phase on its own clean profile, so its sign-in is the newest
/// session of the account and can be revoked without disturbing any other profile.
export function phase13(v) {
  return {
    name: 'revoked-device-retires-workspace',
    steps: [
      { op: 'set', name: 'app.pid', value: String(v.pid) },
      { op: 'attach', pid: '${app.pid}', timeoutMs: 60000 },
      { op: 'window', state: 'maximize' },
      // A clean profile builds its private state on first launch, so the surface is given room.
      { op: 'waitFor', automationId: 'Tormie.SignIn.Origin', timeoutMs: 90000 },
      { op: 'setText', automationId: 'Tormie.SignIn.Origin', text: v.origin },
      { op: 'setText', automationId: 'Tormie.SignIn.Email', text: v.email },
      { op: 'setText', automationId: 'Tormie.SignIn.Password', text: v.password },
      { op: 'click', automationId: 'Tormie.SignIn.Submit' },
      { op: 'wait', ms: 4000 },
      { op: 'attach', pid: '${app.pid}', timeoutMs: 30000 },
      { op: 'window', state: 'maximize' },
      { op: 'waitFor', automationId: 'Tormie.Nav', timeoutMs: 45000 },
      { op: 'click', automationId: 'Tormie.Nav.Chat' },
      { op: 'waitFor', automationId: 'Tormie.Chat.Composer', timeoutMs: 30000 },
      { op: 'click', automationId: 'Tormie.Chat.NewConversation' },
      { op: 'wait', ms: 3000 },

      { op: 'control', method: 'POST', path: '/control/model/hold', body: { count: 1 } },
      { op: 'setText', automationId: 'Tormie.Chat.Composer', text: REVOKE_TEXT },
      { op: 'click', automationId: 'Tormie.Chat.Send' },
      { op: 'wait', ms: 3500 },
      note('Tormie.Chat.RunState', 'runInFlight'),
      check('contains', '${runInFlight}', 'Run'),
      row({ case: 'W-S010', step: 'run-in-flight', run_state: '${runInFlight}' }),

      // Another session of the same account revokes exactly this device. Revoking every other
      // session would also retire the profile the following phases continue from, so the newest
      // sign-in — this client's — is ended on its own.
      {
        op: 'http',
        method: 'GET',
        url: v.origin + '/api/v1/auth/devices',
        headers: authHeaders(v),
        store: 'deviceId',
        jsonPath: 'recent_sign_ins.0.id'
      },
      {
        op: 'http',
        method: 'GET',
        url: v.origin + '/api/v1/auth/devices',
        headers: authHeaders(v),
        store: 'deviceIsCaller',
        jsonPath: 'recent_sign_ins.0.current'
      },
      check('false', '${deviceIsCaller}', ''),
      {
        op: 'http',
        method: 'DELETE',
        url: v.origin + '/api/v1/auth/devices/${deviceId}',
        headers: authHeaders(v),
        store: 'revocation'
      },
      check('contains', '${revocation}', '"ok":true'),

      { op: 'control', method: 'POST', path: '/control/model/release' },
      { op: 'wait', ms: 4000 },
      { op: 'readAll', automationId: 'Tormie.Chat.MessageText', name: 'messages', separator: '|' },
      note('Tormie.Chat.RunState', 'runAfterRelease'),
      check('contains', '${messages}', REVOKE_TEXT),
      check('notContains', '${messages}', MESSAGE_ONLY_REPLY),
      check('notContains', '${messages}', v.replyText),
      shot(v.evidence, 'phase13-late-result-withheld'),
      row({
        case: 'W-S010',
        step: 'late-result-not-delivered',
        run_state: '${runAfterRelease}',
        messages: '${messages}'
      }),

      // The next sync meets the revoked session, so the workspace retires to sign-in.
      { op: 'waitFor', automationId: 'Tormie.SignIn.Origin', timeoutMs: 45000 },
      { op: 'attach', pid: '${app.pid}', automationId: 'Tormie.SignIn.Origin', timeoutMs: 15000 },
      { op: 'exists', automationId: 'Tormie.Nav', name: 'workspaceStillShown', timeoutMs: 2500 },
      check('false', '${workspaceStillShown}', ''),
      shot(v.evidence, 'phase13-workspace-retired'),
      row({ case: 'W-S010', step: 'workspace-retired', workspace_still_shown: '${workspaceStillShown}' }),
      { op: 'quit', pid: '${app.pid}' }
    ]
  };
}

/// Phase 14a — two interruptions in one session: an offline original that syncs, then a second
/// offline original that is killed before it can be delivered.
export function phase14a(v) {
  return {
    name: 'repeated-interruptions',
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
      { op: 'setText', automationId: 'Tormie.Notes.Editor', text: REPEAT_A },
      { op: 'click', automationId: 'Tormie.Notes.Save' },
      { op: 'wait', ms: 5000 },
      note('Tormie.Status.PendingCount', 'pendingOffline'),
      check('contains', '${pendingOffline}', 'pending operation'),

      { op: 'control', method: 'POST', path: '/control/restore' },
      { op: 'wait', ms: 2500 },
      { op: 'click', automationId: 'Tormie.Status.Sync' },
      { op: 'wait', ms: 9000 },
      note('Tormie.Status.PendingCount', 'pendingAfterFirst'),
      check('equals', '${pendingAfterFirst}', 'No pending operations'),
      row({ case: 'W-S019', step: 'first-interruption-converged', pending: '${pendingAfterFirst}' }),

      { op: 'control', method: 'POST', path: '/control/cut' },
      { op: 'wait', ms: 2500 },
      { op: 'click', automationId: 'Tormie.Notes.New' },
      { op: 'wait', ms: 1200 },
      { op: 'setText', automationId: 'Tormie.Notes.Editor', text: REPEAT_B },
      { op: 'click', automationId: 'Tormie.Notes.Save' },
      { op: 'wait', ms: 5000 },
      note('Tormie.Status.PendingCount', 'pendingBeforeKill'),
      check('contains', '${pendingBeforeKill}', 'pending operation'),
      row({ case: 'W-S019', step: 'second-interruption-pending', pending: '${pendingBeforeKill}' }),
      { op: 'kill', pid: '${app.pid}' }
    ]
  };
}

/// Phase 14b — after that kill both originals exist exactly once and the queue drains.
export function phase14b(v) {
  return {
    name: 'converged-after-interruptions',
    steps: [
      { op: 'set', name: 'app.pid', value: String(v.pid) },
      { op: 'attach', pid: '${app.pid}', timeoutMs: 60000 },
      { op: 'window', state: 'maximize' },
      { op: 'waitFor', automationId: 'Tormie.Nav', timeoutMs: 45000 },
      { op: 'exists', automationId: 'Tormie.SignIn.Email', name: 'signInShown', timeoutMs: 2500 },
      check('false', '${signInShown}', ''),
      note('Tormie.Status.PendingCount', 'pendingAfterKill'),
      check('contains', '${pendingAfterKill}', 'pending operation'),

      { op: 'click', automationId: 'Tormie.Nav.Notes' },
      { op: 'waitFor', automationId: 'Tormie.Notes.List', timeoutMs: 30000 },
      { op: 'control', method: 'POST', path: '/control/restore' },
      { op: 'wait', ms: 2500 },
      { op: 'click', automationId: 'Tormie.Status.Sync' },
      { op: 'wait', ms: 10000 },
      note('Tormie.Status.PendingCount', 'pendingAfterRecovery'),
      check('equals', '${pendingAfterRecovery}', 'No pending operations'),

      { op: 'focus', automationId: 'Tormie.Notes.Search' },
      { op: 'setText', automationId: 'Tormie.Notes.Search', text: REPEAT_A },
      { op: 'keys', keys: '{ENTER}' },
      { op: 'wait', ms: 4000 },
      { op: 'count', automationId: 'Tormie.Notes.Item', name: 'matchesA' },
      check('numericEquals', '${matchesA}', '1'),

      { op: 'focus', automationId: 'Tormie.Notes.Search' },
      { op: 'setText', automationId: 'Tormie.Notes.Search', text: REPEAT_B },
      { op: 'keys', keys: '{ENTER}' },
      { op: 'wait', ms: 4000 },
      { op: 'count', automationId: 'Tormie.Notes.Item', name: 'matchesB' },
      check('numericEquals', '${matchesB}', '1'),
      shot(v.evidence, 'phase14-converged'),
      row({
        case: 'W-S019',
        step: 'converged-after-interruptions',
        pending: '${pendingAfterRecovery}',
        matches_a: '${matchesA}',
        matches_b: '${matchesB}'
      }),
      { op: 'quit', pid: '${app.pid}' }
    ]
  };
}
