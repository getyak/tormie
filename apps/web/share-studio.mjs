import { SHARE_STYLES, SHARE_FORMATS, cardSettings, layoutCards, documentText, shareMetadata, shareTemplate, defaultShareStyle, shareJourney, shareFooterLayout, shareDisplayName, shareTagFont } from './share-core.mjs';

const fontLoads = new Map(), readyFonts = new Set();
const templateReady = style => (style.fonts || []).every(font => readyFonts.has(font.name));
export async function prepareShareTemplate(styleID, font = 'theme') {
  const style = shareTemplate(styleID, font);
  await Promise.all((style?.fonts || []).map(font => {
    if (readyFonts.has(font.name)) return;
    if (!fontLoads.has(font.name)) {
      const promise = new FontFace(font.name, `url("${font.asset}")`).load().then(face => {
        window.document.fonts.add(face); readyFonts.add(font.name);
      }).catch(error => { fontLoads.delete(font.name); throw error; });
      fontLoads.set(font.name, promise);
    }
    return fontLoads.get(font.name);
  }));
}
export function renderCard(canvas, document, options, pages, index) {
  const page = pages[index];
  if (!page) throw new Error('Choose a card page to export.');
  const g = page.geometry || cardSettings(options, document), { style } = g;
  canvas.width = g.width; canvas.height = g.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Image rendering is unavailable in this browser.');
  ctx.fillStyle = style.paper; ctx.fillRect(0, 0, g.width, g.height);
  for (const image of page.images || []) ctx.drawImage(image.bitmap, image.x, image.y, image.width, image.height);
  if (style.margin) { ctx.fillStyle = '#cad4c5'; ctx.fillRect(104, page.lines[0]?.y ?? g.top, 3, 72); }
  ctx.textBaseline = 'top'; ctx.font = '500 28px -apple-system, BlinkMacSystemFont, sans-serif';
  ctx.fillStyle = style.accent;
  const textX = g.alignment === 'center' ? g.left + g.contentWidth / 2 : g.alignment === 'right' ? g.left + g.contentWidth : g.left;
  ctx.textAlign = g.alignment;
  for (const label of page.labels) ctx.fillText(label.text, textX, label.y);
  ctx.font = g.font; ctx.fillStyle = style.ink;
  for (const line of page.lines) {
    if (style.marker && line.text.trim()) {
      ctx.fillStyle = style.marker;
      const lineWidth = ctx.measureText(line.text).width;
      const markerX = g.alignment === 'center' ? textX - lineWidth / 2 : g.alignment === 'right' ? textX - lineWidth : textX;
      ctx.fillRect(markerX - 4, line.y + g.fontSize * .22, ctx.measureText(line.text).width + 8, g.fontSize * 1.13);
      ctx.fillStyle = style.ink;
    }
    ctx.fillText(line.text, textX, line.y + Math.ceil(g.fontSize * .12));
  }
  ctx.font = shareTagFont(g);
  ctx.textAlign = 'left';
  for (const tag of page.tags || []) {
    ctx.fillStyle = style.accent;
    if (style.id === 'typewriter' || style.id === 'editorial') {
      ctx.globalAlpha = .55;
      ctx.fillRect(tag.x, tag.y + 4, 2, tag.height - 8);
    } else {
      ctx.globalAlpha = .15;
      ctx.beginPath();
      ctx.roundRect(tag.x, tag.y, tag.width, tag.height, Math.min(20, tag.height / 2));
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    for (const [line, words] of tag.lines.entries()) ctx.fillText(words, tag.x + tag.pad, tag.y + 9 + line * tag.leading);
  }
  const metadata = shareMetadata(document, options), composition = shareFooterLayout(style.id);
  const journey = document.kind === 'note' ? shareJourney(options.journeyStats, options) : '';
  const name = options.showsName ? shareDisplayName(options.displayName) : '';
  const rows = [metadata, name, journey].filter(Boolean);
  const footerY = g.height - g.footerHeight + 48;
  const centered = composition === 'center', x = centered ? 540 : g.left;
  ctx.fillStyle = style.accent;
  if ((rows.length || options.showsSignature !== false) && ['editorial', 'journal', 'typewriter'].includes(style.id)) {
    ctx.globalAlpha = .3; ctx.fillRect(centered ? 510 : g.left, footerY - 22, centered ? 60 : g.contentWidth, 1); ctx.globalAlpha = 1;
  }
  ctx.textAlign = centered ? 'center' : 'left';
  rows.forEach((row, i) => {
    ctx.font = row === name ? g.font.replace(/^\d+px/, '28px') : style.id === 'typewriter' ? '24px Menlo, monospace' : '24px -apple-system, BlinkMacSystemFont, sans-serif';
    // User-entered names and all combinations must fit the card measure.
    let size = row === name ? 28 : 24;
    const maxWidth = composition === 'split' ? g.contentWidth - 150 : g.contentWidth;
    const width = ctx.measureText(row).width;
    if (width > maxWidth) { size *= maxWidth / width; ctx.font = ctx.font.replace(/[\d.]+px/, `${size}px`); }
    ctx.fillText(row, x, footerY + i * 42);
  });
  if (options.showsSignature !== false) {
    ctx.font = style.cursive || style.serif ? g.font.replace(/^\d+px/, '26px') : '400 24px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.textAlign = centered ? 'center' : composition === 'split' ? 'right' : 'left';
    ctx.fillText('Tormie', composition === 'split' ? g.left + g.contentWidth : x, composition === 'split' ? footerY : footerY + rows.length * 42);
  }
  if (pages.length > 1) {
    ctx.font = '23px -apple-system, BlinkMacSystemFont, sans-serif'; ctx.textAlign = 'right';
    ctx.fillText(`${index + 1} / ${pages.length}`, g.left + g.contentWidth, g.height - 40);
  }
  ctx.textAlign = 'left';
}

export async function readShareImage(asset, { signal, url, headers = {} } = {}) {
  const limit = 8 * 1024 * 1024;
  if (asset.size > limit) throw new Error('A photo is too large to prepare.');
  const response = await fetch(url || '/api/v1/assets/' + encodeURIComponent(asset.id), { credentials: 'same-origin', cache: 'no-store', redirect: 'error', headers, signal });
  if (!response.ok || !response.headers.get('content-type')?.startsWith('image/')) throw new Error('A photo could not be loaded.');
  if (Number(response.headers.get('content-length')) > limit) throw new Error('A photo is too large to prepare.');
  const reader = response.body.getReader(), chunks = []; let size = 0;
  try {
    while (true) { const { done, value } = await reader.read(); if (done) break; size += value.byteLength; if (size > limit) throw new Error('A photo is too large to prepare.'); chunks.push(value); }
  } finally { await reader.cancel().catch(() => {}); }
  const blob = new Blob(chunks, { type: response.headers.get('content-type') });
  let bitmap = await createImageBitmap(blob);
  if (bitmap.width * bitmap.height > 40_000_000) { bitmap.close(); throw new Error('A photo is too large to prepare.'); }
  if (Math.max(bitmap.width, bitmap.height) > 1800) {
    const scale = 1800 / Math.max(bitmap.width, bitmap.height);
    const smaller = await createImageBitmap(bitmap, { resizeWidth: Math.round(bitmap.width * scale), resizeHeight: Math.round(bitmap.height * scale), resizeQuality: 'high' });
    bitmap.close(); bitmap = smaller;
  }
  return { bitmap, width: bitmap.width, height: bitmap.height };
}

const png = canvas => new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('The image could not be saved. Try again.')), 'image/png'));
export function openShareStudio({ document: sourceDocument, isCurrent = () => true, onClose = () => {}, exportFile, ownerID, preferenceScope, loadStats, loadImage = (asset, options) => readShareImage(asset, { ...options, ...(ownerID ? { headers: { "X-Tormie-User-ID": ownerID } } : {}) }) }) {
  let document = sourceDocument;
  const hasContent = sourceDocument.blocks.some(block => block.text.trim() || block.images?.length);
  const note = hasContent && sourceDocument.kind === 'note' ? sourceDocument.blocks[0] : null;
  const opener = window.document.activeElement;
  const doc = window.document;
  if(!doc.querySelector('link[href="/design/workspace-sharing.css"]')){
    const style=doc.createElement('link');style.rel='stylesheet';style.href='/design/workspace-sharing.css';doc.head.append(style);
  }
  const dialog = doc.createElement('dialog'); dialog.className = note ? 'share-studio share-note-studio' : 'share-studio'; dialog.setAttribute('aria-labelledby', 'shareStudioTitle');
  dialog.innerHTML = `<header class="share-heading"><h2 id="shareStudioTitle">Share</h2><button type="button" class="quiet-button" data-close aria-label="Close sharing">Done</button></header>
    <div class="share-workspace"><section class="share-proof" aria-label="Card preview"><div class="share-canvas-scroll"><canvas role="img" aria-label="Selected words as a share card"></canvas></div>
    ${note ? `<div class="share-paper-editor" hidden><textarea id="shareCardText" aria-label="Card text" placeholder="Write something for this card…" spellcheck="false"></textarea></div>
    <div class="share-preview-tools"><button type="button" class="quiet-button" data-reset-text hidden>Reset text</button>
    <button type="button" class="quiet-button" data-edit-text aria-controls="shareCardText">Edit text</button></div>` : ''}
    <div class="share-pages"><button class="quiet-button" data-previous aria-label="Previous card page">Previous</button><output aria-live="polite"></output><button class="quiet-button" data-next aria-label="Next card page">Next</button></div></section>
    <section class="share-settings" aria-label="Share design">
    <fieldset class="share-theme-picker"><legend class="${note ? 'share-theme-label' : 'share-visually-hidden'}">Theme</legend><div class="share-styles"></div></fieldset>
    ${note && sourceDocument.tags?.length ? `<fieldset class="share-tag-picker"><legend class="share-theme-label">Tags on card</legend><div class="share-tag-options"></div></fieldset>` : ''}
    <details class="share-refinements"><summary>Customize</summary><div class="share-customize-grid"><label>Font<select data-font aria-label="Font"><option value="theme">Theme default</option><option value="serif">Serif</option><option value="sans">Sans serif</option><option value="mono">Mono</option><option value="cursive">Cursive</option></select></label><label>Alignment<select data-alignment aria-label="Alignment"><option value="left">Left</option><option value="center">Center</option><option value="right">Right</option></select></label>
    <label>Format<select data-format aria-label="Format"></select></label><div><label class="share-toggle"><input type="checkbox" data-auto-size checked>Automatic text size</label><label class="share-size-label">Text size<input type="range" min="32" max="72" step="2" value="48" data-size aria-label="Text size"></label></div>
    <label class="share-toggle" data-images-label hidden><input type="checkbox" data-images checked>Include photos</label>
    <details class="share-details"><summary>Information</summary><label class="share-toggle"><input type="checkbox" data-date checked>Record date</label><label class="share-toggle"><input type="checkbox" data-time>Record time</label><label class="share-toggle"><input type="checkbox" data-count>Selection count</label><label class="share-toggle"><input type="checkbox" data-signature checked>Tormie signature</label><div data-journey-controls hidden><label class="share-toggle"><input type="checkbox" data-notes checked>Total notes</label><label class="share-toggle"><input type="checkbox" data-days checked>Days of notes</label><p class="share-scope">Calendar days since your earliest note, including the first day.</p><p data-stats-status role="status" class="share-scope"></p><button type="button" class="quiet-button" data-retry-stats hidden>Retry statistics</button></div><label class="share-toggle"><input type="checkbox" data-name>Show name</label><label>Display name<input type="text" data-display-name aria-label="Display name" maxlength="160" autocomplete="off"></label><p class="share-scope">Only the information enabled above is included.</p></details>
    <details class="share-readable"><summary>${note ? 'Read original text' : 'Read selected text'}</summary><pre></pre></details></div></details>
    <p data-status role="status" class="share-status"></p><button type="button" class="quiet-button" data-retry hidden>Retry photos</button><button type="button" class="quiet-button" data-text-only hidden>Share text only</button><button type="button" class="quiet-button" data-retry-preview hidden>Retry preview</button></section></div>
    <footer class="share-actions"><details class="share-export-options"><summary>More ways</summary><div class="share-export-menu"><button class="quiet-button" data-save>Save image</button><button class="quiet-button" data-all hidden>Save all pages</button><button class="quiet-button" data-copy>Copy text</button></div></details><button class="solid-button" data-share>Share image</button></footer>`;
  doc.body.append(dialog);
  const $ = selector => dialog.querySelector(selector), canvas = $('canvas');
  const editor = $('#shareCardText'), reset = $('[data-reset-text]'), preview = $('.share-canvas-scroll');
  const proof = $('.share-proof'), paperEditor = $('.share-paper-editor'), editText = $('[data-edit-text]');
  let composing = false, editing = false;
  let disposed = false, revision = 0, timer, busy = false, pages = [], index = 0, currentBlob = null, layoutDirty = false;
  let options = { style: defaultShareStyle(document), font: 'theme', alignment: 'left', format: 'auto', textSize: 0, showsDate: true, showsTime: false, showsCount: false, showsSignature: true, includesImages: true, showsNotes: document.kind === 'note', showsDays: document.kind === 'note', showsName: false, displayName: '' };
  const preferenceKey = ownerID ? 'tormie.share-information.v1:' + JSON.stringify([preferenceScope || location.origin, ownerID]) : null;
  const informationFlags = ['showsDate','showsTime','showsCount','showsSignature','showsNotes','showsDays','showsName'];
  try {
    const saved = preferenceKey && JSON.parse(localStorage.getItem(preferenceKey));
    if (saved) { for (const key of informationFlags) if (typeof saved[key] === 'boolean') options[key] = saved[key]; options.displayName = shareDisplayName(saved.displayName); }
  } catch { /* Storage can be unavailable; sharing still works. */ }
  if (document.kind !== 'note') options.showsNotes = options.showsDays = false;
  const rememberInformation = () => {
    if (!preferenceKey || !alive()) return;
    try { const saved = JSON.parse(localStorage.getItem(preferenceKey) || '{}'); for (const key of informationFlags) if (document.kind === 'note' || !['showsNotes', 'showsDays'].includes(key)) saved[key] = options[key]; saved.displayName = shareDisplayName(options.displayName); localStorage.setItem(preferenceKey, JSON.stringify(saved)); } catch {}
  };
  let loadingImages = false, imageError = false, loadingFont = false;
  const abort = new AbortController(), attachments = document.blocks.flatMap(block => block.images || []);
  $('[data-journey-controls]').hidden = document.kind !== 'note';
  $('[data-images-label]').hidden = !attachments.length;
  const urls = new Set(), revokeTimers = new Set();
  const alive = () => !disposed && isCurrent();
  function previewMode() {
    const isLong = Boolean(pages.length && canvas.height > 2000);
    proof.classList.toggle('is-long', isLong);
    preview.hidden = editing || !pages.length;
    $('.share-pages').hidden = editing || pages.length < 2;
    if (!editor) return;
    paperEditor.hidden = !editing;
    if (isLong) {
      preview.tabIndex = 0;
      preview.setAttribute('role', 'region');
      preview.setAttribute('aria-label', 'Scrollable share card');
    } else {
      for (const attribute of ['tabindex', 'role', 'aria-label']) preview.removeAttribute(attribute);
    }
    reset.hidden = !editing;
    editText.textContent = editing ? 'Done editing' : 'Edit text';
  }
  const status = text => { if (alive()) $('[data-status]').textContent = text; };
  function dispose() {
    if (disposed) return;
    disposed = true; abort.abort(); for (const asset of attachments) { asset.bitmap?.close?.(); delete asset.bitmap; } revision++; clearTimeout(timer); revokeTimers.forEach(clearTimeout);
    urls.forEach(url => URL.revokeObjectURL(url)); urls.clear();
    dialog.close(); dialog.remove(); canvas.width = canvas.height = 1;
    if (opener?.isConnected) opener.focus({ preventScroll: true }); onClose();
  }
  $('[data-close]').onclick = dispose;
  dialog.addEventListener('cancel', event => { event.preventDefault(); dispose(); });
  dialog.addEventListener('close', dispose);
  $('.share-readable pre').textContent = documentText(sourceDocument);
  const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
  function updateSamples() {
    const excerpt = document.blocks.find(block => block.text.trim())?.text.trim() || 'Tormie';
    let sampleText = '';
    let length = 0;
    for (const { segment } of segmenter.segment(excerpt)) {
      if (length++ >= 64) break;
      sampleText += segment;
    }
    for (const sample of dialog.querySelectorAll('.share-style-sample-text')) sample.textContent = sampleText;
  }
  function queueReflow() {
    layoutDirty = true;
    currentBlob = null;
    revision++;
    clearTimeout(timer);
    controls();
    if (!composing) timer = setTimeout(() => update(true), 100);
  }
  if (editor) {
    function toggleEditor() {
      if (!alive() || busy || composing) return;
      editing = !editing;
      previewMode();
      controls();
      (editing ? editor : editText).focus({ preventScroll: true });
    }
    editText.onclick = toggleEditor;
    canvas.onclick = toggleEditor;
    editor.value = note.text;
    editor.setSelectionRange(0, 0);
    const initialEditorValue = editor.value;
    function editCardText() {
      if (!alive() || busy || composing) return;
      const text = editor.value === initialEditorValue ? note.text : editor.value;
      document = text === note.text ? sourceDocument : {
        ...sourceDocument,
        title: sourceDocument.derived ? 'Edited transcript' : sourceDocument.title,
        blocks: [{ ...note, text }],
      };
      updateSamples();
      queueReflow();
    }
    editor.oninput = editCardText;
    editor.oncompositionstart = () => { composing = true; queueReflow(); };
    editor.oncompositionend = () => { composing = false; editCardText(); };
    reset.onclick = () => {
      editor.value = note.text;
      editor.setSelectionRange(0, 0);
      editor.scrollTop = 0;
      editCardText();
      editor.focus({ preventScroll: true });
    };
  }
  for (const style of SHARE_STYLES) {
    const button = doc.createElement('button'); button.type = 'button'; button.dataset.style = style.id;
    button.className = 'share-style'; button.setAttribute('aria-label', style.title + ' style');
    button.style.setProperty('--share-font', cardSettings({ style: style.id }).font.split("px ").slice(1).join("px "));
    button.style.setProperty('--share-paper', style.paper); button.style.setProperty('--share-ink', style.ink);
    button.style.setProperty('--share-accent', style.accent);
    if (style.marker) button.style.setProperty('--share-marker', style.marker);
    const sample = doc.createElement('span'); sample.className = 'share-style-sample'; sample.setAttribute('aria-hidden', 'true');
    const words = doc.createElement('span'); words.className = 'share-style-sample-text'; sample.append(words);
    const title = doc.createElement('span'); title.textContent = style.title;
    button.append(sample, title);
    button.onclick = () => { options.style = style.id; update(true); }; $('.share-styles').append(button);
  }
  updateSamples();
  const tagOptions = $('.share-tag-options');
  if (tagOptions) {
    const selected = new Set();
    for (const tag of sourceDocument.tags) {
      const label = doc.createElement('label'), checkbox = doc.createElement('input'), name = doc.createElement('span');
      checkbox.type = 'checkbox'; name.textContent = tag;
      checkbox.onchange = () => {
        if (checkbox.checked) selected.add(tag); else selected.delete(tag);
        options.tags = sourceDocument.tags.filter(tag => selected.has(tag));
        update(true);
      };
      label.append(checkbox, name); tagOptions.append(label);
    }
  }
  for (const format of SHARE_FORMATS) { const option = doc.createElement('option'); option.value = format.id; option.textContent = format.title; $('[data-format]').append(option); }
  $('[data-format]').value = 'auto';
  $('[data-auto-size]').onchange = event => { options.textSize = event.target.checked ? 0 : Number($('[data-size]').value); update(true); };
  for (const key of ['font', 'alignment']) $('[data-' + key + ']').onchange = event => { options[key] = event.target.value; update(true); };
  $('[data-images]').onchange = event => { options.includesImages = event.target.checked; update(true); };
  $('[data-retry]').onclick = prepareImages;
  $('[data-text-only]').onclick = () => { options.includesImages = false; $('[data-images]').checked = false; update(true); };
  $('[data-retry-preview]').onclick = () => update(true);
  $('[data-format]').onchange = event => { options.format = event.target.value; update(true); };
  $('[data-size]').oninput = event => { options.textSize = Number(event.target.value); $('[data-auto-size]').checked = false; queueReflow(); };
  for (const [key, option] of [['date','showsDate'], ['time','showsTime'], ['count','showsCount'], ['signature','showsSignature'], ['notes','showsNotes'], ['days','showsDays'], ['name','showsName']]) {
    $('[data-' + key + ']').checked = options[option];
    $('[data-' + key + ']').onchange = event => { options[option] = event.target.checked; rememberInformation(); update(true); };
  }
  $('[data-display-name]').value = options.displayName;
  $('[data-display-name]').oninput = event => { options.displayName = shareDisplayName(event.target.value); rememberInformation(); update(true); };
  let statsLoading = false, pendingStats = null;
  function applyStatistics(stats) {
    options.journeyStats = stats;
    $('[data-stats-status]').textContent = shareJourney(stats, { showsNotes: true, showsDays: true });
    update(true);
  }
  async function prepareStatistics() {
    if (!note || statsLoading || !alive()) return;
    statsLoading = true; $('[data-stats-status]').textContent = 'Loading statistics…'; $('[data-retry-stats]').hidden = true;
    try {
      const stats = loadStats ? await loadStats({ signal: abort.signal }) : ownerID ? await fetch('/api/v1/records/share-stats', { credentials: 'same-origin', cache: 'no-store', redirect: 'error', signal: abort.signal, headers: { 'X-Tormie-User-ID': ownerID } }).then(response => { if (!response.ok) throw new Error('Statistics unavailable'); return response.json(); }) : null;
      if (!alive()) return;
      if (!shareJourney(stats, { showsNotes: true })) throw new Error('Statistics unavailable');
      if (busy) pendingStats = stats;
      else applyStatistics(stats);
    } catch {
      if (!alive()) return;
      $('[data-stats-status]').textContent = 'Statistics unavailable. You can still share this card.';
      $('[data-retry-stats]').hidden = false;
    } finally { statsLoading = false; }
  }
  $('[data-retry-stats]').onclick = prepareStatistics;
  $('[data-previous]').onclick = () => { index--; preview.scrollTop = 0; update(); };
  $('[data-next]').onclick = () => { index++; preview.scrollTop = 0; update(); };
  function controls() {
    for (const action of dialog.querySelectorAll('.share-actions button:not([data-copy])')) action.disabled = editing || busy || loadingFont || (loadingImages && options.includesImages) || (imageError && options.includesImages) || !pages.length || !currentBlob;
    $('[data-copy]').disabled = composing || !documentText(document).trim();
    if (editor) {
      editor.readOnly = busy;
      editText.disabled = busy || composing;
      reset.disabled = busy || composing || document === sourceDocument;
    }
    $('[data-previous]').disabled = busy || composing || layoutDirty || loadingFont || index === 0;
    $('[data-next]').disabled = busy || composing || layoutDirty || loadingFont || index + 1 >= pages.length;
    for (const input of dialog.querySelectorAll('.share-settings input, .share-settings select, .share-style, [data-retry], [data-retry-preview], [data-retry-stats], [data-text-only]')) input.disabled = busy;
  }
  function update(reflow = false) {
    if (!alive()) { dispose(); return; }
    if (composing) return;
    try {
      revision++; clearTimeout(timer);
      currentBlob = null; controls();
      $('[data-retry-preview]').hidden = true;
      $('[data-text-only]').hidden = !imageError || !options.includesImages || !documentText(document).trim();
      for (const button of dialog.querySelectorAll('[data-style]')) button.setAttribute('aria-pressed', String(button.dataset.style === options.style));
      const selectedStyle = shareTemplate(options.style, options.font);
      const geometry = cardSettings(options, document);
      if (editor) {
        editor.style.setProperty('--share-paper', selectedStyle.paper);
        editor.style.setProperty('--share-ink', selectedStyle.ink);
        editor.style.setProperty('--share-paper-font', geometry.font.replace(/^\d+px /, ''));
        editor.style.textAlign = geometry.alignment;
      }
      if (!templateReady(selectedStyle)) {
        loadingFont = true; currentBlob = null; controls(); status('Preparing template…');
        const requestedRevision = revision;
        void prepareShareTemplate(selectedStyle.id, options.font).then(() => {
          if (alive() && revision === requestedRevision) { loadingFont = false; update(true); }
        }).catch(() => { if (alive() && revision === requestedRevision) { loadingFont = false; $('[data-retry-preview]').hidden = false; status('Template font didn’t load. Choose another template or select this one to retry.'); controls(); } });
        return;
      }
      loadingFont = false;
      if (reflow || layoutDirty || !pages.length) {
        const ctx = canvas.getContext('2d'); if (!ctx) throw new Error('Image rendering is unavailable.');
        ctx.font = geometry.font;
        const hasText = documentText(document).trim();
        const hasPhotos = options.includesImages && attachments.some(asset => asset.bitmap);
        const measureTag = value => {
          ctx.font = shareTagFont(geometry);
          const width = ctx.measureText(value).width;
          ctx.font = geometry.font;
          return width;
        };
        pages = hasText || hasPhotos ? layoutCards(document, options, value => ctx.measureText(value).width, measureTag) : [];
        index = 0; layoutDirty = false;
      }
      $('[data-all]').hidden = pages.length < 2;
      if (!pages.length) {
        canvas.width = canvas.height = 1;
        previewMode();
        status(loadingImages ? 'Preparing photos…' : imageError && options.includesImages ? 'Photos didn’t load. Retry photos or add card text.' : 'Add text or include photos to make a share card.');
        controls();
        return;
      }
      if (options.textSize === 0) $('[data-size]').value = pages[index].geometry.fontSize;
      renderCard(canvas, document, options, pages, index);
      currentBlob = null;
      const encodingRevision = revision;
      png(canvas).then(blob => {
        if (!alive() || revision !== encodingRevision) return;
        currentBlob = blob; controls();
      }).catch(error => { if (alive() && revision === encodingRevision) { $('[data-retry-preview]').hidden = false; status(error.message); controls(); } });
      previewMode();
      $('.share-pages output').textContent = `${index + 1} / ${pages.length}`;
      $('[data-all]').textContent = `Save all ${pages.length} pages`;
      status(loadingImages && options.includesImages ? 'Preparing photos…' : imageError && options.includesImages ? 'Photos didn’t load. Retry or turn off Include photos to share text only.' : ''); controls();
    } catch (error) { pages = []; currentBlob = null; $('[data-retry-preview]').hidden = false; controls(); status(error.message + ' Change a style or format to try again.'); }
  }
  function download(blob, page) {
    const url = URL.createObjectURL(blob); urls.add(url);
    const link = doc.createElement('a'); link.href = url; link.download = `Tormie-${String(page + 1).padStart(3, '0')}.png`;
    doc.body.append(link); link.click(); link.remove();
    const timer = setTimeout(() => { URL.revokeObjectURL(url); urls.delete(url); revokeTimers.delete(timer); }, 60000); revokeTimers.add(timer);
  }
  async function exportImage({ share = false, all = false } = {}) {
    if (!alive()) { dispose(); return; }
    if (editing || busy || loadingFont || (loadingImages && options.includesImages) || (imageError && options.includesImages) || !pages.length || !currentBlob) return;
    busy = true; controls(); const expected = revision;
    const output = all ? doc.createElement('canvas') : canvas;
    try {
      const indices = all ? pages.map((_, i) => i) : [index];
      for (const page of indices) {
        if (all) { status(`Saving image ${page + 1} of ${pages.length}…`); renderCard(output, document, options, pages, page); }
        // Current-page PNG is already encoded before the gesture, preserving
        // transient user activation for iOS/Safari's native share sheet.
        let blob = currentBlob;
        if (all) blob = await png(output);
        if (!alive() || expected !== revision) return;
        const file = new File([blob], `Tormie-${String(page + 1).padStart(3, '0')}.png`, { type: 'image/png' });
        if (exportFile) {
          const result = await exportFile({ blob, filename: file.name, share, isCurrent: () => alive() && expected === revision });
          if (!alive() || expected !== revision) { dispose(); return; }
          if (result?.cancelled) { status(''); return; }
          status(share ? '' : 'Image saved.');
        } else if (share && navigator.canShare?.({ files: [file] }) && navigator.share) {
          // Some browsers lose transient activation while encoding. Their error
          // remains visible and Save image is always a usable separate action.
          await navigator.share({ files: [file] });
        } else { download(blob, page); status(share ? 'Image prepared for download. File sharing isn’t available in this browser.' : 'Image prepared for download.'); }
        await new Promise(resolve => setTimeout(resolve, 0));
      }
      if (all) status(exportFile ? 'Images saved.' : 'Images prepared for download. Allow multiple downloads if your browser asks.');
    } catch (error) {
      if (error.name === 'AbortError') status('');
      else status('Sharing didn’t finish. Try again or choose Save image.');
    } finally { if (all) output.width = output.height = 1; if (alive()) { busy = false; if (pendingStats) { const stats = pendingStats; pendingStats = null; applyStatistics(stats); } else controls(); } }
  }
  $('[data-share]').onclick = () => exportImage({ share: true });
  $('[data-save]').onclick = () => exportImage();
  $('[data-all]').onclick = () => exportImage({ all: true });
  $('[data-copy]').onclick = async () => {
    if (!alive()) { dispose(); return; }
    try { await navigator.clipboard.writeText(documentText(document)); status('Copied selected text.'); }
    catch { status(note ? 'Copy didn’t finish. Select and copy the card text directly.' : 'Copy didn’t finish. Open Read selected text to copy your words.'); }
  };
  async function prepareImages() {
    if (!alive() || loadingImages) return;
    loadingImages = true; imageError = false; controls(); status('Preparing photos…');
    try {
      for (const asset of attachments) {
        if (asset.bitmap) continue;
        const loaded = await loadImage(asset, { signal: abort.signal });
        if (!alive()) { loaded.bitmap?.close?.(); return; }
        Object.assign(asset, loaded);
      }
    } catch { if (alive()) imageError = true; }
    finally { if (alive()) { loadingImages = false; $('[data-retry]').hidden = !imageError; if (options.includesImages) update(true); else controls(); } }
  }
  if (!hasContent) {
    $('.share-proof').textContent = 'This selection has no text to turn into a card. Add text or create a transcript first. Original media can be exported from its original and versions view.';
    $('.share-settings').hidden = true;
    $('.share-actions').hidden = true;
  } else { if (attachments.length) void prepareImages(); else update(true); }
  void prepareStatistics();
  dialog.showModal();
  return { dispose };
}
