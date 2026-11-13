import { SHARE_STYLES, SHARE_FORMATS, cardSettings, layoutCards, documentText } from './share-core.mjs';

// CoreImage QR, correction M. Four quiet modules are added at draw time.
const downloadQR = ["11111110101101110111101111111", "10000010110011001010001000001", "10111010001010001000101011101", "10111010110000110100101011101", "10111010001110101001001011101", "10000010010001011011101000001", "11111110101010101010101111111", "00000000111010011101000000000", "10110111010111010110001001011", "01001100110011110111111110001", "00010111001101001010101000110", "11001001101010001011111110001", "10111011001010110100000001100", "11001001000110101101001000111", "00101010110001011001111010111", "01011000001100101001100010010", "01001110000000111011100011010", "01100001001110101000000101110", "10101010110011111000101100100", "00001100011101100100001010100", "01101010001011101100111111100", "00000000101110011110100011111", "11111110110000110011101011010", "10000010101101110010100011001", "10111010000010001010111110101", "10111010101100000001010111010", "10111010100100100110100100101", "10000010011000010110110011010", "11111110100101000111111001010"];
const fontLoads = new Map(), readyFonts = new Set();
const templateReady = style => (style.fonts || []).every(font => readyFonts.has(font.name));
export async function prepareShareTemplate(styleID) {
  const style = SHARE_STYLES.find(style => style.id === styleID);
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
export function renderCard(canvas, document, options, pages, index, companion, scanSeal) {
  const page = pages[index];
  if (!page) throw new Error('Choose a card page to export.');
  const g = page.geometry || cardSettings(options, document), { style } = g;
  canvas.width = g.width; canvas.height = g.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Image rendering is unavailable in this browser.');
  ctx.fillStyle = style.paper; ctx.fillRect(0, 0, g.width, g.height);
  for (const image of page.images || []) ctx.drawImage(image.bitmap, image.x, image.y, image.width, image.height);
  if (style.margin) { ctx.fillStyle = '#cad4c5'; ctx.fillRect(104, g.top, 3, 72); }
  ctx.textBaseline = 'top'; ctx.font = '500 28px -apple-system, BlinkMacSystemFont, sans-serif';
  ctx.fillStyle = style.accent;
  for (const label of page.labels) ctx.fillText(label.text, g.left, label.y);
  ctx.font = g.font; ctx.fillStyle = style.ink;
  for (const line of page.lines) {
    if (style.marker && line.text.trim()) {
      ctx.fillStyle = style.marker;
      ctx.fillRect(g.left - 4, line.y + g.fontSize * .22, ctx.measureText(line.text).width + 8, g.fontSize * 1.13);
      ctx.fillStyle = style.ink;
    }
    ctx.fillText(line.text, g.left, line.y + Math.ceil(g.fontSize * .12));
  }
  const signature = options.showsSignature !== false, download = options.showsDownload !== false;
  const scale = (g.sealModule || 5) / 5, artSize = 420 * scale, artX = (1080 - artSize) / 2;
  const sealY = g.height - 490 * scale;
  ctx.fillStyle = style.accent;
  if (signature && download && scanSeal) {
    // Artwork is a carrier. The actual, unchanged QR matrix sits in its blank body.
    ctx.drawImage(scanSeal, artX, sealY, artSize, artSize);
  } else if (signature && !download) {
    if (companion) ctx.drawImage(companion, 480, g.height - 190, 120, 120);
  }
  if (download) {
    const module = g.sealModule || 5, size = (downloadQR.length + 8) * module;
    const x = signature && scanSeal ? Math.round(artX + 118 * scale) : Math.round((g.width - size) / 2);
    const y = signature && scanSeal ? Math.round(sealY + 176 * scale) : g.height - size - 80;
    ctx.fillStyle = '#fff'; ctx.fillRect(x, y, size, size);
    ctx.fillStyle = '#263c30';
    downloadQR.forEach((row, j) => [...row].forEach((cell, i) => { if (cell === '1') ctx.fillRect(x + (i + 4) * module, y + (j + 4) * module, module, module); }));
  }
  if (signature) {
    ctx.fillStyle = style.accent; ctx.font = '600 28px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.textAlign = 'center'; ctx.fillText('Tormie', 540, g.height - 62 * scale); ctx.textAlign = 'left';
  }
  if (options.showsDate) {
    const date = new Date(document.date);
    if (Number.isFinite(date.valueOf())) {
      ctx.fillStyle = style.accent; ctx.font = '23px -apple-system, BlinkMacSystemFont, sans-serif';
      ctx.fillText(date.toLocaleDateString('en', { month: 'short', day: 'numeric', year: 'numeric' }), g.left, g.height - g.footerHeight + 10);
    }
  }
  if (pages.length > 1) {
    ctx.fillStyle = style.accent; ctx.font = '23px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.textAlign = 'right'; ctx.fillText(`${index + 1} / ${pages.length}`, 990, g.height - 62); ctx.textAlign = 'left';
  }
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
export function openShareStudio({ document, isCurrent = () => true, onClose = () => {}, exportFile, ownerID, loadImage = (asset, options) => readShareImage(asset, { ...options, ...(ownerID ? { headers: { "X-Tormie-User-ID": ownerID } } : {}) }) }) {
  const opener = window.document.activeElement;
  const doc = window.document;
  if(!doc.querySelector('link[href="/design/workspace-sharing.css"]')){
    const style=doc.createElement('link');style.rel='stylesheet';style.href='/design/workspace-sharing.css';doc.head.append(style);
  }
  const dialog = doc.createElement('dialog'); dialog.className = 'share-studio'; dialog.setAttribute('aria-labelledby', 'shareStudioTitle');
  dialog.innerHTML = `<header class="share-heading"><div><h2 id="shareStudioTitle">Share a moment</h2><p>Your words, ready to share.</p></div><button type="button" class="quiet-button" data-close aria-label="Close sharing">Close</button></header>
    <div class="share-workspace"><section class="share-proof" aria-label="Card preview"><div class="share-canvas-scroll"><canvas role="img" aria-label="Selected words as a share card"></canvas></div><div class="share-pages"><button class="quiet-button" data-previous aria-label="Previous card page">‹</button><output aria-live="polite"></output><button class="quiet-button" data-next aria-label="Next card page">›</button></div><details class="share-readable"><summary>Read selected text</summary><pre></pre></details></section>
    <section class="share-settings" aria-label="Share design"><fieldset><legend>Style</legend><div class="share-styles"></div></fieldset>
    <label>Format<select data-format aria-label="Format"></select></label><label class="share-toggle"><input type="checkbox" data-auto-size checked>Automatic text size</label><label>Text size<input type="range" min="32" max="72" step="2" value="48" data-size aria-label="Text size"></label>
    <label class="share-toggle" data-images-label hidden><input type="checkbox" data-images checked>Include photos</label><button type="button" class="quiet-button" data-retry hidden>Retry photos</button><details><summary>Details</summary><label class="share-toggle"><input type="checkbox" data-date>Include date</label><label class="share-toggle"><input type="checkbox" data-signature checked>Tormie signature</label><label class="share-toggle"><input type="checkbox" data-download checked>Download QR code</label><p class="share-scope">Selected words and photos only. The QR code opens Tormie’s download page.</p></details>
    <p data-status role="status" class="share-status"></p><button type="button" class="quiet-button" data-retry-preview hidden>Retry preview</button></section></div><footer class="share-actions"><button class="solid-button" data-share>Share image</button><button class="quiet-button" data-save>Save image</button><button class="quiet-button" data-all hidden>Save all pages</button><button class="quiet-button" data-copy>Copy text</button></footer>`;
  doc.body.append(dialog);
  const $ = selector => dialog.querySelector(selector), canvas = $('canvas');
  let disposed = false, revision = 0, timer, busy = false, pages = [], index = 0, currentBlob = null, layoutDirty = false;
  let options = { style: 'paper', format: 'auto', textSize: 0, showsDate: false, showsSignature: true, showsDownload: true, includesImages: true };
  let companion, scanSeal, loadingImages = false, imageError = false, loadingSeal = true, sealError = false, loadingFont = false;
  const abort = new AbortController(), attachments = document.blocks.flatMap(block => block.images || []);
  $('[data-images-label]').hidden = !attachments.length;
  const urls = new Set(), revokeTimers = new Set();
  const alive = () => !disposed && isCurrent();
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
  $('.share-readable pre').textContent = documentText(document);
  for (const style of SHARE_STYLES) {
    const button = doc.createElement('button'); button.type = 'button'; button.dataset.style = style.id;
    button.className = 'share-style'; button.setAttribute('aria-label', style.title + ' style');
    button.style.setProperty('--share-font', cardSettings({ style: style.id }).font.split("px ").slice(1).join("px "));
    button.style.setProperty('--share-paper', style.paper); button.style.setProperty('--share-ink', style.ink);
    button.innerHTML = `<span class="share-style-sample" aria-hidden="true">${style.cursive ? 'Aa' : '字'}</span><span>${style.title}</span>${style.cursive ? '<small>Cursive</small>' : ''}`;
    button.onclick = () => { options.style = style.id; update(true); }; $('.share-styles').append(button);
  }
  for (const format of SHARE_FORMATS) { const option = doc.createElement('option'); option.value = format.id; option.textContent = format.title; $('[data-format]').append(option); }
  $('[data-format]').value = 'auto';
  $('[data-auto-size]').onchange = event => { options.textSize = event.target.checked ? 0 : Number($('[data-size]').value); update(true); };
  $('[data-download]').onchange = event => { options.showsDownload = event.target.checked; update(); };
  $('[data-images]').onchange = event => { options.includesImages = event.target.checked; update(true); };
  $('[data-retry]').onclick = prepareImages;
  $('[data-retry-preview]').onclick = () => update(true);
  $('[data-format]').onchange = event => { options.format = event.target.value; update(true); };
  $('[data-size]').oninput = event => { options.textSize = Number(event.target.value); $('[data-auto-size]').checked = false; layoutDirty = true; currentBlob = null; revision++; clearTimeout(timer); controls(true); timer = setTimeout(() => update(true), 100); };
  $('[data-date]').onchange = event => { options.showsDate = event.target.checked; update(); };
  $('[data-signature]').onchange = event => { options.showsSignature = event.target.checked; update(); };
  $('[data-previous]').onclick = () => { index--; update(); };
  $('[data-next]').onclick = () => { index++; update(); };
  function controls(disabled = busy) {
    for (const action of dialog.querySelectorAll('.share-actions button:not([data-copy])')) action.disabled = disabled || loadingFont || ((loadingSeal || sealError) && options.showsSignature && options.showsDownload) || (loadingImages && options.includesImages) || (imageError && options.includesImages) || !pages.length || !currentBlob;
    $('[data-copy]').disabled = !documentText(document).trim();
    $('[data-previous]').disabled = disabled || index === 0;
    $('[data-next]').disabled = disabled || index + 1 >= pages.length;
    for (const input of dialog.querySelectorAll('.share-settings input, .share-settings select, .share-style, [data-retry], [data-retry-preview]')) input.disabled = busy;
  }
  function update(reflow = false) {
    if (!alive()) { dispose(); return; }
    try {
      revision++; clearTimeout(timer);
      currentBlob = null; controls();
      $('[data-retry-preview]').hidden = true;
      for (const button of dialog.querySelectorAll('[data-style]')) button.setAttribute('aria-pressed', String(button.dataset.style === options.style));
      const selectedStyle = SHARE_STYLES.find(style => style.id === options.style);
      if (!templateReady(selectedStyle)) {
        loadingFont = true; currentBlob = null; controls(); status('Preparing template…');
        const requestedRevision = revision;
        void prepareShareTemplate(selectedStyle.id).then(() => {
          if (alive() && revision === requestedRevision) { loadingFont = false; update(true); }
        }).catch(() => { if (alive() && revision === requestedRevision) { loadingFont = false; $('[data-retry-preview]').hidden = false; status('Template font didn’t load. Choose another template or select this one to retry.'); controls(); } });
        return;
      }
      loadingFont = false;
      if (reflow || layoutDirty || !pages.length) {
        const ctx = canvas.getContext('2d'); if (!ctx) throw new Error('Image rendering is unavailable.');
        ctx.font = cardSettings(options, document).font;
        pages = layoutCards(document, options, value => ctx.measureText(value).width); index = 0; layoutDirty = false;
      }
      if (!pages.length) { currentBlob = null; controls(); status(imageError ? 'Photos didn’t load. Retry or turn off Include photos to share text only.' : 'No content selected. Include photos to share this record.'); return; }
      if (options.textSize === 0) $('[data-size]').value = pages[index].geometry.fontSize;
      renderCard(canvas, document, options, pages, index, companion, scanSeal);
      currentBlob = null;
      const encodingRevision = revision;
      png(canvas).then(blob => {
        if (!alive() || revision !== encodingRevision) return;
        currentBlob = blob; controls();
      }).catch(error => { if (alive() && revision === encodingRevision) { $('[data-retry-preview]').hidden = false; status(error.message); controls(); } });
      $('.share-proof').classList.toggle('is-long', canvas.height > 2000);
      $('.share-pages').hidden = pages.length < 2;
      $('.share-pages output').textContent = `${index + 1} / ${pages.length}`;
      $('[data-all]').hidden = pages.length < 2; $('[data-all]').textContent = `Save all ${pages.length} pages`;
      status(sealError && options.showsSignature && options.showsDownload ? 'Signature artwork didn’t load. Turn off Tormie signature to export the QR code.' : loadingSeal && options.showsSignature && options.showsDownload ? 'Preparing Tormie signature…' : loadingImages && options.includesImages ? 'Preparing photos…' : imageError && options.includesImages ? 'Photos didn’t load. Retry or turn off Include photos to share text only.' : ''); controls();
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
    if (busy || loadingFont || ((loadingSeal || sealError) && options.showsSignature && options.showsDownload) || (loadingImages && options.includesImages) || (imageError && options.includesImages) || !pages.length || !currentBlob) return;
    busy = true; controls(); const expected = revision;
    const output = all ? doc.createElement('canvas') : canvas;
    try {
      const indices = all ? pages.map((_, i) => i) : [index];
      for (const page of indices) {
        if (all) { status(`Saving image ${page + 1} of ${pages.length}…`); renderCard(output, document, options, pages, page, companion, scanSeal); }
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
    } finally { if (all) output.width = output.height = 1; if (alive()) { busy = false; controls(); } }
  }
  $('[data-share]').onclick = () => exportImage({ share: true });
  $('[data-save]').onclick = () => exportImage();
  $('[data-all]').onclick = () => exportImage({ all: true });
  $('[data-copy]').onclick = async () => {
    if (!alive()) { dispose(); return; }
    try { await navigator.clipboard.writeText(documentText(document)); status('Copied selected text.'); }
    catch { status('Copy didn’t finish. Open Read selected text to copy your words.'); }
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
  const artwork = new Image();
  artwork.onload = () => { if (alive()) { companion = artwork; if (pages.length) update(); } };
  artwork.src = '/design/assets/tormie/idle.png';
  const sealArtwork = new Image();
  sealArtwork.onload = () => { if (alive()) { loadingSeal = false; scanSeal = sealArtwork; if (pages.length) update(); } };
  sealArtwork.onerror = () => { if (alive()) { loadingSeal = false; sealError = true; if (pages.length) update(); } };
  sealArtwork.src = '/design/assets/tormie/scan-seal.png';
  if (!document.blocks.some(block => block.text.trim()) && !attachments.length) {
    $('.share-proof').textContent = 'This selection has no text to turn into a card. Add text or create a transcript first. Original media can be exported from its original and versions view.';
    $('.share-settings').hidden = true;
    $('.share-actions').hidden = true;
  } else { if (attachments.length) void prepareImages(); else update(true); }
  dialog.showModal();
  return { dispose };
}
