'use strict';
// Cache only the public application shell; authenticated API responses are never
// intercepted. Offline identity and queued content require reauthentication.
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {});
// Synthetic records are available only through the deliberate demo entry point.
async function startWorkspace() {
  await import('./workspace-motion.mjs');
if (new URLSearchParams(location.search).get('demo') === '1') {
  document.body.classList.replace('booting', 'demo-ready');
  const script = document.createElement('script');
  script.src = './app.js';
  document.body.append(script);
} else {
  document.body.replaceChildren();
  document.body.className = 'connected-app';
  import('./workspace.mjs').catch(() => {
    const message = document.createElement('p');
    message.className = 'boot-error';
    message.textContent = 'Tormie could not open. Reload this page to try again.';
    document.body.append(message);
  });
}

}
startWorkspace().catch(() => {
  document.body.classList.remove('booting');
  const message = document.createElement('p');
  message.className = 'boot-error';
  message.textContent = 'Tormie could not open. Reload this page to try again.';
  document.body.replaceChildren(message);
});
