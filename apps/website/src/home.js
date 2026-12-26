import './web-entry.js';
import './access.js';
import { initSections } from './home-sections.js';
import { creativeSources } from './creative-package.mjs';

function initNavigation() {
  const header = document.querySelector('.header');
  const button = header.querySelector('.nav-toggle');
  const setOpen = open => {
    button.setAttribute('aria-expanded', String(open));
    header.classList.toggle('menu-open', open);
  };
  button.hidden = false;
  button.addEventListener('click', () => setOpen(!header.classList.contains('menu-open')));
  document.addEventListener('click', event => {
    if (!header.contains(event.target) || event.target.closest('a')) setOpen(false);
  });
  header.addEventListener('focusout', event => {
    if (!header.contains(event.relatedTarget)) setOpen(false);
  });
  header.addEventListener('keydown', event => {
    if (event.key === 'Escape' && header.classList.contains('menu-open')) {
      setOpen(false);
      button.focus();
    }
  });
}

// The two follow-ups change the plan and its explanation independently.
// The gallery below always presents the full fictional photo essay.
function initChat() {
  const chat = document.querySelector('#sample-chat');
  const question = chat.querySelector('[data-question]');
  const answer = chat.querySelector('[data-answer]');
  const initial = { question: question.textContent, answer: answer.textContent };
  const reset = chat.querySelector('[data-reset]');
  const sources = chat.querySelector('[data-sources]');
  const dialog = document.querySelector('#originals');
  const actions = chat.querySelector('.followups');
  const [revise, explain] = actions.querySelectorAll('button');
  const middle = chat.querySelector('[data-scene="cafe"]');
  let short = false;
  let why = false;

  for (const note of creativeSources) {
    const article = document.createElement('article');
    const title = document.createElement('h3');
    const meta = document.createElement('small');
    const text = document.createElement('p');
    title.textContent = note.title;
    meta.textContent = note.date + ' · Version ' + note.version;
    text.textContent = note.text;
    article.append(meta, title, text);
    dialog.querySelector('[data-originals]').append(article);
  }
  sources.addEventListener('click', () => dialog.showModal());
  dialog.addEventListener('click', event => {
    if (event.target !== dialog) return;
    const box = dialog.getBoundingClientRect();
    if (event.clientX < box.left || event.clientX > box.right ||
        event.clientY < box.top || event.clientY > box.bottom) dialog.close();
  });
  dialog.addEventListener('close', () => sources.focus({ preventScroll: true }));

  function render(prompt) {
    question.textContent = prompt;
    if (why) {
      answer.textContent = short
        ? 'You wanted a small weekend project. The doorway and the river were the first and last things you noticed. Two photos give you a beginning and an end.'
        : 'Your walk already had three scenes. They fit the rule you set for personal projects: three photos, on your phone, in one morning.';
    } else {
      answer.textContent = short
        ? 'Give it ten minutes. Take one photo of the doorway and one by the river. Skip the café this time.'
        : initial.answer;
    }
    middle.hidden = short;
    revise.querySelector('span').textContent = short ? 'Bring back the café' : 'Make it shorter';
    explain.querySelector('span').textContent = why ? 'Show the plan' : 'Why these places?';
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
      chat.querySelector('.exchange').animate(
        [{ opacity: 0.5, transform: 'translateY(4px)' }, { opacity: 1, transform: 'none' }],
        { duration: 180, easing: 'ease-out' },
      );
    }
  }
  revise.addEventListener('click', () => {
    short = !short;
    why = false;
    render(revise.textContent.trim());
  });
  explain.addEventListener('click', () => {
    why = !why;
    render(explain.textContent.trim());
  });
  reset.addEventListener('click', () => {
    short = why = false;
    render(initial.question);
  });
  reset.hidden = sources.hidden = actions.hidden = false;
}

initNavigation();
initChat();
initSections();
document.querySelector('#year').textContent = String(new Date().getFullYear());
