'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { join } = require('node:path');
const { randomUUID } = require('node:crypto');
const { workspace } = require('./helpers/workspace.cjs');

async function libraryWorkspace(t, viewport, setup, options = {}) {
  const fixture = await workspace(t, { count: 1, viewport, ...(options.hasTouch ? { hasTouch: true } : {}), ...(options.locale ? { locale: options.locale } : {}) });
  const { context, page } = fixture;
  await context.route('**/api/v1/config', route => route.fulfill({ json: {
    auth: { providers: { email: true }, identity_policy: 'email-scoped-v1' },
    capabilities: { desktop_application: true, shared_workspace: true, shared_library: true, record_tags: true, ai: false, ...(options.capabilities || {}) }
  } }));
  await context.route('**/api/v1/conversation-agents', route => route.fulfill({ json: { agents: [] } }));
  await context.route('**/api/v1/record-work?*', route => route.fulfill({ json: { work: [] } }));
  await setup(fixture);
  await page.reload();
  await page.locator('[data-desktop-application]').waitFor();
  return fixture;
}

function screenshot(page, name) {
  return process.env.TORMIE_UI_EVIDENCE_DIR ? page.screenshot({ path: join(process.env.TORMIE_UI_EVIDENCE_DIR, (process.env.TORMIE_TEST_BROWSER || 'chromium') + '-' + name + '.png'), animations: 'disabled' }) : Promise.resolve();
}


async function librarySmallControls(page) {
  return page.evaluate(() => {
    const root = document.querySelector('.desktop-library');
    const visible = node => {
      if (!node || !node.isConnected) return false;
      let current = node;
      while (current && current !== document.body) {
        const style = getComputedStyle(current);
        if (style.display === 'none' || style.visibility === 'hidden' || parseFloat(style.opacity) === 0) return false;
        if (current.tagName === 'DETAILS' && !current.open) {
          const summary = current.querySelector(':scope > summary');
          if (!(summary && summary.contains(node))) return false;
        }
        current = current.parentElement;
      }
      const box = node.getBoundingClientRect();
      return box.width > 0 && box.height > 0;
    };
    const small = [];
    for (const node of root.querySelectorAll('button, summary, input, select, textarea, label')) {
      if (node.tagName === 'LABEL') {
        const input = node.querySelector('input');
        if (!input || !['checkbox', 'radio', 'file'].includes(input.type)) continue;
      } else if (node.tagName === 'INPUT') {
        if (['checkbox', 'radio', 'file'].includes(node.type)) continue;
      }
      if (!visible(node)) continue;
      const box = node.getBoundingClientRect();
      if (box.width < 43.99 || box.height < 43.99) small.push({
        tag: node.tagName,
        name: node.getAttribute('aria-label') || (node.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 30) || node.type,
        width: Math.round(box.width), height: Math.round(box.height)
      });
    }
    return small;
  });
}

async function libraryBox(page, selector) {
  return page.evaluate(sel => {
    const node = document.querySelector(sel);
    if (!node) return null;
    const box = node.getBoundingClientRect();
    return { width: box.width, height: box.height };
  }, selector);
}

async function openLibrary(page) {
  const library = page.locator('#sidebar-nav-library');
  if (!(await library.isVisible())) await page.getByRole('button', { name: 'Toggle sidebar' }).click();
  await library.click();
  await page.locator('#sidebar-nav-library[aria-current="page"]').waitFor({ state: 'attached' });
  await page.getByRole('heading', { name: 'Library', exact: true }).waitFor();
}

test('collapsed navigation opens Library in one click and stays compact until toggled', async t => {
  const { page } = await libraryWorkspace(t, { width: 1280, height: 800 }, async () => {});
  const toggle = page.locator('#sidebar-toggle');
  await toggle.click();
  const rail = page.locator('.shell[data-sidebar-state=rail]');
  await rail.waitFor();
  await rail.locator('#sidebar-nav-library').click();
  await page.getByRole('heading', { name: 'Library', exact: true }).waitFor();
  assert.equal(await rail.isVisible(), true);
  await toggle.click();
  assert.equal(await page.locator('.shell').getAttribute('data-sidebar-state'), 'expanded');
});

test('Notes filters survive Library and each surface clears only its own search',async t=>{
 const {page}=await libraryWorkspace(t,{width:1280,height:800},async({context,records})=>{
  const original=records[0];
  Object.assign(original,{text:'Synthetic first field observation #Field',tags:['#Field']});
  records.push({...original,id:randomUUID(),text:'Synthetic second field observation #Field'});
  records.push({...original,id:randomUUID(),text:'Synthetic first untagged observation',tags:[]});
  await context.route('**/api/v1/tags',route=>route.fulfill({json:{tags:[
   {path:'#Field',name:'Field',count:2},{path:'#Other',name:'Other',count:15},
  ]}}));
  await context.route('**/api/v1/library/search',route=>route.fulfill({json:{entities:[],entries:[],next_cursor:null}}));
 });
 const notes=page.getByRole('region',{name:'Saved notes'});
 const noteSearch=page.getByRole('searchbox',{name:'Search Notes'});
 await page.locator('#sidebar-nav-tags').click();
 const directory=page.getByRole('region',{name:'Tag directory'});
 await directory.getByRole('searchbox',{name:'Find a tag'}).fill('field');
 const fieldTag=directory.getByRole('button',{name:'#Field, 2 notes',exact:true});
 const filters=page.getByRole('button',{name:'Notes, filter notes',exact:true});
 const filterPanel=page.getByRole('dialog',{name:'Filter notes'});
 async function checkTagCount(text){
  await filters.click();
  await filterPanel.getByText(text,{exact:true}).waitFor();
  await filterPanel.getByRole('button',{name:'All notes'}).press('Escape');
 }
 await fieldTag.press('Enter');
 assert.equal(await fieldTag.evaluate(button=>button===document.activeElement),true);
 await checkTagCount('Notes tagged #Field · 2 notes');
 await noteSearch.fill('Synthetic first');
 await checkTagCount('Notes tagged #Field · 1 matching note');
 await openLibrary(page);
 const books=page.getByRole('button',{name:'Books',exact:true});
 await books.click();
 const librarySearch=page.getByRole('searchbox',{name:'Search films, people, and books',exact:true});
 await librarySearch.fill('No synthetic match');
 await librarySearch.press('Enter');
 await page.getByRole('heading',{name:'No matching books',exact:true}).waitFor();
 await page.getByRole('button',{name:'Clear Library search',exact:true}).click();
 assert.equal(await books.getAttribute('aria-pressed'),'true');
 assert.equal(await librarySearch.inputValue(),'');
 await page.locator('#sidebar-nav-records').click();
 await filters.click();
 await filterPanel.getByText('Notes tagged #Field · 1 matching note',{exact:true}).waitFor();
 await filterPanel.getByRole('button',{name:'Clear tag filter',exact:true}).press('Enter');
 assert.equal(await filters.evaluate(button=>button===document.activeElement),true);
 assert.equal(await noteSearch.inputValue(),'Synthetic first');
 await notes.getByText('Synthetic first untagged observation',{exact:true}).waitFor();
 await directory.getByRole('button',{name:'#Field, 2 notes',exact:true}).click();
 await page.getByRole('button',{name:'Clear search',exact:true}).click();
 await checkTagCount('Notes tagged #Field · 2 notes');
 assert.equal(await directory.getByRole('button',{name:'#Field, 2 notes',exact:true}).getAttribute('aria-current'),'page');
});

test('text capture retains its exact original and reports service organization after delivery', async t => {
  const original = '  Synthetic film capture with exact words 中文  ';
  const receipts = [];
  let release;
  const delayed = new Promise(resolve => { release = resolve; });
  t.after(release);
  const { page, records } = await libraryWorkspace(t, undefined, async ({ context, records }) => {
    await context.route('**/api/v1/library/captures', async route => {
      const request = route.request(), body = request.postDataJSON();
      receipts.push({ body, key: request.headers()['idempotency-key'] });
      assert.equal(body.text, original);
      assert.ok(receipts[0].key);
      assert.equal(Object.hasOwn(body, 'assets'), false);
      await delayed;
      const organization = { status: 'queued' };
      const record = { ...body, version: 1, assets: [], library_organization: organization };
      records.unshift(record);
      await route.fulfill({ json: { record, organization } });
    });
    await context.route('**/api/v1/library/records/*/organization', route => route.fulfill({ json: {
      record_id: records[0].id, version: 1, organization: { status: 'ready', entries: [], entities: [] }
    } }));
  });
  await page.locator('[data-capture-rest]').click();
  await page.locator('[data-capture-ready][data-editor-ready="true"]').waitFor();
  await page.getByRole('button', { name: 'Markdown source', exact: true }).click();
  await page.getByRole('textbox', { name: 'New record Markdown source', exact: true }).fill(original);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByText('Saved on this device.', { exact: true }).waitFor();
  assert.equal(await page.getByText('Organized in your Library.', { exact: true }).count(), 0);
  release();
  await page.getByText('Saved to your account. Library organization queued.', { exact: true }).waitFor();
  assert.equal(records.filter(record => record.text === original).length, 1);
  await page.getByRole('button', { name: 'Library organization queued.', exact: true }).click();
  await page.getByText('No Library entries found.', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Open original', exact: true }).click();
  await page.locator('[data-record-text]').waitFor();
  assert.equal(await page.locator('[data-record-text]').textContent(), original);
});

test('narrow Library browses collections, opens the cited revision and shares only the chosen summary', async t => {
  const film = { id: randomUUID(), type: 'film', name: 'Synthetic Glass River', revision: 1, role: 'primary' };
  const book = { id: randomUUID(), type: 'book', name: 'Synthetic Island Index', revision: 1 };
  const person = { id: randomUUID(), type: 'person', name: 'Synthetic Ada', revision: 1 };
  const summary = 'Watched Synthetic Glass River at sunset.';
  const previous = 'Watched it at sunset. Private note that belongs only to the original.';
  let selectedEntry, enabled = false;
  const settingsWrites = [];
  const organization = { supported:true, ai_allowed:true, provider:'Synthetic model', disclosure_version:'synthetic-v1' };
  const searches = [];
  const { page } = await libraryWorkspace(t, { width: 390, height: 844 }, async ({ context, records }) => {
    const record = records[0];
    selectedEntry = { id: randomUUID(), type: 'film.watch', summary, revision: 1, evidence_kind: 'direct_experience',
      fields: { unrelated: 'Should never be shared' }, entities: [film], source: {
        record_id: record.id, version: 1, coordinate: 'original_text', quote: 'Watched it at sunset.', source_hash: 'a'.repeat(64), span: { start: 0, end: 'Watched it at sunset.'.length, unit: 'utf16' }
      } };
    await context.route('**/api/v1/records/' + record.id, route => route.fulfill({ json: {
      record: { ...record, version: 2, text: 'Newer notes should not open from an older citation.' },
      versions: [{ version: 1, snapshot: { ...record, text: previous } }]
    } }));
    await context.route('**/api/v1/library/search', route => {
      const body = route.request().postDataJSON();
      assert.ok(body.limit >= 1 && body.limit <= 20);
      searches.push(body);
      const entities = [film, person, book].filter(entity => !body.entity_type || entity.type === body.entity_type);
      return route.fulfill({ json: { entities, entries: body.entity_type === 'book' || body.query ? [] : [selectedEntry], next_cursor: null } });
    });
    await context.route('**/api/v1/library/entities/' + film.id + '?*', route => route.fulfill({ json: {
      entity: film, entries: [selectedEntry], next_cursor: null
    } }));
    await context.route('**/api/v1/library/settings', route => {
      if (route.request().method() === 'PATCH') {
        const body = route.request().postDataJSON();
        settingsWrites.push(body);
        enabled = body.enabled;
      }
      return route.fulfill({ json: { enabled, organization } });
    });
  });
  await openLibrary(page);
  await page.getByRole('button', { name: /Synthetic Island Index/ }).waitFor();
  assert.equal(await page.locator('[data-desktop-library]').evaluate(node => node.scrollWidth <= node.clientWidth), true);
  await screenshot(page, 'library-narrow');
  await page.setViewportSize({ width: 1440, height: 960 });
  await screenshot(page, 'library-desktop');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'Books', exact: true }).click();
  await page.getByRole('button', { name: /Synthetic Island Index/ }).waitFor();
  assert.equal(searches.at(-1).entity_type, 'book');
  assert.equal(await page.getByRole('button', { name: /Synthetic Glass River/ }).count(), 0);
  await page.getByRole('button', { name: 'Films', exact: true }).click();
  await page.getByRole('button', { name: 'Synthetic Glass River Film', exact: true }).click();
  await page.getByRole('heading', { name: 'Timeline' }).waitFor();
  await page.getByRole('button', { name: /Watched Synthetic Glass River at sunset/ }).click();
  await screenshot(page, 'library-entry-narrow');
  await page.getByRole('button', { name: /Open original · version 1/ }).click();
  await page.locator('.ar-library-source').waitFor();
  assert.equal(await page.locator('.ar-library-source').textContent(), selectedEntry.source.quote);
  assert.equal(await page.locator('[data-record-text]').textContent(), previous);
  await page.getByRole('button', { name: 'Close workspace' }).click();
  await page.getByRole('button', { name: 'Share entry', exact: true }).click();
  const studio = page.getByRole('dialog', { name: 'Share', exact: true });
  await studio.waitFor();
  assert.equal(await studio.locator('.share-readable pre').textContent(), summary);
  assert.equal(await studio.locator('[data-images-label]').isVisible(), false);
  // The canvas is hidden until the current font and proof are ready.
  await studio.locator('button[data-share]:enabled').waitFor();
  const proof = studio.getByRole('img', { name: 'Selected words as a share card' });
  assert.equal(await proof.count(), 1);
  assert.ok(await proof.evaluate(canvas => canvas.width === 1080 && canvas.height > 1));
  await screenshot(page, 'library-share-narrow');
  await studio.getByRole('button', { name: 'Close sharing' }).click();
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await page.getByRole('button', { name: 'Library', exact: true }).click();
  await page.getByRole('button', { name: 'Library settings', exact: true }).click();
  const toggle = page.getByRole('switch', { name: 'Organize new text notes with Tormie' });
  await toggle.waitFor();
  assert.equal(await toggle.getAttribute('aria-checked'), 'false');
  await page.getByText('Tormie sends text from new notes to Synthetic model to find Library entries.').waitFor();
  await toggle.click();
  await page.waitForFunction(() => document.querySelector('[data-library-organize]')?.getAttribute('aria-checked') === 'true');
  await toggle.click();
  await page.waitForFunction(() => document.querySelector('[data-library-organize]')?.getAttribute('aria-checked') === 'false');
  assert.deepEqual(settingsWrites, [{enabled:true,disclosure_version:'synthetic-v1'}, {enabled:false}]);
});

test('a Library change link displays the proposal and only then confirms with a stable key', async t => {
  const change = { id: randomUUID(), operation: 'correct', target_id: randomUUID(), expected_revision: 3, summary: 'Synthetic correction', status: 'pending', entry: { summary: 'Synthetic first summary', revision: 3 } };
  const confirmations = [];
  const { page } = await libraryWorkspace(t, undefined, async ({ context }) => {
    await context.route('**/api/v1/library/changes/' + change.id, route => route.fulfill({ json: change }));
    await context.route('**/api/v1/library/changes/' + change.id + '/confirm', route => {
      confirmations.push(route.request().headers()['idempotency-key']);
      if (confirmations.length === 1) return route.abort('failed');
      return route.fulfill({ json: { ...change, status: 'applied' } });
    });
  });
  await page.goto(new URL('?library_change=' + change.id, page.url()).href);
  await page.getByText(change.entry.summary, { exact: true }).waitFor();
  await page.getByText(change.summary, { exact: true }).waitFor();
  assert.equal(confirmations.length, 0);
  const confirm = page.getByRole('button', { name: 'Confirm change', exact: true });
  await confirm.click();
  await page.getByText('The change was not confirmed. Try again.', { exact: true }).waitFor();
  await confirm.click();
  await page.getByText('Change applied.', { exact: true }).waitFor();
  assert.equal(confirmations.length, 2);
  assert.ok(confirmations[0]);
  assert.equal(confirmations[0], confirmations[1]);
});

test('the owner can choose a qualified match and separately stop Agent access to the original', async t => {
  const destination = { id: randomUUID(), type: 'person', name: 'Synthetic Lin', qualifier: 'design', revision: 1 };
  const other = { ...destination, id: randomUUID(), qualifier: 'research' };
  const entry = { id: randomUUID(), summary: 'Synthetic note about a film night.', type: 'film.watch', revision: 2, entities: [] };
  const proposed = [], applied = [];
  let organization = { status: 'needs_review', entries: [entry], entities: [], review: [{ entry_id: entry.id, type: 'person', name: 'Synthetic Lin', role: 'participant', candidates: [destination, other] }] };
  const { page } = await libraryWorkspace(t, undefined, async ({ context, records }) => {
    const [record] = records;
    record.library_organization = { status: 'needs_review' };
    await context.route('**/api/v1/library/records/' + record.id + '/organization', route => route.fulfill({ json: {
      record_id: record.id, version: record.version, organization
    } }));
    await context.route('**/api/v1/library/changes', route => {
      const body = route.request().postDataJSON();
      const proposal = { id: randomUUID(), ...body, status: 'pending', ...(body.operation === 'relink' ? { entry, entity: destination } : {}) };
      proposed.push(proposal);
      return route.fulfill({ json: proposal });
    });
    await context.route('**/api/v1/library/changes/*/confirm', route => {
      const proposal = proposed.at(-1);
      applied.push(proposal.operation);
      if (proposal.operation === 'relink') {
        organization = { status: 'ready', entries: [entry], entities: [destination] };
        record.library_organization = { status: 'ready', entry_count: 1 };
      } else {
        organization = { status: 'not_requested', excluded: true, entries: [], entities: [] };
        record.library_organization = { status: 'not_requested', excluded: true };
      }
      return route.fulfill({ json: { ...proposal, status: 'applied' } });
    });
    await context.route('**/api/v1/library/search', route => route.fulfill({ json: { entities: [], entries: [], next_cursor: null } }));
  });
  await page.getByRole('button', { name: 'Library organization needs review.', exact: true }).click();
  const candidate = page.locator('.library-candidates li').filter({ hasText: 'Synthetic Lin (design)' });
  await candidate.getByRole('button', { name: 'Review link', exact: true }).click();
  await page.getByText('Synthetic Lin (design) · Person', { exact: true }).waitFor();
  assert.equal(proposed[0].entity_id, destination.id);
  assert.equal(proposed[0].expected_revision, entry.revision);
  assert.deepEqual(applied, []);
  await page.getByRole('button', { name: 'Confirm change', exact: true }).click();
  await page.getByText('Change applied.', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Notes', exact: true }).click();
  await page.getByRole('button', { name: 'Organized in your Library.', exact: true }).click();
  await page.getByRole('button', { name: 'Stop Agent use…', exact: true }).click();
  await page.getByText('The original stays in Notes. Agents will lose access to this source.', { exact: true }).waitFor();
  assert.deepEqual(applied, ['relink']);
  await page.getByRole('button', { name: 'Confirm change', exact: true }).click();
  await page.getByText('Change applied.', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Notes', exact: true }).click();
  await page.getByRole('button', { name: 'Agent access stopped.', exact: true }).click();
  await page.getByRole('region', { name: 'Library', exact: true }).getByText('Agent access stopped.', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Open original', exact: true }).click();
  await page.locator('[data-record-text]').waitFor();
  assert.equal(await page.locator('[data-record-text]').textContent(), 'Synthetic imported note 1.');
});

test('coarse-pointer Library keeps visible controls at least 44px on a 390px phone', async t => {
  const categories = [
    { id: 'person', name: 'People', layout: 'timeline', builtin: true, revision: 1, count: 0, template: '', fields: [{ key: 'observation', label: 'Observation', type: 'text' }, { key: 'event', label: 'Together', type: 'text' }] }
  ];
  const words = { as_of: '2026-10-30T12:00:00Z', timezone: 'UTC', coverage: { visible: 1, analyzed: 1, transcripts: 0, recent: 1, prior: 0 }, discovery_day: '2026-10-30', items: [], total: 0, next_offset: null, revision: 'synthetic', scope: 'library', filtered: false, change_token: 'synthetic', stats: { hits: 0, notes: 0, days: 0, active_months: 0, months: {} } };
  const memory = { settings: { notes: false, messages: false, chat: false, timezone: 'UTC' }, provider: 'none', configured: false, ai_allowed: false, paused: false, items: [], conflicts: [], retired: [], jobs: {}, history: { queued: 0, processing: 0 }, stopped: [], last: null, grants: [] };
  const { page } = await libraryWorkspace(t, { width: 390, height: 844 }, async ({ context }) => {
    await context.route('**/api/v1/library/pages/list*', route => route.fulfill({ json: { items: [], next_offset: null } }));
    await context.route('**/api/v1/library/pages/access', route => route.fulfill({ json: { mode: 'edit', agents: [] } }));
    await context.route('**/api/v1/library/words*', route => route.fulfill({ json: words }));
    await context.route('**/api/v1/library/search', route => route.fulfill({ json: { entities: [], entries: [], next_cursor: null } }));
    await context.route('**/api/v1/library/collections/browse', route => route.fulfill({ json: { items: [], total: 0, next_offset: null, categories, settings: { mode: 'edit', contact_cards: true, organizing: false } } }));
    await context.route('**/api/v1/library/collections/schema', route => route.fulfill({ json: { ...categories[0], organize: true, instructions: '' } }));
    await context.route('**/api/v1/personal-memory*', route => route.fulfill({ json: memory }));
  }, { hasTouch: true, capabilities: { library_pages: true, library_collections: true, personal_context_v1: true, note_words: true } });
  page.on('dialog', dialog => dialog.accept());
  const assertTouchTargets = async state => {
    const small = await librarySmallControls(page);
    assert.deepEqual(small, [], state + ' should have no visible control below 44px');
    const overflow = await page.evaluate(() => Math.max(
      document.documentElement.scrollWidth - document.documentElement.clientWidth,
      document.querySelector('.desktop-library').scrollWidth - document.querySelector('.desktop-library').clientWidth
    ));
    assert.equal(overflow, 0, state + ' should not overflow horizontally');
  };
  await openLibrary(page);
  await page.locator('.desktop-library .space-grid').waitFor();
  await assertTouchTargets('Spaces grid');

  await page.locator('.desktop-library .space-open').first().click();
  await page.locator('.desktop-library .word-space details > summary').waitFor();
  await assertTouchTargets('Spaces Words view');
  const pin = await libraryBox(page, '.desktop-library .pg .space-icon');
  assert.ok(pin && pin.width >= 44 && pin.height >= 44, 'Words pin target is 44px');
  const how = await libraryBox(page, '.desktop-library .word-space details > summary');
  assert.ok(how && how.height >= 44, 'Words explanation summary is 44px');
  await page.locator('.desktop-library .library-back').first().click();

  await page.locator('.desktop-library .library-create').first().click();
  await page.locator('.desktop-library .pg-editor').waitFor();
  await assertTouchTargets('Spaces editor');
  const importFile = await libraryBox(page, '.desktop-library .pg-editor label');
  assert.ok(importFile && importFile.height >= 44, 'Import file target is 44px');
  await page.locator('.desktop-library .library-back').first().click();

  await page.locator('.desktop-library [data-library-action="browse"]').click();
  await page.locator('.desktop-library .cl').waitFor();
  await assertTouchTargets('Collections root');
  await page.getByRole('button', { name: 'New category', exact: true }).click();
  await page.locator('.desktop-library [data-collection="add-field"]').waitFor();
  await page.locator('.desktop-library [data-collection="add-field"]').click();
  await page.locator('.desktop-library .cl-field').waitFor();
  await assertTouchTargets('Collections new category field row');
  const required = await libraryBox(page, '.desktop-library .cl-designer .cl-field label:has(input[type=checkbox])');
  assert.ok(required && required.height >= 44, 'Required checkbox label is 44px');
  const removeField = await libraryBox(page, '.desktop-library .cl-designer .cl-field button');
  assert.ok(removeField && removeField.width >= 44 && removeField.height >= 44, 'Remove field target is 44px');
  await page.locator('.desktop-library [data-collection="cancel"]').first().click();
  await page.locator('.desktop-library .cl-tabs').waitFor();

  await page.getByRole('button', { name: 'Add entry', exact: true }).first().click();
  await page.locator('.desktop-library .cl-form').waitFor();
  await assertTouchTargets('Collections add entry');
  await page.locator('.desktop-library .library-back').first().click();
  await page.locator('.desktop-library .cl-tabs').waitFor();

  await page.locator('.desktop-library .cl-tabs button').filter({ hasText: 'People' }).click();
  await page.getByRole('button', { name: 'New contact', exact: true }).click();
  await page.locator('.desktop-library .people-card').waitFor();
  await assertTouchTargets('Collections new contact');
  const more = await libraryBox(page, '.desktop-library .people-card details > summary');
  assert.ok(more && more.height >= 44, 'More details summary is 44px');
  await page.locator('.desktop-library [data-contact="dismiss"]').click();
  await page.locator('.desktop-library .cl-tabs').waitFor();
  await page.getByRole('button', { name: 'Customize', exact: true }).click();
  await page.locator('.desktop-library .cl-designer').waitFor();
  await assertTouchTargets('Collections customize with fields');
  await page.locator('.desktop-library [data-collection="cancel"]').first().click();
  await page.locator('.desktop-library .cl-tabs').waitFor();
  await page.locator('.desktop-library .cl-tabs button').filter({ hasText: /^All$/ }).click();
  await page.getByRole('button', { name: 'Review sources', exact: true }).click();
  await page.locator('.desktop-library [data-library-action="notes"]').waitFor();
  await assertTouchTargets('Review sources Library view');
  const filter = await libraryBox(page, '.desktop-library .library-filters button');
  assert.ok(filter && filter.width >= 44 && filter.height >= 44, 'Library filter chip is 44px');

  await page.reload();
  await page.locator('[data-desktop-application]').waitFor();
  await openLibrary(page);
  await page.locator('.desktop-library [data-library-action="memory"]').click();
  await page.locator('.desktop-library [data-mem="add"]').waitFor();
  await assertTouchTargets('Memory root');
  for (const panel of ['add', 'controls', 'access']) {
    await page.locator('.desktop-library [data-mem="' + panel + '"]').first().click();
    await page.locator('.desktop-library [data-mem="cancel"]').waitFor();
    await assertTouchTargets('Memory ' + panel + ' panel');
    const cancel = await libraryBox(page, '.desktop-library [data-mem="cancel"]');
    assert.ok(cancel && cancel.width >= 44 && cancel.height >= 44, 'Memory ' + panel + ' cancel is 44px');
    await page.locator('.desktop-library [data-mem="cancel"]').first().click();
  }
});


test('Chinese Words sort controls keep 44px touch targets on a 390px phone', async t => {
  const words = { as_of: '2026-10-30T12:00:00Z', timezone: 'UTC', coverage: { visible: 1, analyzed: 1, transcripts: 0, recent: 1, prior: 0 }, discovery_day: '2026-10-30', items: [], total: 0, next_offset: null, revision: 'synthetic', scope: 'library', filtered: false, change_token: 'synthetic', stats: { hits: 0, notes: 0, days: 0, active_months: 0, months: {} } };
  const { page } = await libraryWorkspace(t, { width: 390, height: 844 }, async ({ context }) => {
    await context.route('**/api/v1/library/pages/list*', route => route.fulfill({ json: { items: [], next_offset: null } }));
    await context.route('**/api/v1/library/pages/access', route => route.fulfill({ json: { mode: 'edit', agents: [] } }));
    await context.route('**/api/v1/library/words*', route => route.fulfill({ json: words }));
  }, { hasTouch: true, locale: 'zh-CN', capabilities: { library_pages: true, library_collections: true, personal_context_v1: true, note_words: true } });
  const library = page.locator('#sidebar-nav-library');
  if (!(await library.isVisible())) await page.locator('#sidebar-toggle').click();
  await library.click();
  await page.locator('[data-desktop-library]:not([hidden])').waitFor();
  await page.locator('.desktop-library .space-grid').waitFor();
  await page.locator('.desktop-library .space-open').first().click();
  await page.locator('.desktop-library .word-space .word-controls').waitFor();
  const labels = await page.locator('.desktop-library .word-space .word-controls button').allInnerTexts();
  assert.ok(labels.some(label => label.includes('高频')), 'Chinese word sort labels render: ' + labels.join(', '));
  const small = await librarySmallControls(page);
  assert.deepEqual(small, [], 'Chinese Words view should have no visible control below 44px');
  assert.equal(await page.locator('.desktop-library').evaluate(node => node.scrollWidth <= node.clientWidth), true, 'Words view should not overflow horizontally');
});


test('Chinese Collections localize built-in category labels and keep touch targets', async t => {
  const categories = [
    { id: 'person', name: 'People', layout: 'timeline', builtin: true, revision: 1, count: 0, template: '', fields: [{ key: 'observation', label: 'Observation', type: 'text' }, { key: 'event', label: 'Together', type: 'text' }] },
    { id: 'film', name: 'Films', layout: 'gallery', builtin: true, revision: 1, count: 0, template: '', fields: [{ key: 'status', label: 'Status', type: 'text' }, { key: 'impression', label: 'Impression', type: 'text' }, { key: 'stars', label: 'Your rating (1–5)', type: 'number' }, { key: 'artwork', label: 'Cover illustration', type: 'text' }] },
    { id: 'book', name: 'Books', layout: 'list', builtin: true, revision: 1, count: 0, template: '', fields: [{ key: 'status', label: 'Status', type: 'text' }, { key: 'impression', label: 'Impression', type: 'text' }] }
  ];
  const memory = { settings: { notes: false, messages: false, chat: false, timezone: 'UTC' }, provider: 'none', configured: false, ai_allowed: false, paused: false, items: [], conflicts: [], retired: [], jobs: {}, history: { queued: 0, processing: 0 }, stopped: [], last: null, grants: [] };
  const { page } = await libraryWorkspace(t, { width: 390, height: 844 }, async ({ context }) => {
    await context.route('**/api/v1/library/pages/list*', route => route.fulfill({ json: { items: [], next_offset: null } }));
    await context.route('**/api/v1/library/pages/access', route => route.fulfill({ json: { mode: 'edit', agents: [] } }));
    await context.route('**/api/v1/library/collections/browse', route => route.fulfill({ json: { items: [], total: 0, next_offset: null, categories, settings: { mode: 'edit', contact_cards: true, organizing: false } } }));
    await context.route('**/api/v1/library/collections/films', route => route.fulfill({ json: { items: [], next_offset: null, film_counts: { all: 0, 'Want to watch': 0, Watching: 0, Watched: 0 } } }));
    await context.route('**/api/v1/library/collections/schema', route => {
      const category = categories.find(item => item.id === route.request().postDataJSON()?.category) || categories[0];
      return route.fulfill({ json: { ...category, organize: true, instructions: '' } });
    });
    await context.route('**/api/v1/personal-memory*', route => route.fulfill({ json: memory }));
  }, { hasTouch: true, locale: 'zh-CN', capabilities: { library_pages: true, library_collections: true, personal_context_v1: true } });
  const library = page.locator('#sidebar-nav-library');
  if (!(await library.isVisible())) await page.locator('#sidebar-toggle').click();
  await library.click();
  await page.locator('[data-desktop-library]:not([hidden])').waitFor();
  await page.locator('.desktop-library .space-grid').waitFor();
  const collectionsTab = page.locator('.desktop-library .library-sections button').filter({ hasText: /^合集$/ }).first();
  await collectionsTab.click();
  await page.locator('.desktop-library .cl-tabs').waitFor();
  const labels = await page.locator('.desktop-library .cl-tabs button').evaluateAll(nodes => nodes.map(node => node.textContent.trim()));
  assert.ok(labels.some(label => label.includes('人物')), 'Chinese person category is shown: ' + labels.join(', '));
  assert.ok(labels.some(label => label.includes('电影')), 'Chinese film category is shown: ' + labels.join(', '));
  assert.ok(labels.some(label => label.includes('书籍')), 'Chinese book category is shown: ' + labels.join(', '));
  assert.equal(labels.some(label => /People|Films|Books/.test(label)), false, 'built-in category labels are not left in English: ' + labels.join(', '));
  const small = await librarySmallControls(page);
  assert.deepEqual(small, [], 'Chinese Collections view should have no visible control below 44px');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'Collections view should not overflow horizontally');
  await page.locator('.desktop-library .cl-tabs button').filter({ hasText: /电影/ }).first().click();
  await page.locator('.desktop-library .film-bar').waitFor();
  await page.waitForTimeout(300);
  const filmLabels = await page.locator('.desktop-library .film-bar button').allInnerTexts();
  assert.ok(filmLabels.some(label => label.includes('在看')) && filmLabels.some(label => label.includes('看过')), 'Chinese film status labels render: ' + filmLabels.join(', '));
  const filmSmall = await librarySmallControls(page);
  assert.deepEqual(filmSmall, [], 'Chinese Films view should have no visible control below 44px');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'Films view should not overflow horizontally');
  await page.locator('.desktop-library .cl-tabs button').filter({ hasText: /人物/ }).first().click();
  await page.waitForTimeout(300);
  await page.locator('.desktop-library .library-create[data-collection="new-entry"]').click();
  await page.locator('.desktop-library .cl-form').waitFor();
  await page.locator('.desktop-library .cl-form select[name="category"]').selectOption('person');
  await page.waitForFunction(() => /一起/.test(document.querySelector('.desktop-library .cl-form')?.innerText || ''));
  let formText = await page.locator('.desktop-library .cl-form').innerText();
  assert.match(formText, /观察/);
  assert.match(formText, /一起/);
  assert.doesNotMatch(formText, /Observation|Together/, 'person fields are localized: ' + formText);
  await page.locator('.desktop-library .cl-form select[name="category"]').selectOption('book');
  await page.waitForFunction(() => /读后感/.test(document.querySelector('.desktop-library .cl-form')?.innerText || ''));
  formText = await page.locator('.desktop-library .cl-form').innerText();
  assert.match(formText, /状态/);
  assert.match(formText, /读后感/);
  assert.doesNotMatch(formText, /Status|Impression/, 'book fields are localized: ' + formText);
});


test('Chinese Memory learning names AI when provider is none', async t => {
  const memory = { settings: { notes: false, messages: false, chat: false, timezone: 'UTC' }, provider: 'none', configured: false, ai_allowed: false, paused: false, items: [], conflicts: [], retired: [], jobs: {}, history: { queued: 0, processing: 0 }, stopped: [], last: null, grants: [] };
  const { page } = await libraryWorkspace(t, { width: 390, height: 844 }, async ({ context }) => {
    await context.route('**/api/v1/library/pages/list*', route => route.fulfill({ json: { items: [], next_offset: null } }));
    await context.route('**/api/v1/library/pages/access', route => route.fulfill({ json: { mode: 'edit', agents: [] } }));
    await context.route('**/api/v1/personal-memory*', route => route.fulfill({ json: memory }));
  }, { hasTouch: true, locale: 'zh-CN', capabilities: { library_pages: true, personal_context_v1: true } });
  const library = page.locator('#sidebar-nav-library');
  if (!(await library.isVisible())) await page.locator('#sidebar-toggle').click();
  await library.click();
  await page.locator('[data-desktop-library]:not([hidden])').waitFor();
  await page.locator('.desktop-library .library-sections').waitFor();
  await page.locator('.desktop-library .library-sections button').filter({ hasText: /^记忆$/ }).first().click();
  await page.waitForFunction(() => document.querySelector('.desktop-library')?.innerText.includes('学习设置'));
  await page.locator('.desktop-library button').filter({ hasText: /^学习设置$/ }).first().click();
  await page.waitForFunction(() => document.querySelector('.desktop-library')?.innerText.includes('选择允许'));
  const text = await page.locator('.desktop-library').innerText();
  assert.match(text, /选择允许 AI 处理的内容/);
  assert.doesNotMatch(text, /选择允许 none/);
  const catalog = require('../../packages/i18n/catalog.json');
  assert.deepEqual(catalog['contact.savedPeople'].slice(1), ['在人物中保存', '在人物中儲存', '人物に保存']);
});

test('Library returns to the selected section, filters and scroll after switching views', async t => {
  const categories = [
    { id: 'person', name: 'People', layout: 'timeline', builtin: true, revision: 1, count: 0, template: '', fields: [{ key: 'observation', label: 'Observation', type: 'text' }, { key: 'event', label: 'Together', type: 'text' }] },
    { id: 'film', name: 'Films', layout: 'gallery', builtin: true, revision: 1, count: 0, template: '', fields: [{ key: 'status', label: 'Status', type: 'text' }, { key: 'impression', label: 'Impression', type: 'text' }, { key: 'stars', label: 'Your rating (1–5)', type: 'number' }, { key: 'artwork', label: 'Cover illustration', type: 'text' }] },
    { id: 'book', name: 'Books', layout: 'list', builtin: true, revision: 1, count: 0, template: '', fields: [{ key: 'status', label: 'Status', type: 'text' }, { key: 'impression', label: 'Impression', type: 'text' }] }
  ];
  const films = Array.from({ length: 24 }, (_, index) => ({
    id: randomUUID(), category: 'film', title: 'Synthetic Film ' + String(index + 1).padStart(2, '0'),
    occurred_at: '2026-10-01T12:00:00Z', fields: { status: 'Watching', impression: 'Synthetic impression', stars: '4', artwork: '' },
    film: { status: 'Watching', stars: 4 }, summary: 'Synthetic impression', count: 1, template: ''
  }));
  const memoryItems = Array.from({ length: 24 }, (_, index) => ({
    id: randomUUID(), revision: 1, section: 'ongoing', basis: 'owner',
    value: 'Synthetic memory match ' + (index + 1), scope: 'Synthetic scope ' + (index + 1), updated: '2026-10-30T12:00:00Z'
  }));
  const memory = { settings: { notes: false, messages: false, chat: false, timezone: 'UTC' }, provider: 'none', configured: false, ai_allowed: false, paused: false, items: memoryItems, conflicts: [], retired: [], jobs: {}, history: { queued: 0, processing: 0 }, stopped: [], last: null, grants: [] };
  const { page } = await libraryWorkspace(t, { width: 1280, height: 800 }, async ({ context }) => {
    await context.route('**/api/v1/library/pages/list*', route => route.fulfill({ json: { items: [], next_offset: null } }));
    await context.route('**/api/v1/library/pages/access', route => route.fulfill({ json: { mode: 'edit', agents: [] } }));
    await context.route('**/api/v1/library/collections/browse', route => route.fulfill({ json: { items: [], total: 0, next_offset: null, categories, settings: { mode: 'edit', contact_cards: true, organizing: false } } }));
    await context.route('**/api/v1/library/collections/films', route => route.fulfill({ json: { items: films, next_offset: null, categories, film_counts: { all: 24, 'Want to watch': 2, Watching: 24, Watched: 2 } } }));
    await context.route('**/api/v1/library/collections/schema', route => route.fulfill({ json: { ...categories[1], organize: true, instructions: '' } }));
    await context.route('**/api/v1/personal-memory*', route => route.fulfill({ json: memory }));
  }, { capabilities: { library_pages: true, library_collections: true, personal_context_v1: true } });
  await openLibrary(page);
  await page.locator('.desktop-library .space-grid').waitFor();
  const root = page.locator('.desktop-library');
  const sections = page.locator('.desktop-library .library-sections button');
  const collectionsTab = sections.filter({ hasText: 'Collections' });
  await collectionsTab.click();
  await page.locator('.desktop-library .cl-tabs').waitFor();
  await page.locator('.desktop-library .cl-tabs button').filter({ hasText: /Films/ }).click();
  await page.locator('.desktop-library .film-bar').waitFor();
  await page.locator('.desktop-library .film-bar button[data-status="Watching"]').click();
  await page.locator('.desktop-library .film-bar select[name="film-sort"]').selectOption('title');
  await page.waitForFunction(() => {
    const library = document.querySelector('.desktop-library');
    const items = document.querySelector('.desktop-library .cl-items');
    return items && items.children.length > 0 && library && library.scrollHeight > library.clientHeight + 60;
  });
  await page.waitForTimeout(400);
  await root.evaluate(node => { node.scrollTop = 220; });
  const collectionScroll = await root.evaluate(node => node.scrollTop);
  assert.ok(collectionScroll > 100, 'Collections view should scroll before leaving: ' + collectionScroll);
  await page.locator('#sidebar-nav-records').click();
  await openLibrary(page);
  await page.locator('.desktop-library .film-bar').waitFor();
  assert.equal(await collectionsTab.getAttribute('aria-current'), 'page', 'Collections section is restored');
  assert.match(await page.locator('.desktop-library .cl-tabs button[aria-pressed="true"]').innerText(), /Films/);
  assert.equal(await page.locator('.desktop-library .film-bar button[aria-pressed="true"]').getAttribute('data-status'), 'Watching');
  assert.equal(await page.locator('.desktop-library .film-bar select[name="film-sort"]').inputValue(), 'title');
  await page.waitForFunction(expected => Math.abs(document.querySelector('.desktop-library').scrollTop - expected) <= 2, collectionScroll);

  await sections.filter({ hasText: 'Memory' }).click();
  const memorySearch = page.locator('.desktop-library input[data-mem-query]');
  await memorySearch.waitFor();
  await memorySearch.fill('Synthetic memory match');
  await page.waitForFunction(() => {
    const library = document.querySelector('.desktop-library');
    return library && library.innerText.includes('Synthetic memory match 24') && library.scrollHeight > library.clientHeight + 60;
  });
  await root.evaluate(node => { node.scrollTop = 180; });
  const memoryScroll = await root.evaluate(node => node.scrollTop);
  assert.ok(memoryScroll > 100, 'Memory view should scroll before leaving: ' + memoryScroll);
  await page.locator('#sidebar-nav-records').click();
  await openLibrary(page);
  await page.locator('.desktop-library input[data-mem-query]').waitFor();
  assert.equal(await memorySearch.inputValue(), 'Synthetic memory match', 'Memory search query is restored');
  await page.waitForFunction(expected => Math.abs(document.querySelector('.desktop-library').scrollTop - expected) <= 2, memoryScroll);
  assert.equal(await sections.filter({ hasText: 'Memory' }).getAttribute('aria-current'), 'page');

  await page.locator('.desktop-library [data-mem="clear-query"]').click();
  assert.equal(await memorySearch.inputValue(), '', 'Clearing the restored search still works');
});

test('Library restores the Words view and its selected sort after switching views', async t => {
  const words = { as_of: '2026-10-30T12:00:00Z', timezone: 'UTC', coverage: { visible: 1, analyzed: 1, transcripts: 0, recent: 1, prior: 0 }, discovery_day: '2026-10-30', items: [], total: 0, next_offset: null, revision: 'synthetic', scope: 'library', filtered: false, change_token: 'synthetic', stats: { hits: 0, notes: 0, days: 0, active_months: 0, months: {} } };
  const { page } = await libraryWorkspace(t, { width: 1280, height: 800 }, async ({ context }) => {
    await context.route('**/api/v1/library/pages/list*', route => route.fulfill({ json: { items: [], next_offset: null } }));
    await context.route('**/api/v1/library/pages/access', route => route.fulfill({ json: { mode: 'edit', agents: [] } }));
    await context.route('**/api/v1/library/words*', route => route.fulfill({ json: words }));
  }, { capabilities: { library_pages: true, library_collections: true, note_words: true } });
  await openLibrary(page);
  await page.locator('.desktop-library .space-grid').waitFor();
  await page.locator('.desktop-library .space-open').first().click();
  await page.locator('.desktop-library .word-space .word-controls').waitFor();
  await page.locator('.desktop-library .word-space [data-sort="frequent"]').click();
  await page.waitForFunction(() => document.querySelector('.desktop-library .word-space [data-sort="frequent"]')?.getAttribute('aria-pressed') === 'true');
  await page.locator('#sidebar-nav-records').click();
  await page.locator('#sidebar-nav-library').click();
  await page.locator('.desktop-library .word-space').waitFor();
  assert.equal(await page.locator('.desktop-library .word-space [data-sort="frequent"]').getAttribute('aria-pressed'), 'true', 'Words sort is restored');
});

test('Library restores a collection entry detail with its category tabs and back target', async t => {
  const categories = [
    { id: 'person', name: 'People', layout: 'timeline', builtin: true, revision: 1, count: 1, template: '', fields: [{ key: 'observation', label: 'Observation', type: 'text' }, { key: 'event', label: 'Together', type: 'text' }] },
    { id: 'film', name: 'Films', layout: 'gallery', builtin: true, revision: 1, count: 0, template: '', fields: [{ key: 'status', label: 'Status', type: 'text' }] },
    { id: 'book', name: 'Books', layout: 'list', builtin: true, revision: 1, count: 0, template: '', fields: [{ key: 'status', label: 'Status', type: 'text' }] }
  ];
  const item = { id: 'entry-1', category: 'person', title: 'Synthetic Alice', occurred_at: '2026-10-01T12:00:00Z', fields: { observation: 'Synthetic observation', event: 'Together' }, summary: '', count: 1, template: '', revision: 1, actor: 'owner' };
  const { page } = await libraryWorkspace(t, { width: 1280, height: 800 }, async ({ context }) => {
    await context.route('**/api/v1/library/pages/list*', route => route.fulfill({ json: { items: [], next_offset: null } }));
    await context.route('**/api/v1/library/pages/access', route => route.fulfill({ json: { mode: 'edit', agents: [] } }));
    await context.route('**/api/v1/library/collections/browse', route => {
      const body = route.request().postDataJSON() || {};
      const items = body.category === 'person' ? [item] : [];
      return route.fulfill({ json: { items, total: items.length, next_offset: null, categories, settings: { mode: 'edit', contact_cards: true, organizing: false } } });
    });
    await context.route('**/api/v1/library/collections/read', route => route.fulfill({ json: { items: [{ ...item, fields: { observation: 'Synthetic observation', event: 'Together' }, summary: '' }], total: 1, next_offset: null } }));
    await context.route('**/api/v1/library/collections/schema', route => route.fulfill({ json: { ...categories[0], organize: true, instructions: '' } }));
  }, { capabilities: { library_pages: true, library_collections: true } });
  await openLibrary(page);
  await page.locator('.desktop-library .space-grid').waitFor();
  await page.locator('.desktop-library .library-sections button').filter({ hasText: /^Collections$/ }).click();
  await page.locator('.desktop-library .cl-tabs').waitFor();
  await page.locator('.desktop-library .cl-tabs button[data-key="person"]').click();
  await page.locator('.desktop-library .cl-card').first().waitFor();
  await page.locator('.desktop-library .cl-card').first().click();
  await page.locator('.desktop-library .cl-profile h1').filter({ hasText: 'Synthetic Alice' }).waitFor();
  await page.locator('#sidebar-nav-records').click();
  await page.locator('#sidebar-nav-library').click();
  await page.locator('[data-desktop-library]:not([hidden])').waitFor();
  await page.locator('.desktop-library .cl-profile h1').filter({ hasText: 'Synthetic Alice' }).waitFor();
  await page.waitForFunction(() => document.querySelector('.desktop-library .cl-profile small')?.textContent.includes('People'));
  assert.match(await page.locator('.desktop-library .cl-profile').innerText(), /People/, 'category label is restored with the detail');
  await page.locator('.desktop-library .library-back').first().click();
  await page.locator('.desktop-library .cl-card').first().waitFor();
  assert.equal(await page.locator('.desktop-library .cl-tabs button[data-key="person"]').getAttribute('aria-pressed'), 'true', 'Back from a restored detail returns to its category');
});

test('Memory preserves unsaved add and edit forms across view switches', async t => {
  const memory = { settings: { notes: false, messages: false, chat: false, timezone: 'UTC' }, provider: 'none', configured: false, ai_allowed: false, paused: false, conflicts: [], retired: [], jobs: {}, history: { queued: 0, processing: 0 }, stopped: [], last: null, grants: [], items: [{ id: 'memory-1', revision: 1, section: 'ongoing', basis: 'owner', value: 'Existing memory', scope: 'existing scope', updated: '2026-10-30T12:00:00Z' }] };
  const { page } = await libraryWorkspace(t, { width: 1280, height: 800 }, async ({ context }) => {
    await context.route('**/api/v1/library/pages/list*', route => route.fulfill({ json: { items: [], next_offset: null } }));
    await context.route('**/api/v1/library/pages/access', route => route.fulfill({ json: { mode: 'edit', agents: [] } }));
    await context.route('**/api/v1/personal-memory**', route => route.fulfill({ json: memory }));
    await context.route('**/api/v1/personal-memory/*', route => route.fulfill({ json: { history: [], merged: [], similar: [] } }));
  }, { capabilities: { library_pages: true, personal_context_v1: true } });
  await openLibrary(page);
  await page.locator('.desktop-library .space-grid').waitFor();
  await page.locator('.desktop-library .library-sections button').filter({ hasText: /^Memory$/ }).click();
  await page.locator('.desktop-library input[data-mem-query]').waitFor();
  await page.locator('.desktop-library [data-mem="add"]').first().click();
  let form = page.locator('.desktop-library form[data-pm="save"]');
  await form.waitFor();
  await form.locator('[name="value"]').fill('Synthetic memory add draft');
  await form.locator('[name="scope"]').fill('add scope');
  await page.locator('#sidebar-nav-records').click();
  await page.locator('#sidebar-nav-library').click();
  await page.locator('[data-desktop-library]:not([hidden])').waitFor();
  form = page.locator('.desktop-library form[data-pm="save"]');
  await form.waitFor();
  assert.equal(await form.locator('[name="value"]').inputValue(), 'Synthetic memory add draft');
  assert.equal(await form.locator('[name="scope"]').inputValue(), 'add scope');
  await form.locator('[data-mem="cancel"]').click();
  await page.locator('.desktop-library [data-mem="read"]').first().click();
  await page.locator('.desktop-library [data-mem="edit"]').first().click();
  form = page.locator('.desktop-library form[data-pm="save"]');
  await form.waitFor();
  await form.locator('[name="value"]').fill('Synthetic memory edit draft');
  await form.locator('[name="scope"]').fill('edit scope');
  await page.locator('#sidebar-nav-records').click();
  await page.locator('#sidebar-nav-library').click();
  await page.locator('[data-desktop-library]:not([hidden])').waitFor();
  form = page.locator('.desktop-library form[data-pm="save"]');
  await form.waitFor();
  assert.equal(await form.locator('[name="value"]').inputValue(), 'Synthetic memory edit draft');
  assert.equal(await form.locator('[name="scope"]').inputValue(), 'edit scope');
});

test('Memory preserves unsaved learning and sharing choices across view switches', async t => {
  const memory = { settings: { notes: false, messages: false, chat: false, timezone: 'UTC' }, provider: 'deepseek', configured: true, ai_allowed: true, paused: false, conflicts: [], retired: [], jobs: { queued: 0, processing: 0 }, stopped: [], last: null, grants: [], history: { queued: 0, processing: 0 }, items: [{ id: 'memory-1', revision: 1, section: 'ongoing', basis: 'owner', value: 'Existing memory', scope: 'existing scope', updated: '2026-10-30T12:00:00Z' }] };
  const { page } = await libraryWorkspace(t, { width: 1280, height: 800 }, async ({ context }) => {
    await context.route('**/api/v1/library/pages/list*', route => route.fulfill({ json: { items: [], next_offset: null } }));
    await context.route('**/api/v1/library/pages/access', route => route.fulfill({ json: { mode: 'edit', agents: [] } }));
    await context.route('**/api/v1/personal-memory**', route => route.fulfill({ json: memory }));
  }, { capabilities: { library_pages: true, personal_context_v1: true } });
  await openLibrary(page);
  await page.locator('.desktop-library .space-grid').waitFor();
  await page.locator('.desktop-library .library-sections button').filter({ hasText: /^Memory$/ }).click();
  await page.locator('.desktop-library input[data-mem-query]').waitFor();
  await page.locator('.desktop-library [data-mem="controls"]').click();
  let settingsForm = page.locator('.desktop-library form[data-pm="settings"]');
  await settingsForm.waitFor();
  await settingsForm.locator('input[name="notes"]').check();
  await settingsForm.locator('input[name="chat"]').check();
  await page.locator('#sidebar-nav-records').click();
  await page.locator('#sidebar-nav-library').click();
  await page.locator('[data-desktop-library]:not([hidden])').waitFor();
  settingsForm = page.locator('.desktop-library form[data-pm="settings"]');
  await settingsForm.waitFor();
  assert.equal(await settingsForm.locator('input[name="notes"]').isChecked(), true);
  assert.equal(await settingsForm.locator('input[name="messages"]').isChecked(), false);
  assert.equal(await settingsForm.locator('input[name="chat"]').isChecked(), true);
  await settingsForm.locator('[data-mem="cancel"]').click();
  await page.locator('.desktop-library [data-mem="access"]').click();
  let accessForm = page.locator('.desktop-library form[data-pm="grant"]');
  await accessForm.waitFor();
  const firstItem = accessForm.locator('input[name="item"]').first();
  await firstItem.check();
  const firstFollow = accessForm.locator('input[name="follow"]').first();
  await firstFollow.waitFor({ state: 'visible' });
  await firstFollow.check();
  await accessForm.locator('input[name="name"]').fill('Synthetic recipient');
  await accessForm.locator('input[name="days"]').fill('20');
  await page.locator('#sidebar-nav-records').click();
  await page.locator('#sidebar-nav-library').click();
  await page.locator('[data-desktop-library]:not([hidden])').waitFor();
  accessForm = page.locator('.desktop-library form[data-pm="grant"]');
  await accessForm.waitFor();
  assert.equal(await accessForm.locator('input[name="item"]').first().isChecked(), true);
  assert.equal(await accessForm.locator('input[name="follow"]').first().isVisible(), true);
  assert.equal(await accessForm.locator('input[name="follow"]').first().isChecked(), true);
  assert.equal(await accessForm.locator('input[name="name"]').inputValue(), 'Synthetic recipient');
  assert.equal(await accessForm.locator('input[name="days"]').inputValue(), '20');
  assert.equal(await accessForm.locator('button.pm-primary').isDisabled(), false);
});

test('Memory restores an opened memory detail after switching views', async t => {
  const memory = { settings: { notes: false, messages: false, chat: false, timezone: 'UTC' }, provider: 'none', configured: false, ai_allowed: false, paused: false, conflicts: [], retired: [], jobs: {}, history: { queued: 0, processing: 0 }, stopped: [], last: null, grants: [], items: [{ id: 'memory-1', revision: 1, section: 'ongoing', basis: 'owner', value: 'Existing memory', scope: 'existing scope', updated: '2026-10-30T12:00:00Z' }] };
  const { page } = await libraryWorkspace(t, { width: 1280, height: 800 }, async ({ context }) => {
    await context.route('**/api/v1/library/pages/list*', route => route.fulfill({ json: { items: [], next_offset: null } }));
    await context.route('**/api/v1/library/pages/access', route => route.fulfill({ json: { mode: 'edit', agents: [] } }));
    await context.route('**/api/v1/personal-memory**', route => route.fulfill({ json: memory }));
    await context.route('**/api/v1/personal-memory/*', route => route.fulfill({ json: { history: [{ source: null, updated: '2026-10-30T12:00:00Z', value: 'Existing memory', scope: 'existing scope' }], merged: [], similar: [] } }));
  }, { capabilities: { library_pages: true, personal_context_v1: true } });
  await openLibrary(page);
  await page.locator('.desktop-library .space-grid').waitFor();
  await page.locator('.desktop-library .library-sections button').filter({ hasText: /^Memory$/ }).click();
  await page.locator('.desktop-library input[data-mem-query]').waitFor();
  await page.locator('.desktop-library [data-mem="read"]').first().click();
  await page.locator('.desktop-library [data-mem="edit"]').first().waitFor();
  await page.locator('#sidebar-nav-records').click();
  await page.locator('#sidebar-nav-library').click();
  await page.locator('[data-desktop-library]:not([hidden])').waitFor();
  await page.locator('.desktop-library [data-mem="edit"]').first().waitFor();
  assert.equal(await page.locator('.desktop-library [data-mem="read"]').first().getAttribute('aria-expanded'), 'true');
  assert.equal(await page.locator('.desktop-library .pm-evidence').isVisible(), true);
});

test('Library restores an opened space and its list search after switching views', async t => {
  const space = { id: 'space-1', title: 'Synthetic Space', revision: 2, pinned: false, format: 'blocks', updated_at: '2026-10-30T12:00:00Z', created_at: '2026-10-30T12:00:00Z', viewed_at: null };
  const { page } = await libraryWorkspace(t, { width: 1280, height: 800 }, async ({ context }) => {
    await context.route('**/api/v1/library/pages/list*', route => route.fulfill({ json: { items: [space], next_offset: null } }));
    await context.route('**/api/v1/library/pages/access', route => route.fulfill({ json: { mode: 'edit', agents: [] } }));
    await context.route('**/api/v1/library/pages/read*', route => route.fulfill({ json: { ...space, content: JSON.stringify([{ type: 'text', text: 'Synthetic space body' }]), state_revision: 0, deleted: false, reviewed: false } }));
  }, { capabilities: { library_pages: true } });
  await openLibrary(page);
  await page.locator('.desktop-library .space-grid').waitFor();
  await page.locator('.desktop-library .space-card .space-open').first().click();
  await page.locator('.desktop-library .space-toolbar').waitFor();
  assert.match(await page.locator('.desktop-library .space-toolbar').innerText(), /Synthetic Space/);
  await page.locator('#sidebar-nav-records').click();
  await page.locator('#sidebar-nav-library').click();
  await page.locator('[data-desktop-library]:not([hidden])').waitFor();
  await page.locator('.desktop-library .space-toolbar').waitFor();
  assert.match(await page.locator('.desktop-library .space-toolbar').innerText(), /Synthetic Space/);
  await page.locator('.desktop-library .library-back').first().click();
  await page.locator('.desktop-library .space-grid').waitFor();
  await page.locator('.desktop-library [data-page="find"]').click();
  const search = page.locator('.desktop-library form[data-search] input');
  await search.fill('Synthetic');
  await search.press('Enter');
  await page.waitForTimeout(400);
  await page.locator('#sidebar-nav-records').click();
  await page.locator('#sidebar-nav-library').click();
  await page.locator('[data-desktop-library]:not([hidden])').waitFor();
  const restored = page.locator('.desktop-library form[data-search] input');
  await restored.waitFor();
  assert.equal(await restored.inputValue(), 'Synthetic');
});

test('Mac Library opens a visible cited version above People and keeps source management separate', async t => {
  const { fixture } = await import('../../apps/macos-prototype/tests/helpers/mac-surface.mjs');
  const { chromium, webkit } = require('playwright');
  const { page, errors } = await fixture(t, process.env.TORMIE_TEST_BROWSER === 'webkit' ? webkit : chromium, {
    signedIn: true, native: true, desktop: true, openCapture: false, capabilities: { shared_library: true }
  });
  const person = { id: randomUUID(), type: 'person', role: 'primary', name: 'Lin', qualifier: 'Choir' };
  const quote = 'Lin brought the sheet music to rehearsal.';
  const record = { id: randomUUID(), version: 1, text: 'Friday. ' + quote, captured_at: '2026-11-06T09:00:00Z', assets: [] };
  const entry = {
    id: randomUUID(), revision: 1, type: 'person.observation', entities: [person], occurred_at: record.captured_at,
    evidence_kind: 'observation', summary: 'Lin brought sheet music.', fields: { observation: 'Brought sheet music', event: 'Choir rehearsal' },
    source: { record_id: record.id, version: 1, coordinate: 'original_text', quote }
  };
  await page.route('**/api/shared/library/search', route => route.fulfill({ json: { entities: [person], entries: [entry] } }));
  await page.route('**/api/shared/library/records/' + record.id + '/organization', route => route.fulfill({ json: {
    record_id: record.id, version: 2, organization: { status: 'ready', entries: [] }
  } }));
  await page.route('**/api/shared/records/' + record.id, route => route.fulfill({ json: {
    record: { ...record, version: 2, text: 'A later edit.' }, versions: [{ version: 1, snapshot: record }]
  } }));
  await page.locator('#sidebar-nav-library').click();
  await page.locator('[data-library-action=entry]').click();
  const source = page.locator('[data-library-action=source]');
  await source.focus();
  await source.press('Enter');
  const reader = page.locator('dialog[data-workspace-kind=records]');
  await reader.locator('.ar-library-source').waitFor();
  assert.equal(await reader.locator('[data-record-text]').innerText(), record.text);
  assert.equal(await reader.locator('.ar-library-source').innerText(), quote);
  await page.keyboard.press('Escape');
  await reader.waitFor({ state: 'detached' });
  assert.ok(await source.evaluate(node => node === document.activeElement));
  await page.getByRole('heading', {name:'Lin (Choir)'}).waitFor();
  await screenshot(page,'person-entry');
  await page.locator('[data-library-action=record]').click();
  await page.locator('.library-panel').filter({hasText:/version 2/i}).waitFor();
  assert.equal(await page.locator('[data-library-action=exclude]').count(), 0);
  await page.locator('[data-library-action=back]').click();
  await page.locator('[data-library-action=back]').click();
  await page.locator('[data-library-action=source]').click();
  await reader.locator('.ar-library-source').waitFor();
  assert.deepEqual(errors, []);
});
