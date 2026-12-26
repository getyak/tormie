'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { workspace } = require('./helpers/workspace.cjs');

async function sharedDesktop(t, options = {}) {
  const f = await workspace(t, { count: 3, viewport: { width: 1318, height: 900 }, timezoneId: 'America/Los_Angeles', ...options });
  await f.context.route('**/api/v1/config', route => route.fulfill({ json: { auth: { providers: { email: true }, identity_policy: 'email-scoped-v1' }, capabilities: { desktop_application: true, shared_workspace: true, record_tags: true, record_trash: true, ai: false } } }));
  await f.context.route('**/api/v1/conversation-agents', route => route.fulfill({ json: { agents: [{ id: 'tormie', name: 'Tormie', location: 'cloud', status: 'online' }] } }));
  await f.context.route('**/api/v1/record-work?*', route => route.fulfill({ json: { work: [] } }));
  return f;
}

async function openSharedDesktop(f) {
  await f.page.reload();
  await f.page.locator('[data-desktop-application]').waitFor({ timeout: 8000 });
  await f.page.locator('[data-desktop-feed] [data-record]').first().waitFor();
}

const accountGeometry = page => page.evaluate(() => {
  const sidebar = document.querySelector('.sidebar');
  const footer = document.querySelector('.sidebar-bottom');
  const row = document.querySelector('#accountButton');
  const copy = row.querySelector('.account-row-copy');
  const strong = row.querySelector('strong');
  const status = row.querySelector('.account-row-status');
  const support = document.querySelector('[data-web-support]');
  const rect = node => { const box = node.getBoundingClientRect(); return { left: box.left, top: box.top, right: box.right, bottom: box.bottom, width: box.width, height: box.height }; };
  const contained = (child, parent) => child.left >= parent.left - 1 && child.right <= parent.right + 1 && child.top >= parent.top - 1 && child.bottom <= parent.bottom + 1;
  const visibility = node => { const style = getComputedStyle(node); return style.display !== 'none' && style.visibility !== 'hidden' && node.getBoundingClientRect().width > 0; };
  const metrics = { sidebar: rect(sidebar), footer: rect(footer), row: rect(row), copy: rect(copy), strong: rect(strong), status: rect(status), support: rect(support) };
  return {
    metrics,
    sidebarWidth: metrics.sidebar.width,
    footerOverflow: footer.scrollWidth <= footer.clientWidth + 1,
    footerInsideSidebar: contained(rect(footer), rect(sidebar)),
    nameOwnsLine: metrics.strong.width >= metrics.copy.width - 1,
    nameOverflows: strong.scrollWidth > strong.clientWidth,
    nameInsideCopy: contained(metrics.strong, metrics.copy),
    statusBelowName: metrics.status.top >= metrics.strong.bottom - 1,
    statusInsideCopy: contained(metrics.status, metrics.copy),
    statusVisible: visibility(status) && contained(metrics.status, rect(footer)),
    supportVisible: support && visibility(support) && contained(metrics.support, rect(sidebar)),
    supportLabel: support ? support.getAttribute('aria-label') : null,
    nameTitle: strong.getAttribute('title'),
    nameText: strong.textContent,
    statusText: status.textContent,
    statusTitle: status.getAttribute('title'),
    statusClipped: status.scrollWidth > status.clientWidth + 1 || status.scrollHeight > status.clientHeight + 1,
    docOverflow: document.documentElement.scrollWidth > innerWidth + 1,
  };
});

test('shared desktop prioritizes long account identity while keeping status, failure states and Help discoverable at 1318px, 390px and zoom', async t => {
  const f = await sharedDesktop(t);
  const email = 'desktop-audit-long-synthetic-account-name@example.invalid';
  f.user.email = email;
  f.records[0].captured_at = '2026-10-31T00:15:18Z';
  f.records[1].captured_at = '2026-10-29T07:00:07Z';
  f.records[2].captured_at = 'not-a-real-timestamp';
  await openSharedDesktop(f);

  const desktop = await accountGeometry(f.page);
  assert.equal(desktop.sidebarWidth, 252, 'Web keeps the 252px desktop sidebar');
  assert.equal(desktop.docOverflow, false);
  assert.equal(desktop.footerOverflow, true);
  assert.equal(desktop.footerInsideSidebar, true);
  assert.equal(desktop.nameText, 'desktop-audit-long-synthetic-account-name');
  assert.equal(desktop.nameTitle, email, 'the complete email stays available as the name title');
  assert.equal(desktop.nameOwnsLine, true, 'identity receives the full copy width instead of competing with Signed in');
  assert.equal(desktop.nameOverflows, true, 'a long name truncates with ellipsis instead of widening the sidebar');
  assert.equal(desktop.nameInsideCopy, true);
  assert.equal(desktop.statusBelowName, true);
  assert.equal(desktop.statusInsideCopy, true);
  assert.equal(desktop.statusVisible, true);
  assert.equal(desktop.statusText, 'Signed in');
  assert.equal(desktop.supportVisible, true);
  assert.equal(desktop.supportLabel, 'Help & support');
  assert.equal(desktop.statusClipped, false);

  // Mac reports loading, offline and review states through this same node.
  await f.page.locator('#accountButton .account-row-status').evaluate(node => {
    const label = 'Loading 1,234 of 9,999 notes';
    node.textContent = label;
    node.title = label;
  });
  const failure = await accountGeometry(f.page);
  assert.equal(failure.metrics.status.height > 0, true);
  assert.equal(failure.statusText, 'Loading 1,234 of 9,999 notes');
  assert.equal(failure.statusTitle, 'Loading 1,234 of 9,999 notes');
  assert.equal(failure.statusVisible, true, 'a long failure status stays inside the footer');
  assert.equal(failure.statusClipped, false, 'failure copy remains fully readable');
  assert.equal(failure.supportVisible, true, 'Help stays discoverable beside a failure state');
  assert.equal(failure.footerOverflow, true);
  assert.equal(failure.footerInsideSidebar, true);
  assert.equal(failure.docOverflow, false);

  const times = await f.page.evaluate(ids => ids.map(id => {
    const node = document.querySelector('[data-record="' + id + '"] .card-record-time');
    return node ? { text: node.textContent, datetime: node.getAttribute('datetime'), title: node.getAttribute('title') } : null;
  }), f.records.map(record => record.id));
  assert.deepEqual(times[0], { text: '2026-10-30 17:15', datetime: '2026-10-31T00:15:18Z', title: 'Version 1' });
  assert.deepEqual(times[1], { text: '2026-10-29 00:00', datetime: '2026-10-29T07:00:07Z', title: 'Version 1' });
  assert.equal(times[2].text, 'Time unavailable', 'invalid timestamps are explicit inside the card');
  assert.equal(times[2].datetime, 'not-a-real-timestamp');
  assert.match(times[0].datetime, /:15:18Z$/, 'the exact second stays accessible through datetime');

  await f.page.setViewportSize({ width: 390, height: 844 });
  await f.page.waitForTimeout(150);
  await f.page.locator('[data-sidebar-state="closed"]').waitFor();
  await f.page.locator('#application > .desktop-app-titlebar #sidebar-toggle').click();
  await f.page.locator('[data-sidebar-state="open"]').waitFor();
  const drawer = await accountGeometry(f.page);
  assert.equal(drawer.docOverflow, false, '390px drawer does not widen the document');
  assert.equal(drawer.metrics.sidebar.right <= 390, true);
  assert.equal(drawer.footerOverflow, true);
  assert.equal(drawer.footerInsideSidebar, true);
  assert.equal(drawer.nameOwnsLine, true);
  assert.equal(drawer.statusBelowName, true);
  assert.equal(drawer.statusVisible, true);
  assert.equal(drawer.supportVisible, true);
  assert.equal(drawer.supportLabel, 'Help & support');
  const cardFit = await f.page.evaluate(() => [...document.querySelectorAll('[data-desktop-feed] .note-card')].every(card => {
    const box = card.getBoundingClientRect();
    return box.left >= 0 && box.right <= innerWidth + 1 && card.scrollWidth <= card.clientWidth + 1;
  }));
  assert.equal(cardFit, true, 'long card content stays inside the 390px feed');

  await f.page.setViewportSize({ width: 659, height: 450 });
  await f.page.waitForTimeout(200);
  const zoomed = await accountGeometry(f.page);
  assert.equal(zoomed.docOverflow, false, '200% browser zoom equivalent does not overflow horizontally');
  assert.equal(zoomed.footerOverflow, true);
  assert.equal(zoomed.footerInsideSidebar, true);
  assert.equal(zoomed.nameOwnsLine, true);
  assert.equal(zoomed.statusVisible, true);
  assert.equal(zoomed.supportVisible, true);

  await f.page.setViewportSize({ width: 1318, height: 900 });
  await f.page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
  const textZoom = await accountGeometry(f.page);
  assert.equal(textZoom.docOverflow, false);
  assert.equal(textZoom.nameOwnsLine, true);
  assert.equal(textZoom.statusVisible, true);
  assert.equal(textZoom.supportVisible, true);
});

test('every shared desktopCard state fits a 390px reading surface with minute timestamps and exact time metadata', async t => {
  const f = await sharedDesktop(t, { count: 1, viewport: { width: 390, height: 844 } });
  await openSharedDesktop(f);
  const rendered = await f.page.evaluate(async () => {
    const { desktopCard } = await import('/desktop-view.mjs');
    const section = document.createElement('section');
    section.id = 'synthetic-card-states';
    section.className = 'agent-note-surface';
    section.style.cssText = 'position:fixed;inset:0;z-index:9999;background:var(--paper);overflow-y:auto;overflow-x:hidden;padding:12px;box-sizing:border-box;';
    const longText = 'Synthetic long paragraph with an unbroken token: ' + 'SyntheticLongToken'.repeat(36) + ' end.';
    section.innerHTML = [
      desktopCard({
        id: 'state-default', timestamp: '2026-10-31T00:15:18Z', label: 'Default state note',
        badges: '<span class="record-pinned" role="img" aria-label="Pinned">Pinned</span>',
        actions: '<button type="button" aria-label="Share card">S</button><button type="button" aria-label="Note actions">•••</button>',
        writing: '<p>' + longText + '</p>',
        attachments: '<div class="record-media"><button type="button" class="record-file-open"><span class="record-file-name">Synthetic original attachment with a very long filename that should stay inside the card.png</span></button></div>',
        details: '<p class="state-details">Synthetic details</p>',
      }),
      desktopCard({
        id: 'state-photo', timestamp: '2026-10-31T00:16:00Z', photoFirst: true, photoCopyLength: 'short',
        writing: '<p>Short caption.</p>', attachments: '<div class="record-media"><button type="button">Synthetic photo</button></div>',
      }),
      desktopCard({
        id: 'state-edit', classes: 'is-editing', timestamp: '2026-10-31T00:17:00Z',
        editor: '<div class="inline-editor"><textarea aria-label="Edit note">Synthetic inline edit</textarea></div>',
        attachments: '<div class="record-media"><button type="button">Saved original</button></div>',
        actions: '<button type="button">Hidden action</button>',
      }),
      desktopCard({ id: 'state-invalid', timestamp: 'not-a-real-timestamp', label: 'Invalid timestamp note', writing: '<p>Invalid timestamp content.</p>' }),
      desktopCard({ id: 'state-missing', label: 'Missing timestamp note', writing: '<p>Missing timestamp content.</p>' }),
      desktopCard({ heading: '<span class="agent-note-label">Proposal</span>', label: 'Agent proposal', writing: '<p>Proposal content.</p>', details: '<button type="button">Allow</button>' }),
      desktopCard({ id: 'state-unsent', timestamp: '', stampLabel: 'Unsent edit', stampTitle: 'Edit kept on this device', label: 'Unsent edit', writing: '<p>Unsent edit content.</p>' }),
    ].join('');
    document.body.append(section);
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const box = card => { const rect = card.getBoundingClientRect(); return { left: rect.left, right: rect.right, width: rect.width, scrollWidth: card.scrollWidth, clientWidth: card.clientWidth }; };
    const cards = [...section.querySelectorAll('.note-card')].map(card => {
      const time = card.querySelector('.card-record-time');
      const body = card.querySelector('.record-body');
      const style = getComputedStyle(card);
      return {
        id: card.dataset.record || null,
        aria: card.getAttribute('aria-label'),
        tabindex: card.getAttribute('tabindex'),
        time: time ? { text: time.textContent, datetime: time.getAttribute('datetime'), title: time.getAttribute('title') } : null,
        heading: card.querySelector('.agent-note-label')?.textContent || null,
        firstBodyChild: body?.firstElementChild?.className || null,
        hasEditor: !!card.querySelector('.inline-editor'),
        mediaLabel: card.querySelector('.record-media')?.getAttribute('aria-label') || null,
        actionsVisibility: card.querySelector('.record-actions') ? getComputedStyle(card.querySelector('.record-actions')).visibility : null,
        fits: box(card).left >= 0 && box(card).right <= innerWidth + 1 && card.scrollWidth <= card.clientWidth + 1,
        bodyFits: !body || body.scrollWidth <= body.clientWidth + 1,
      };
    });
    return { sectionOverflow: section.scrollWidth > section.clientWidth + 1, docOverflow: document.documentElement.scrollWidth > innerWidth + 1, cards };
  });
  assert.equal(rendered.sectionOverflow, false);
  assert.equal(rendered.docOverflow, false);
  for (const card of rendered.cards) {
    assert.equal(card.fits, true, (card.id || card.aria) + ' stays inside the 390px surface');
    assert.equal(card.bodyFits, true, (card.id || card.aria) + ' body does not overflow');
  }
  const [standard, photo, editing, invalid, missing, proposal, unsent] = rendered.cards;
  assert.deepEqual(standard.time, { text: '2026-10-30 17:15', datetime: '2026-10-31T00:15:18Z', title: '2026-10-30 17:15:18' });
  assert.equal(standard.tabindex, '0');
  assert.equal(standard.aria, 'Default state note');
  assert.equal(photo.firstBodyChild, 'record-media', 'a short photo caption lets the image lead');
  assert.deepEqual(photo.time, { text: '2026-10-30 17:16', datetime: '2026-10-31T00:16:00Z', title: '2026-10-30 17:16:00' });
  assert.equal(editing.hasEditor, true);
  assert.equal(editing.mediaLabel, 'Saved attachments');
  assert.equal(editing.actionsVisibility, 'hidden');
  assert.equal(invalid.time.text, 'Time unavailable');
  assert.equal(invalid.time.title, 'Time unavailable');
  assert.equal(missing.time.text, 'Time unavailable');
  assert.equal(missing.time.datetime, '');
  assert.equal(missing.time.title, 'Time unavailable');
  assert.equal(proposal.time, null, 'an Agent proposal heading does not pretend to be a capture time');
  assert.equal(proposal.tabindex, null, 'an Agent proposal stays out of feed navigation');
  assert.equal(proposal.heading, 'Proposal');
  assert.deepEqual(unsent.time, { text: 'Unsent edit', datetime: '', title: 'Edit kept on this device' });
});
