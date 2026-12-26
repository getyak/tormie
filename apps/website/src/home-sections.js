import { buildCreativePackage, creativeCaptions, photoScenes } from './creative-package.mjs';

function initPhotoViewer(essay) {
  const dialog = essay.querySelector('dialog');
  if (!dialog.showModal) return; // Each photograph is also a direct link.

  const photos = document.querySelectorAll('.home-hero a[data-scene], .essay a[data-scene]');
  const image = dialog.querySelector('img');
  let current = 0;
  function show(index) {
    current = (index + creativeCaptions.length) % creativeCaptions.length;
    const caption = creativeCaptions[current];
    image.src = photoScenes[caption.scene].src;
    image.alt = photoScenes[caption.scene].alt;
    dialog.querySelector('h3').textContent = caption.title;
    dialog.querySelector('p').textContent = caption.text;
  }

  photos.forEach(link => {
    const index = creativeCaptions.findIndex(item => item.scene === link.dataset.scene);
    if (index < 0) return;
    link.setAttribute('aria-haspopup', 'dialog');
    link.addEventListener('click', event => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      show(index);
      dialog.showModal();
    });
  });
  dialog.querySelector('[data-prev]').addEventListener('click', () => show(current - 1));
  dialog.querySelector('[data-next]').addEventListener('click', () => show(current + 1));
  dialog.addEventListener('keydown', event => {
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      show(current + (event.key === 'ArrowLeft' ? -1 : 1));
    }
  });
  dialog.addEventListener('click', event => {
    if (event.target === dialog) dialog.close();
  });
}

async function embedPhoto([scene, photo]) {
  const response = await fetch(photo.src, { cache: 'force-cache', signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error('Photo unavailable');
  const blob = await response.blob();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve([scene, reader.result]);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

function initGalleryDownload(essay) {
  const save = essay.querySelector('.essay-save');
  const label = save.querySelector('span');
  const idleLabel = label.textContent;
  const status = essay.querySelector('.essay-status');
  save.hidden = false;
  save.addEventListener('click', async () => {
    save.disabled = true;
    status.textContent = '';
    label.textContent = 'Preparing…';
    try {
      const entries = await Promise.all(Object.entries(photoScenes).map(embedPhoto));
      const { html } = buildCreativePackage(undefined, undefined, Object.fromEntries(entries));
      const link = document.createElement('a');
      link.download = 'slow-mornings.html';
      link.href = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 60000);
    } catch {
      status.textContent = 'Couldn’t prepare the gallery. Please check your connection and try again.';
    } finally {
      label.textContent = idleLabel;
      save.disabled = false;
    }
  });
}

function initDeviceTour() {
  const list = document.querySelector('.tour-tabs');
  const tabs = [...list.querySelectorAll('[role="tab"]')];
  function select(index) {
    const next = tabs[(index + tabs.length) % tabs.length];
    for (const tab of tabs) {
      const active = tab === next;
      tab.setAttribute('aria-selected', String(active));
      tab.tabIndex = active ? 0 : -1;
      document.getElementById(tab.getAttribute('aria-controls')).hidden = !active;
    }
    next.focus({ preventScroll: true });
  }
  tabs.forEach((tab, index) => {
    tab.addEventListener('click', () => select(index));
    tab.addEventListener('keydown', event => {
      const targets = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: tabs.length - 1 };
      if (!Object.hasOwn(targets, event.key)) return;
      event.preventDefault();
      select(targets[event.key]);
    });
  });
  list.hidden = false;
}

export function initSections() {
  const essay = document.getElementById('how-it-works');
  initGalleryDownload(essay);
  initPhotoViewer(essay);
  initDeviceTour();
}
