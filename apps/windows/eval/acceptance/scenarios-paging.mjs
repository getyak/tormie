// Continuous reading across pages of a large account.
//
// Each phase is one application launch, driven through the same ordinary entry points a person
// uses. The values a scenario asserts come from the surface the client shows, never from a
// hard-coded identifier. The page size is the client's own 25 notes per page, so a first page
// reads '25 notes loaded so far' while the account holds more than two pages.

import { check, note, row, shot, SEARCH_NEEDLE } from './scenarios.mjs';

/// Phase 19 — the notes list pages through a large account without losing its place: the loaded
// count grows by one page, the open note and its text stay where they were, the mounted pages
// survive a return from Chat, and clearing a search brings the loaded feed back.
export function phase19(v) {
  return {
    name: 'paging-keeps-reading-continuous',
    steps: [
      { op: 'set', name: 'app.pid', value: String(v.pid) },
      { op: 'attach', pid: '${app.pid}', timeoutMs: 60000 },
      { op: 'window', state: 'maximize' },
      { op: 'waitFor', automationId: 'Tormie.Nav', timeoutMs: 45000 },
      { op: 'click', automationId: 'Tormie.Nav.Notes' },
      { op: 'waitFor', automationId: 'Tormie.Notes.List', timeoutMs: 30000 },
      { op: 'wait', ms: 6000 },

      note('Tormie.Notes.Total', 'totalFirstPage'),
      check('equals', '${totalFirstPage}', '25 notes loaded so far'),
      note('Tormie.Notes.Item', 'firstRowBefore', { index: 0 }),
      { op: 'select', automationId: 'Tormie.Notes.Item', index: 0 },
      { op: 'wait', ms: 3500 },
      note('Tormie.Notes.Editor', 'editorBeforeMore'),
      check('notEmpty', '${editorBeforeMore}', ''),

      // The second page extends the first: the count grows and the first row is still the row
      // the reader was looking at, with the same note open in the editor.
      { op: 'click', automationId: 'Tormie.Notes.LoadMore' },
      { op: 'wait', ms: 8000 },
      note('Tormie.Notes.Total', 'totalSecondPage'),
      check('equals', '${totalSecondPage}', '50 notes loaded so far'),
      note('Tormie.Notes.Item', 'firstRowAfter', { index: 0 }),
      check('equals', '${firstRowAfter}', '${firstRowBefore}'),
      note('Tormie.Notes.Editor', 'editorAfterMore'),
      check('equals', '${editorAfterMore}', '${editorBeforeMore}'),
      shot(v.evidence, 'phase19-second-page'),
      row({
        case: 'W-P022',
        step: 'appended-page-keeps-the-open-note',
        first_page: '${totalFirstPage}',
        second_page: '${totalSecondPage}',
        first_row: '${firstRowAfter}'
      }),

      // Returning to the list keeps the mounted pages and the open note; it does not repeat a
      // completed fetch.
      { op: 'click', automationId: 'Tormie.Nav.Chat' },
      { op: 'wait', ms: 2000 },
      { op: 'click', automationId: 'Tormie.Nav.Notes' },
      { op: 'waitFor', automationId: 'Tormie.Notes.List', timeoutMs: 30000 },
      { op: 'wait', ms: 4000 },
      note('Tormie.Notes.Total', 'totalAfterReturn'),
      check('equals', '${totalAfterReturn}', '${totalSecondPage}'),
      note('Tormie.Notes.Editor', 'editorAfterReturn'),
      check('equals', '${editorAfterReturn}', '${editorBeforeMore}'),
      row({ case: 'W-P022', step: 'mounted-pages-survive-a-return', total: '${totalAfterReturn}' }),

      // A search narrows the scope, and clearing it restores the pages already loaded.
      { op: 'focus', automationId: 'Tormie.Notes.Search' },
      { op: 'setText', automationId: 'Tormie.Notes.Search', text: SEARCH_NEEDLE },
      { op: 'keys', keys: '{ENTER}' },
      { op: 'wait', ms: 5000 },
      note('Tormie.Notes.Total', 'totalFiltered'),
      check('notContains', '${totalFiltered}', '50 notes'),
      { op: 'focus', automationId: 'Tormie.Notes.Search' },
      { op: 'setText', automationId: 'Tormie.Notes.Search', text: '' },
      { op: 'keys', keys: '{ENTER}' },
      { op: 'wait', ms: 4000 },
      note('Tormie.Notes.Total', 'totalRestored'),
      check('equals', '${totalRestored}', '${totalSecondPage}'),
      note('Tormie.Notes.ListStatus', 'statusRestored'),
      check('contains', '${statusRestored}', 'already loaded'),
      row({
        case: 'W-P022',
        step: 'clearing-search-restores-the-loaded-feed',
        filtered: '${totalFiltered}',
        restored: '${totalRestored}'
      }),
      { op: 'quit', pid: '${app.pid}' }
    ]
  };
}

/// Phase 20 — a continuation that was already in flight when the scope changed stays retired: it
// never appends to the feed the reader is looking at now.
export function phase20(v) {
  return {
    name: 'late-page-stays-retired',
    steps: [
      { op: 'set', name: 'app.pid', value: String(v.pid) },
      { op: 'attach', pid: '${app.pid}', timeoutMs: 60000 },
      { op: 'window', state: 'maximize' },
      { op: 'waitFor', automationId: 'Tormie.Nav', timeoutMs: 45000 },
      { op: 'click', automationId: 'Tormie.Nav.Notes' },
      { op: 'waitFor', automationId: 'Tormie.Notes.List', timeoutMs: 30000 },
      { op: 'wait', ms: 6000 },

      // The next page request is held at the fixture gate before the service sees it.
      { op: 'control', method: 'POST', path: '/control/hold', body: { method: 'GET', path: '/api/v1/records', count: 1 } },
      { op: 'click', automationId: 'Tormie.Notes.LoadMore' },
      { op: 'wait', ms: 3000 },
      { op: 'control', method: 'GET', path: '/control/held', store: 'held' },
      check('contains', '${held}', '/api/v1/records'),
      check('contains', '${held}', '"released":false'),

      // The scope changes while that continuation is still in flight.
      { op: 'focus', automationId: 'Tormie.Notes.Search' },
      { op: 'setText', automationId: 'Tormie.Notes.Search', text: SEARCH_NEEDLE },
      { op: 'keys', keys: '{ENTER}' },
      { op: 'wait', ms: 6000 },
      note('Tormie.Notes.Total', 'totalFiltered'),
      { op: 'readAll', automationId: 'Tormie.Notes.Item', name: 'filteredItems', separator: '|' },

      // The held page is released late, so it arrives after the newer scope.
      { op: 'control', method: 'POST', path: '/control/release', body: {} },
      { op: 'wait', ms: 6000 },
      note('Tormie.Notes.Total', 'totalAfterLate'),
      check('equals', '${totalAfterLate}', '${totalFiltered}'),
      { op: 'readAll', automationId: 'Tormie.Notes.Item', name: 'itemsAfterLate', separator: '|' },
      check('equals', '${itemsAfterLate}', '${filteredItems}'),
      shot(v.evidence, 'phase20-late-page-retired'),
      row({
        case: 'W-P022',
        step: 'late-page-retired',
        filtered: '${totalFiltered}',
        after_late: '${totalAfterLate}'
      }),
      { op: 'quit', pid: '${app.pid}' }
    ]
  };
}
