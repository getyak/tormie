import { createSampleAPI } from './sample-api.mjs';
import { examples } from './examples.mjs';

const params = new URLSearchParams(location.search);
const story = params.get('story') === '1';
const requested = params.get('case');
const key = story ? 'essay' : Object.hasOwn(examples, requested) ? requested : 'walk';
const api = createSampleAPI(key, { origin: location.origin, story });
// Install before importing the real client. Every API call ends here, including
// unsupported operations. Never fall back to a private or public network API.
window.fetch = api.fetch;
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !document.querySelector('dialog[open]')) parent.postMessage({ type: 'tormie:sample-escape' }, location.origin);
});
if (story) {
  await import('./story.js').then(module => module.mountStory(params));
} else if (params.get('platform') === 'mac') {
  await import('./mac.js').then(module => module.mountMacPreview(key));
} else {
  await import('./web.css');
  await import('../../../web/companion.js');
  const { openWorkspace } = await import('../../../web/workspace.mjs');
  await openWorkspace();
  const banner = document.getElementById('sample-banner') || document.createElement('div');
  banner.id = 'sample-banner';
  banner.innerHTML = '<a href="/">Tormie home</a><span>Sample notes · Scripted replies · Resets on reload</span><button type="button">Try a question</button>';
  document.body.prepend(banner);

  // Leave the question as an editable draft. Even the local demo waits for Send.
  function suggestQuestion() {
    const input = document.getElementById('chatInput');
    if (!input) return;
    if (document.getElementById('conversationPane').hidden) document.getElementById('sidebar-nav-conversation')?.click();
    if (!input.value) {
      input.value = examples[key].prompt;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }
    input.focus({ preventScroll: true });
  }
  banner.querySelector('button').addEventListener('click', suggestQuestion);
  if (key === 'essay') suggestQuestion();
  const preference = document.querySelector('#askAfterSave');
  if (preference) { preference.checked = false; preference.closest('label').lastChild.textContent = ' Scripted reply after saving'; }
  parent.postMessage({ type: 'tormie:sample-ready' }, location.origin);
}
