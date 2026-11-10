import { SHARE_STYLES, SHARE_FORMATS, cardSettings, layoutCards, documentText } from './share-core.mjs';

export function renderCard(canvas, document, options, pages, index) {
  const g = cardSettings(options), { style } = g;
  canvas.width = g.width; canvas.height = g.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Image rendering is unavailable in this browser.');
  ctx.fillStyle = style.paper; ctx.fillRect(0, 0, g.width, g.height);
  ctx.fillStyle = ctx.strokeStyle = style.accent;
  switch (style.id) {
    case 'paper': ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(96, 187); ctx.lineTo(984, 187); ctx.stroke(); break;
    case 'editorial': ctx.font = '180px Georgia, serif'; ctx.textBaseline = 'top'; ctx.fillText('“', 85, 12); break;
    case 'botanical':
      ctx.lineWidth = 2; ctx.strokeRect(48, 48, 984, g.height - 96);
      ctx.beginPath(); ctx.ellipse(939, 120, 9, 20, 0, 0, Math.PI * 2); ctx.fill(); break;
    case 'midnight': ctx.fillRect(96, 96, 56, 4); break;
    case 'terracotta':
      ctx.fillRect(0, 0, 20, g.height); ctx.beginPath(); ctx.arc(944, 114, 20, 0, Math.PI * 2); ctx.fill(); break;
    case 'postcard': ctx.lineWidth = 12; ctx.strokeRect(32, 32, 1016, g.height - 64); ctx.lineWidth = 2; ctx.strokeRect(904, 76, 72, 90); break;
  }
  ctx.textBaseline = 'top'; ctx.font = '500 28px -apple-system, BlinkMacSystemFont, sans-serif';
  ctx.fillText(document.title, 96, style.id === 'editorial' ? 150 : 120);
  const date = new Date(document.date);
  if (options.showsDate && Number.isFinite(date.valueOf())) {
    ctx.font = '24px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.fillText(date.toLocaleDateString('en', { month: 'short', day: 'numeric', year: 'numeric' }), 96, 188);
  }
  const page = pages[index];
  if (!page) throw new Error('Choose a card page to export.');
  ctx.font = '600 28px -apple-system, BlinkMacSystemFont, sans-serif';
  for (const label of page.labels) ctx.fillText(label.text, 96, label.y);
  ctx.font = g.font; ctx.fillStyle = style.ink;
  // The same measured lines are drawn into the preview and the PNG, without
  // maxWidth scaling, HTML screenshots, remote fonts or hidden source content.
  for (const line of page.lines) ctx.fillText(line.text, 96, line.y + Math.ceil(g.fontSize * 0.1));
  ctx.fillStyle = style.accent; ctx.font = '500 28px -apple-system, BlinkMacSystemFont, sans-serif';
  if (options.showsSignature) ctx.fillText('Tormie', 96, g.height - 100);
  if (pages.length > 1) { ctx.textAlign = 'right'; ctx.fillText(`${index + 1} / ${pages.length}`, 984, g.height - 100); ctx.textAlign = 'left'; }
}

const png = canvas => new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('The image could not be saved. Try again.')), 'image/png'));
export function openShareStudio({ document, isCurrent = () => true, onClose = () => {}, exportFile }) {
  const opener = window.document.activeElement;
  const doc = window.document;
  if(!doc.querySelector('link[href="/design/workspace-sharing.css"]')){
    const style=doc.createElement('link');style.rel='stylesheet';style.href='/design/workspace-sharing.css';doc.head.append(style);
  }
  const dialog = doc.createElement('dialog'); dialog.className = 'share-studio'; dialog.setAttribute('aria-labelledby', 'shareStudioTitle');
  dialog.innerHTML = `<header class="share-heading"><div><h2 id="shareStudioTitle">Share a moment</h2><p>Give your words a place beyond the screen.</p></div><button type="button" class="quiet-button" data-close aria-label="Close sharing">Close</button></header>
    <div class="share-workspace"><section class="share-proof" aria-label="Card preview"><canvas role="img" aria-label="Selected words as a share card"></canvas><div class="share-pages"><button class="quiet-button" data-previous aria-label="Previous card page">‹</button><output aria-live="polite"></output><button class="quiet-button" data-next aria-label="Next card page">›</button></div><details class="share-readable"><summary>Read selected text</summary><pre></pre></details></section>
    <section class="share-settings" aria-label="Share design"><fieldset><legend>Style</legend><div class="share-styles"></div></fieldset>
    <label>Format<select data-format aria-label="Format"></select></label><label>Text size<input type="range" min="32" max="60" step="2" value="44" data-size aria-label="Text size"></label>
    <details><summary>Details</summary><label class="share-toggle"><input type="checkbox" data-date>Include date</label><label class="share-toggle"><input type="checkbox" data-signature checked>Tormie signature</label><p class="share-scope">Only the selected words. Attachments and source notes stay private.</p></details>
    <p data-status role="status" class="share-status"></p></section></div><footer class="share-actions"><button class="solid-button" data-share>Share image</button><button class="quiet-button" data-save>Save image</button><button class="quiet-button" data-all hidden>Save all pages</button><button class="quiet-button" data-copy>Copy text</button></footer>`;
  doc.body.append(dialog);
  const $ = selector => dialog.querySelector(selector), canvas = $('canvas');
  let disposed = false, revision = 0, timer, busy = false, pages = [], index = 0, currentBlob = null, layoutDirty = false;
  let options = { style: 'paper', format: 'portrait', textSize: 44, showsDate: false, showsSignature: true };
  const urls = new Set(), revokeTimers = new Set();
  const alive = () => !disposed && isCurrent();
  const status = text => { if (alive()) $('[data-status]').textContent = text; };
  function dispose() {
    if (disposed) return;
    disposed = true; revision++; clearTimeout(timer); revokeTimers.forEach(clearTimeout);
    urls.forEach(url => URL.revokeObjectURL(url)); urls.clear();
    dialog.close(); dialog.remove(); canvas.width = canvas.height = 1;
    if (opener?.isConnected) opener.focus({ preventScroll: true }); onClose();
  }
  $('[data-close]').onclick = dispose;
  dialog.addEventListener('cancel', event => { event.preventDefault(); dispose(); });
  dialog.addEventListener('close', dispose);
  $('.share-readable pre').textContent = documentText(document);
  for (const style of SHARE_STYLES) {
    const button = doc.createElement('button'); button.type = 'button'; button.dataset.style = style.id;
    button.className = 'share-style'; button.setAttribute('aria-label', style.title + ' style');
    button.style.setProperty('--share-paper', style.paper); button.style.setProperty('--share-ink', style.ink);
    button.innerHTML = `<span class="share-style-sample${style.serif ? ' share-serif' : ''}" aria-hidden="true">Aa</span><span>${style.title}</span>`;
    button.onclick = () => { options.style = style.id; update(true); }; $('.share-styles').append(button);
  }
  for (const format of SHARE_FORMATS) { const option = doc.createElement('option'); option.value = format.id; option.textContent = format.title; $('[data-format]').append(option); }
  $('[data-format]').onchange = event => { options.format = event.target.value; update(true); };
  $('[data-size]').oninput = event => { options.textSize = Number(event.target.value); layoutDirty = true; revision++; clearTimeout(timer); controls(true); timer = setTimeout(() => update(true), 100); };
  $('[data-date]').onchange = event => { options.showsDate = event.target.checked; update(); };
  $('[data-signature]').onchange = event => { options.showsSignature = event.target.checked; update(); };
  $('[data-previous]').onclick = () => { index--; update(); };
  $('[data-next]').onclick = () => { index++; update(); };
  function controls(disabled = busy) {
    for (const action of dialog.querySelectorAll('.share-actions button')) action.disabled = disabled || !pages.length || !currentBlob;
    $('[data-previous]').disabled = disabled || index === 0;
    $('[data-next]').disabled = disabled || index + 1 >= pages.length;
    for (const input of dialog.querySelectorAll('.share-settings input, .share-settings select, .share-style')) input.disabled = busy;
  }
  function update(reflow = false) {
    if (!alive()) { dispose(); return; }
    try {
      revision++; clearTimeout(timer);
      if (reflow || layoutDirty || !pages.length) {
        const ctx = canvas.getContext('2d'); if (!ctx) throw new Error('Image rendering is unavailable.');
        ctx.font = cardSettings(options).font;
        pages = layoutCards(document, options, value => ctx.measureText(value).width); index = 0; layoutDirty = false;
      }
      renderCard(canvas, document, options, pages, index);
      currentBlob = null;
      const encodingRevision = revision;
      png(canvas).then(blob => {
        if (!alive() || revision !== encodingRevision) return;
        currentBlob = blob; controls();
      }).catch(error => { if (alive() && revision === encodingRevision) status(error.message); });
      $('.share-pages output').textContent = `${index + 1} / ${pages.length}`;
      $('[data-all]').hidden = pages.length < 2; $('[data-all]').textContent = `Save all ${pages.length} pages`;
      for (const button of dialog.querySelectorAll('[data-style]')) button.setAttribute('aria-pressed', String(button.dataset.style === options.style));
      status(''); controls();
    } catch (error) { pages = []; controls(); status(error.message + ' Change a style or format to try again.'); }
  }
  function download(blob, page) {
    const url = URL.createObjectURL(blob); urls.add(url);
    const link = doc.createElement('a'); link.href = url; link.download = `Tormie-${String(page + 1).padStart(3, '0')}.png`;
    doc.body.append(link); link.click(); link.remove();
    const timer = setTimeout(() => { URL.revokeObjectURL(url); urls.delete(url); revokeTimers.delete(timer); }, 60000); revokeTimers.add(timer);
  }
  async function exportImage({ share = false, all = false } = {}) {
    if (!alive()) { dispose(); return; }
    if (busy || !pages.length) return;
    busy = true; controls(); const expected = revision;
    try {
      const indices = all ? pages.map((_, i) => i) : [index];
      const output = all ? doc.createElement('canvas') : canvas;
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
        } else if (share && navigator.canShare?.({ files: [file] }) && navigator.share) {
          // Some browsers lose transient activation while encoding. Their error
          // remains visible and Save image is always a usable separate action.
          await navigator.share({ files: [file] });
        } else { download(blob, page); }
        await new Promise(resolve => setTimeout(resolve, 0));
      }
      if (all) { output.width = output.height = 1; status(exportFile ? 'Images saved.' : 'Images prepared for download. Allow multiple downloads if your browser asks.'); }
    } catch (error) {
      if (error.name === 'AbortError') status('');
      else status('Sharing didn’t finish. Try again or choose Save image.');
    } finally { if (alive()) { busy = false; controls(); } }
  }
  $('[data-share]').onclick = () => exportImage({ share: true });
  $('[data-save]').onclick = () => exportImage();
  $('[data-all]').onclick = () => exportImage({ all: true });
  $('[data-copy]').onclick = async () => {
    if (!alive()) { dispose(); return; }
    try { await navigator.clipboard.writeText(documentText(document)); status('Copied selected text.'); }
    catch { status('Copy didn’t finish. Open Read selected text to copy your words.'); }
  };
  if (!document.blocks.some(block => block.text.trim())) {
    $('.share-proof').textContent = 'This selection has no text to turn into a card. Add text or create a transcript first. Original media can be exported from its original and versions view.';
    $('.share-settings').hidden = true;
    $('.share-actions').hidden = true;
  } else { update(true); }
  dialog.showModal();
  return { dispose };
}
