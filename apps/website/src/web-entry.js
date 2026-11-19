import './web-entry.css';

const entry = document.querySelector('[data-web-entry]');
const localPreview = import.meta.env.DEV && entry && location.hostname === '127.0.0.1'
  && new URL(entry.href).hostname === '127.0.0.1';
if (entry && (location.origin === 'https://tormie.com' || localPreview)) {
  const label = entry.querySelector('[data-web-entry-label]');
  const dot = entry.querySelector('.web-entry-dot');
  let latest = 0;
  async function refreshStatus() {
    const serial = ++latest;
    let signedIn;
    try {
      const response = await fetch(new URL('/api/v1/auth/web-status', entry.href), {
        credentials: 'include',
        cache: 'no-store',
        signal: AbortSignal.timeout(3500),
      });
      if (response.ok) signedIn = (await response.json()).signed_in;
    } catch {
      // The link still works when the status check is unavailable.
    }
    if (serial !== latest) return;
    label.textContent = signedIn === true ? 'Workspace' : signedIn === false ? 'Sign in to Web' : 'Open Web';
    dot.hidden = signedIn !== true;
    if (signedIn === true) entry.setAttribute('aria-label', 'Signed in · Open workspace');
    else entry.removeAttribute('aria-label');
  }

  void refreshStatus();
  window.addEventListener('pageshow', event => { if (event.persisted) void refreshStatus(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) void refreshStatus(); });
}
