// A competing edit from another client: both authors' work must survive, and only the author
// may decide what happens next.
//
// Each phase is one application launch, driven through the same ordinary entry points a person
// uses. The values a scenario asserts come from the fixture manifest or from the service
// contract, never from a hard-coded identifier.

import { check, note, row, shot } from './scenarios.mjs';

export const CONFLICT_BASE = '版本冲突 conflict base original.';
export const CONFLICT_MINE = '我的版本 my wording kept on this device.';
export const CONFLICT_PEER = '对方版本 peer wording saved by another client.';

function authHeaders(v) {
  return {
    Authorization: 'Bearer ' + v.tokenA,
    'X-Tormie-User-ID': v.userId
  };
}

/// Phase 18 — another client commits a new version while this client holds the older one. The
/// rejected save must keep the author's text on this device and leave the other version on the
/// service, and the author must be able to publish their text as the next version.
export function phase18(v) {
  const peerBody = '{"text":"' + CONFLICT_PEER + '","expected_version":${conflictVersion}}';
  return {
    name: 'competing-edit-preserves-both-authors',
    steps: [
      { op: 'set', name: 'app.pid', value: String(v.pid) },
      { op: 'attach', pid: '${app.pid}', timeoutMs: 60000 },
      { op: 'window', state: 'maximize' },
      { op: 'waitFor', automationId: 'Tormie.Nav', timeoutMs: 45000 },
      { op: 'click', automationId: 'Tormie.Nav.Notes' },
      { op: 'waitFor', automationId: 'Tormie.Notes.List', timeoutMs: 30000 },

      { op: 'click', automationId: 'Tormie.Notes.New' },
      { op: 'wait', ms: 1200 },
      { op: 'setText', automationId: 'Tormie.Notes.Editor', text: CONFLICT_BASE },
      { op: 'click', automationId: 'Tormie.Notes.Save' },
      { op: 'wait', ms: 8000 },

      { op: 'focus', automationId: 'Tormie.Notes.Search' },
      { op: 'setText', automationId: 'Tormie.Notes.Search', text: CONFLICT_BASE },
      { op: 'keys', keys: '{ENTER}' },
      { op: 'wait', ms: 4000 },
      { op: 'count', automationId: 'Tormie.Notes.Item', name: 'matches' },
      check('numericEquals', '${matches}', '1'),
      { op: 'select', automationId: 'Tormie.Notes.Item', index: 0 },
      { op: 'wait', ms: 2500 },
      note('Tormie.Notes.Editor', 'editorBeforePeer'),
      check('equals', '${editorBeforePeer}', CONFLICT_BASE),

      // Another client commits a newer version of the same original while this one is open.
      {
        op: 'http',
        method: 'GET',
        url: v.origin + '/api/v1/records?q=' + encodeURIComponent(CONFLICT_BASE),
        headers: authHeaders(v),
        store: 'conflictId',
        jsonPath: 'records.0.id'
      },
      {
        op: 'http',
        method: 'GET',
        url: v.origin + '/api/v1/records?q=' + encodeURIComponent(CONFLICT_BASE),
        headers: authHeaders(v),
        store: 'conflictVersion',
        jsonPath: 'records.0.version'
      },
      {
        op: 'http',
        method: 'PATCH',
        url: v.origin + '/api/v1/records/${conflictId}',
        headers: { ...authHeaders(v), 'Idempotency-Key': 'eval.conflict:' + v.runId },
        body: peerBody,
        store: 'peerEdit'
      },
      check('equals', '${http.status}', '200'),

      // A manual sync may refresh the feed; the open editor still owns its original base version.
      { op: 'setText', automationId: 'Tormie.Notes.Editor', text: CONFLICT_MINE },
      { op: 'click', automationId: 'Tormie.Status.Sync' },
      { op: 'wait', ms: 3000 },
      { op: 'focus', automationId: 'Tormie.Notes.Search' },
      { op: 'setText', automationId: 'Tormie.Notes.Search', text: CONFLICT_PEER },
      { op: 'keys', keys: '{ENTER}' },
      { op: 'wait', ms: 3500 },
      { op: 'readAll', automationId: 'Tormie.Notes.Item', name: 'refreshedNotes', separator: '|' },
      check('contains', '${refreshedNotes}', CONFLICT_PEER),
      note('Tormie.Notes.Editor', 'editorAfterSync'),
      check('equals', '${editorAfterSync}', CONFLICT_MINE),
      { op: 'click', automationId: 'Tormie.Notes.Save' },
      { op: 'wait', ms: 6000 },
      note('Tormie.Notes.SaveState', 'saveStateAfterConflict'),
      check('equals', '${saveStateAfterConflict}', 'Failed'),
      { op: 'exists', automationId: 'Tormie.Notes.ConflictKeepMine', name: 'resolutionOffered', timeoutMs: 2500 },
      check('true', '${resolutionOffered}', ''),
      note('Tormie.Notes.Editor', 'editorAfterConflict'),
      check('equals', '${editorAfterConflict}', CONFLICT_MINE),
      {
        op: 'http',
        method: 'GET',
        url: v.origin + '/api/v1/records/${conflictId}',
        headers: authHeaders(v),
        store: 'serviceTextDuringConflict',
        jsonPath: 'record.text'
      },
      check('equals', '${serviceTextDuringConflict}', CONFLICT_PEER),
      shot(v.evidence, 'phase18-conflict'),
      row({
        case: 'W-P008',
        step: 'conflict-preserves-both-authors',
        save_state: '${saveStateAfterConflict}',
        local_text: '${editorAfterConflict}',
        service_text: '${serviceTextDuringConflict}'
      }),

      // Only the author decides: their text becomes the next version, on top of the other one.
      { op: 'click', automationId: 'Tormie.Notes.ConflictKeepMine' },
      { op: 'wait', ms: 9000 },
      note('Tormie.Notes.SaveState', 'saveStateAfterResolution'),
      check('equals', '${saveStateAfterResolution}', 'Acknowledged'),
      {
        op: 'http',
        method: 'GET',
        url: v.origin + '/api/v1/records/${conflictId}',
        headers: authHeaders(v),
        store: 'serviceTextAfterResolution',
        jsonPath: 'record.text'
      },
      check('equals', '${serviceTextAfterResolution}', CONFLICT_MINE),
      {
        op: 'http',
        method: 'GET',
        url: v.origin + '/api/v1/records/${conflictId}',
        headers: authHeaders(v),
        store: 'serviceVersionAfterResolution',
        jsonPath: 'record.version'
      },
      check('greaterOrEqual', '${serviceVersionAfterResolution}', '3'),
      shot(v.evidence, 'phase18-resolved'),
      row({
        case: 'W-P008',
        step: 'resolved-by-the-author',
        save_state: '${saveStateAfterResolution}',
        service_text: '${serviceTextAfterResolution}',
        service_version: '${serviceVersionAfterResolution}'
      }),
      { op: 'quit', pid: '${app.pid}' }
    ]
  };
}
