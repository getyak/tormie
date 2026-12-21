import {publicAsset} from './shell-styles.mjs';
// Presentation only. The small existing brand pose never gates startup.
const escape = value => String(value).replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);

// Actions are fixed application markup; status text is always escaped.
export function openingScreen(status, actions = '', { failed = false } = {}) {
  return `<main class="tormie-opening" aria-labelledby="opening-title"><img class="opening-companion" src="${publicAsset('/design/assets/tormie/opening.webp')}" width="144" height="144" alt="" aria-hidden="true"><h1 id="opening-title" class="opening-title">Tormie</h1><p class="opening-status" ${failed ? 'role="alert"' : 'data-sign-in-status role="status"'}>${escape(status)}</p><div class="opening-actions">${actions}</div></main>`;
}
