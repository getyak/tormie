'use strict';
// Cache only the public application shell; authenticated responses stay on the network.
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {});

const startup = document.getElementById('startup-screen');
// An aborted stylesheet can expose an empty sheet, so a sheet alone is not proof it loaded.
function styleReady(sheet) {
  if (!sheet) return false;
  try { return sheet.cssRules.length > 0; } catch { return false; }
}
async function loadOpeningStyles() {
  const links = [...document.querySelectorAll('link[data-opening-style]')];
  await Promise.all(links.map(link => new Promise((resolve, reject) => {
    const failed = () => reject(new Error('Startup styles did not load.'));
    if (link.dataset.startupFailed) return failed();
    if (styleReady(link.sheet)) return resolve();
    link.addEventListener('load', () => styleReady(link.sheet) ? resolve() : failed(), { once: true });
    link.addEventListener('error', failed, { once: true });
  })));
  for (const link of links) link.media = 'all';
}

// Feature styles apply once loaded and never gate the module or the opening screen.
// A failed optional link is removed so its feature can request it again on demand.
function applyOptionalStyles() {
  for (const link of document.querySelectorAll('link[data-opening-optional]')) {
    const promote = () => { if (styleReady(link.sheet)) link.media = 'all'; else link.remove(); };
    if (link.dataset.startupFailed) { link.remove(); continue; }
    if (styleReady(link.sheet)) { promote(); continue; }
    link.addEventListener('load', promote, { once: true });
    link.addEventListener('error', () => link.remove(), { once: true });
  }
}

async function startWorkspace() {
  await loadOpeningStyles();
  const workspace = import('./workspace.mjs');
  applyOptionalStyles();
  await workspace;
}

function showStartupFailure() {
  if (!startup.isConnected) document.body.replaceChildren(startup);
  const status = startup.querySelector('[data-startup-status]');
  if (status.dataset.failed) return;
  status.textContent = 'Tormie could not load. Try opening it again.';
  status.dataset.failed = 'true';
  startup.querySelector('[data-startup-retry]').hidden = false;
}
startWorkspace().catch(showStartupFailure);
