import { createSampleAPI } from './sample-api.mjs';

const params = new URLSearchParams(location.search);
const key = params.get('story') === '1' ? 'essay' : params.get('case') || 'walk';
const api = createSampleAPI(key, { origin: location.origin });
// Install before importing the real client. Every API call ends here, including
// unsupported operations. Never fall back to a private or public network API.
window.fetch = api.fetch;
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !document.querySelector('dialog[open]')) parent.postMessage({ type: 'tormie:sample-escape' }, location.origin);
});
if (params.get('story') === '1') {
  await import('./story.js').then(module => module.mountStory(params));
} else if (params.get('platform') === 'mac') {
  await import('./mac.js').then(module => module.mountMacPreview(key));
} else {
  await import('./web.css');
  await import('../../../web/companion.js');
  await import('../../../web/workspace.mjs');
  const banner = document.createElement('div');
  banner.id = 'sample-banner';
  banner.textContent = 'Interactive example · synthetic notes · scripted replies · resets on reload';
  document.body.prepend(banner);
  const preference = document.querySelector('#askAfterSave');
  if (preference) { preference.checked = false; preference.closest('label').lastChild.textContent = ' Scripted reply after saving'; }
  parent.postMessage({ type: 'tormie:sample-ready' }, location.origin);
}
