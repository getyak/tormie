'use strict';
// Cache only the public application shell; authenticated responses stay on the network.
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {});

const startup = document.getElementById('startup-screen');
async function loadOpeningStyles() {
  const links = [...document.querySelectorAll('link[data-opening-style]')];
  await Promise.all(links.map(link => new Promise((resolve, reject) => {
    const failed = () => reject(new Error('Startup styles did not load.'));
    if (link.dataset.startupFailed) failed();
    else if (link.sheet) resolve();
    else {
      link.addEventListener('load', resolve, { once: true });
      link.addEventListener('error', failed, { once: true });
    }
  })));
  for (const link of links) link.media = 'all';
}

async function startWorkspace() {
  await loadOpeningStyles();
  if (new URLSearchParams(location.search).get('demo') === '1') {
    await import('./workspace-motion.mjs');
    const demo = document.getElementById('startup-demo');
    document.body.replaceChildren(demo.content);
    document.body.className = 'demo-ready';
    const script = document.createElement('script');
    script.src = './app.js';
    script.onerror = showStartupFailure;
    document.body.append(script);
  } else {
    await import('./workspace.mjs');
  }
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
