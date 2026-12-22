import {presentation} from './interface-language.mjs';
import { imagePreviewURL } from './api.mjs';
import { shareProjection } from './share-markdown.mjs';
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
function drawMarkdownLine(ctx, line, geometry) {
  const { left, contentWidth, alignment, style } = geometry;
  const { size, y, height, indent, width } = line;
  const spare = contentWidth - indent - width;
  let x = left + indent + (alignment === 'center' ? spare / 2 : alignment === 'right' ? spare : 0);
  const top = y + Math.round((height - size) * .32);
  ctx.fillStyle = style.accent;
  if (line.rule) {
    ctx.globalAlpha = .4;
    ctx.fillRect(left + indent, y + Math.floor(height / 2), contentWidth - indent, 2);
    ctx.globalAlpha = 1;
    return;
  }
  if (line.quote) {
    ctx.globalAlpha = .55;
    ctx.fillRect(left, y, 5, height);
    ctx.globalAlpha = 1;
  }
  if (line.code) {
    ctx.globalAlpha = .09;
    ctx.fillRect(left + indent - 12, y, contentWidth - indent + 24, height);
    ctx.globalAlpha = 1;
  } else if (style.marker && width) {
    ctx.fillStyle = style.marker;
    ctx.fillRect(x - 4, top + size * .22, width + 8, size * .91);
  }
  for (const run of line.runs) {
    if (run.code && !line.code) {
      ctx.fillStyle = style.accent;
      ctx.globalAlpha = .12;
      ctx.fillRect(x, top, run.width, size * 1.14);
      ctx.globalAlpha = 1;
    }
    ctx.font = run.font;
    ctx.fillStyle = run.marker ? style.accent : style.ink;
    const runY = top + (run.code && !line.code ? size * .08 : 0);
    ctx.fillText(run.text, x, runY);
    // WebKit can paint the single-weight Book and Letter faces unchanged
    // even when the canvas font requests a bold weight.
    if ((run.bold || line.heading) && run.font.includes('"Tormie ')) {
      ctx.strokeStyle = style.ink;
      ctx.lineWidth = size * .019;
      ctx.lineJoin = 'round';
      ctx.strokeText(run.text, x, runY);
    }
    if (run.strike) ctx.fillRect(x, top + size * .58, run.width, 2);
    if (run.link) {
      ctx.fillStyle = style.accent;
      ctx.fillRect(x, top + size * 1.12, run.width, 2);
    }
    x += run.width;
  }
}

export function renderCard(canvas, document, options, pages, index) {
  const page = pages[index];
  if (!page) throw new Error('Choose a card page to export.');
  const g = page.geometry || cardSettings(options, document), { style } = g;
  canvas.width = g.width; canvas.height = g.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Image rendering is unavailable in this browser.');
  ctx.fillStyle = style.paper; ctx.fillRect(0, 0, g.width, g.height);
  if (style.topEdge) {
    ctx.fillStyle = style.accent;
    ctx.fillRect(0, 0, g.width, style.topEdge);
  }
  for (const image of page.images || []) {
    if (image.bitmap) {
      ctx.drawImage(image.bitmap, image.x, image.y, image.width, image.height);
    } else {
      ctx.fillStyle = style.accent;
      ctx.globalAlpha = .12;
      ctx.fillRect(image.x, image.y, image.width, image.height);
      ctx.globalAlpha = 1;
      ctx.font = '32px -apple-system, BlinkMacSystemFont, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(`Photo ${image.number}`, image.x + image.width / 2, image.y + image.height / 2);
    }
  }
  ctx.textBaseline = 'top'; ctx.font = '500 28px -apple-system, BlinkMacSystemFont, sans-serif';
  ctx.fillStyle = style.accent;
  const textX = g.alignment === 'center' ? g.left + g.contentWidth / 2 : g.alignment === 'right' ? g.left + g.contentWidth : g.left;
  ctx.textAlign = g.alignment;
  for (const label of page.labels) ctx.fillText(label.text, textX, label.y);
  for (const line of page.lines) {
    if (line.runs) {
      ctx.textAlign = 'left';
      drawMarkdownLine(ctx, line, g);
      continue;
    }
    ctx.textAlign = g.alignment;
    ctx.font = g.font; ctx.fillStyle = style.ink;
    const lineX = textX + (line.indent || 0);
    if (style.marker && line.text.trim()) {
      ctx.fillStyle = style.marker;
      const lineWidth = ctx.measureText(line.text).width;
      const markerX = g.alignment === 'center' ? lineX - lineWidth / 2 : g.alignment === 'right' ? lineX - lineWidth : lineX;
      ctx.fillRect(markerX - 4, line.y + g.fontSize * .22, ctx.measureText(line.text).width + 8, g.fontSize * 1.13);
      ctx.fillStyle = style.ink;
    }
    ctx.fillText(line.text, lineX, line.y + Math.ceil(g.fontSize * .12));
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
  if ((rows.length || options.showsSignature !== false) && ['paper', 'editorial', 'journal', 'typewriter'].includes(style.id)) {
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

const SHARE_PHOTO_LIMIT = 8 * 1024 * 1024;
const SHARE_PIXEL_LIMIT = 40_000_000;
const SHARE_PHOTO_EDGE = 1800;
const HEIF_TYPE = /^image\/(heic|heif)$/i;
const RASTER_TYPE = /^image\/(jpeg|png|webp|gif|avif)$/i;

async function readPhotoBytes(url, { signal, headers, isPreview }) {
  const response = await fetch(url, { credentials: 'same-origin', cache: isPreview ? 'no-cache' : 'no-store', redirect: 'error', headers, signal });
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw Object.assign(new Error('The photo couldn’t load.'), { status: response.status });
  }
  if (Number(response.headers.get('content-length')) > SHARE_PHOTO_LIMIT) {
    await response.body?.cancel().catch(() => {});
    throw new Error('The photo is too large to prepare.');
  }
  const reader = response.body.getReader(), chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > SHARE_PHOTO_LIMIT) throw new Error('The photo is too large to prepare.');
      chunks.push(value);
    }
  } finally { await reader.cancel().catch(() => {}); }
  return new Blob(chunks, { type: response.headers.get('content-type')?.split(';')[0] || '' });
}

async function isHEIF(blob) {
  const header = await blob.slice(0, 256).arrayBuffer();
  if (header.byteLength < 16) return false;
  const view = new DataView(header);
  if (view.getUint32(4) !== 0x66747970) return false; // ISO BMFF file type box.
  const length = view.getUint32(0);
  if (length < 16 || length > blob.size || length % 4 !== 0) return false;
  const brands = new Set(['heic', 'heix', 'heim', 'heis', 'mif1', 'msf1']);
  const bytes = new Uint8Array(header);
  for (let offset = 8; offset + 4 <= Math.min(length, header.byteLength); offset += 4) {
    if (offset !== 12 && brands.has(String.fromCharCode(...bytes.subarray(offset, offset + 4)))) return true;
  }
  return false;
}

function sizedPhoto(image, width, height, { alwaysCopy = false } = {}) {
  if (!width || !height || width * height > SHARE_PIXEL_LIMIT) throw new Error('The photo is too large to prepare.');
  const scale = Math.min(1, SHARE_PHOTO_EDGE / Math.max(width, height));
  if (!alwaysCopy && scale === 1) return { bitmap: image, width, height };
  const canvas = window.document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext('2d');
  context.imageSmoothingQuality = 'high';
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return { bitmap: canvas, width: canvas.width, height: canvas.height };
}

async function decodeHEIF(blob, mime, signal) {
  if (!await isHEIF(blob)) throw new Error('The photo couldn’t be decoded.');
  signal?.throwIfAborted();
  // The native WebKit image decoder also backs the Mac note's inline <img>.
  const url = URL.createObjectURL(blob.slice(0, blob.size, mime)), image = new Image();
  let abort;
  try {
    await new Promise((resolve, reject) => {
      abort = () => reject(signal.reason);
      signal?.addEventListener('abort', abort, { once: true });
      image.onload = resolve;
      image.onerror = () => reject(new Error('This device couldn’t decode the photo.'));
      image.src = url;
    });
    signal?.throwIfAborted();
    return sizedPhoto(image, image.naturalWidth, image.naturalHeight, { alwaysCopy: true });
  } finally {
    signal?.removeEventListener('abort', abort);
    image.removeAttribute('src');
    URL.revokeObjectURL(url);
  }
}

async function decodeRaster(blob, signal) {
  if (!RASTER_TYPE.test(blob.type)) throw new Error('The photo couldn’t load.');
  const bitmap = await createImageBitmap(blob);
  let photo;
  try {
    signal?.throwIfAborted();
    photo = sizedPhoto(bitmap, bitmap.width, bitmap.height);
    return photo;
  } finally {
    if (photo?.bitmap !== bitmap) bitmap.close();
  }
}

export async function readShareImage(asset, { signal, url, headers = {} } = {}) {
  const original = url || '/api/v1/assets/' + encodeURIComponent(asset.id);
  const heif = HEIF_TYPE.test(asset.mime);
  const preview = (heif || RASTER_TYPE.test(asset.mime)) && imagePreviewURL(original, 1600);
  if (preview) {
    try {
      return await decodeRaster(await readPhotoBytes(preview, { signal, headers, isPreview: true }), signal);
    } catch (error) {
      signal?.throwIfAborted();
      if ([401, 403, 409].includes(error.status)) throw error;
    }
  }
  if (asset.size > SHARE_PHOTO_LIMIT) throw new Error('The photo is too large to prepare.');
  const blob = await readPhotoBytes(original, { signal, headers });
  if (heif && (HEIF_TYPE.test(blob.type) || blob.type === 'application/octet-stream')) return decodeHEIF(blob, asset.mime, signal);
  return decodeRaster(blob, signal);
}

const png = canvas => new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('The image could not be saved. Try again.')), 'image/png'));
const pngFile = (blob, page) => new File([blob], `Tormie-${String(page + 1).padStart(3, '0')}.png`, { type: 'image/png' });
const canShareFile = file => typeof navigator.share === 'function' && navigator.canShare?.({ files: [file] }) === true;
export function openShareStudio({ document: sourceDocument, isCurrent = () => true, onClose = () => {}, exportFile, canCopyImage = false, ownerID, preferenceScope, workspaceKey, loadStats, loadImage = (asset, options) => readShareImage(asset, { ...options, ...(ownerID ? { headers: { "X-Tormie-User-ID": ownerID } } : {}) }) }) {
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
    <div class="share-workspace"><section class="share-proof" aria-label="Card preview"><div class="share-canvas-frame"><div class="share-canvas-scroll"><canvas role="img" aria-label="${note?.images?.length ? 'Share card preview' : 'Selected words as a share card'}"></canvas></div></div>
    <div class="share-photo-feedback" data-photo-feedback hidden><p data-photo-status role="status" class="share-scope"></p><ul data-photo-issues></ul><button type="button" class="quiet-button" data-text-only hidden>Continue without photos</button></div>
    ${note ? `<div class="share-paper-editor" hidden><textarea id="shareCardText" aria-label="Card text" placeholder="Write something for this card…" spellcheck="false"></textarea></div>
    <div class="share-preview-tools"><span class="share-dimensions" hidden></span>
    <button type="button" class="quiet-button" data-fit hidden>Fit card</button>
    <button type="button" class="quiet-button" data-reset-text hidden>Reset text</button>
    <button type="button" class="quiet-button" data-edit-text aria-controls="shareCardText">Edit text</button></div>` : ''}
    <div class="share-pages"><button class="quiet-button" data-previous aria-label="Previous card page">Previous</button><output aria-live="polite"></output><button class="quiet-button" data-next aria-label="Next card page">Next</button></div></section>
    <section class="share-settings" aria-label="Share design">
    <fieldset class="share-theme-picker"><legend class="${note ? 'share-theme-label' : 'share-visually-hidden'}">Theme</legend><div class="share-styles"></div></fieldset>
    ${note && sourceDocument.tags?.length ? `<fieldset class="share-tag-picker"><legend class="share-theme-label">Tags on card</legend><div class="share-tag-options"></div></fieldset>` : ''}
    <details class="share-refinements"><summary>Customize</summary><div class="share-customize-grid"><label>Font<select data-font aria-label="Font"><option value="theme">Theme default</option><option value="serif">Serif</option><option value="sans">Sans serif</option><option value="mono">Mono</option><option value="cursive">Cursive</option></select></label><label>Alignment<select data-alignment aria-label="Alignment"><option value="left">Left</option><option value="center">Center</option><option value="right">Right</option></select></label>
    <label>Format<select data-format aria-label="Format"></select></label><div><label class="share-toggle"><input type="checkbox" data-auto-size checked>Automatic text size</label><label class="share-size-label">Text size<input type="range" min="32" max="72" step="2" value="48" data-size aria-label="Text size"></label></div>
    <label class="share-toggle" data-images-label hidden><input type="checkbox" data-images checked>Include photos</label>
    <details class="share-details"><summary>Information</summary><label class="share-toggle"><input type="checkbox" data-date checked>Record date</label><label class="share-toggle"><input type="checkbox" data-time>Record time</label><label class="share-toggle" data-location-control hidden><input type="checkbox" data-location>Include location</label><label class="share-toggle"><input type="checkbox" data-count>Selection count</label><label class="share-toggle"><input type="checkbox" data-signature checked>Tormie signature</label><div data-journey-controls hidden><label class="share-toggle"><input type="checkbox" data-notes>Total notes</label><label class="share-toggle"><input type="checkbox" data-days>Days of notes</label><p class="share-scope">Calendar days since your earliest note, including the first day.</p><p data-stats-status role="status" class="share-scope"></p><button type="button" class="quiet-button" data-retry-stats hidden>Retry statistics</button></div><label class="share-toggle"><input type="checkbox" data-name>Show name</label><label>Display name<input type="text" data-display-name aria-label="Display name" maxlength="160" autocomplete="off"></label><p class="share-scope">Only the information enabled above is included.</p></details>
    <details class="share-readable"><summary>${note ? 'Read original text' : 'Read selected text'}</summary><pre></pre></details></div></details>
    <p data-status role="status" class="share-status"></p><button type="button" class="quiet-button" data-retry-preview hidden>Retry preview</button></section></div>
    <footer class="share-actions"><details class="share-export-options"><summary>More ways</summary><div class="share-export-menu">
    <button class="quiet-button" data-save>Save image</button><button class="quiet-button" data-all hidden>Save all pages</button><button class="quiet-button" data-copy>Copy text</button>
    ${note ? '<p class="share-scope">Public links unavailable</p>' : ''}</div></details>${canCopyImage ? '<button type="button" class="quiet-button" data-copy-image aria-label="Copy image">Copy image</button>' : ''}<button class="solid-button" data-share>${exportFile ? 'Share image' : 'Download image'}</button></footer>`;
  doc.body.append(dialog);
  const $ = selector => dialog.querySelector(selector), canvas = $('canvas');
  const shareAction = $('[data-share]');
  let shareCurrent = Boolean(exportFile);
  const copyImage = $('[data-copy-image]');
  const editor = $('#shareCardText'), reset = $('[data-reset-text]'), preview = $('.share-canvas-scroll');
  const proof = $('.share-proof'), paperEditor = $('.share-paper-editor'), editText = $('[data-edit-text]');
  const fit = $('[data-fit]'), dimensions = $('.share-dimensions');
  let composing = false, editing = false, fitCard = false, readingPosition = 0;
  let disposed = false, revision = 0, timer, busy = false, pages = [], index = 0, currentBlob = null, layoutDirty = false;
  // Keep the exported image in the language shown when its preview was opened.
  const {lang:language}=presentation({origin:preferenceScope||location.origin,userId:ownerID,workspaceKey});
  let options = { language, style: defaultShareStyle(document), font: 'theme', alignment: 'left', format: 'auto', textSize: 0, showsDate: true, showsTime: false, showsCount: false, showsSignature: true, includesImages: true, showsNotes: false, showsDays: false, showsName: false, displayName: '' };
  const preferenceScopeKey = ownerID ? JSON.stringify([preferenceScope || location.origin, ownerID]) : null;
  const preferenceKey = preferenceScopeKey && 'tormie.share-information.v2:' + preferenceScopeKey;
  const commonInformationFlags = ['showsDate','showsTime','showsCount','showsSignature','showsName'];
  const informationFlags = [...commonInformationFlags, 'showsNotes', 'showsDays'];
  try {
    const current = preferenceKey && JSON.parse(localStorage.getItem(preferenceKey));
    const legacy = !current && preferenceScopeKey && JSON.parse(localStorage.getItem('tormie.share-information.v1:' + preferenceScopeKey));
    const saved = current || legacy;
    if (saved) {
      // V1 wrote the enabled totals whenever an unrelated preference changed.
      for (const key of current ? informationFlags : commonInformationFlags) {
        if (typeof saved[key] === 'boolean') options[key] = saved[key];
      }
      options.displayName = shareDisplayName(saved.displayName);
    }
  } catch { /* Storage can be unavailable; sharing still works. */ }
  if (document.kind !== 'note') options.showsNotes = options.showsDays = false;
  const rememberInformation = () => {
    if (!preferenceKey || !alive()) return;
    try { const saved = JSON.parse(localStorage.getItem(preferenceKey) || '{}'); for (const key of informationFlags) if (document.kind === 'note' || !['showsNotes', 'showsDays'].includes(key)) saved[key] = options[key]; saved.displayName = shareDisplayName(options.displayName); localStorage.setItem(preferenceKey, JSON.stringify(saved)); } catch {}
  };
  let loadingFont = false, activePhoto = null;
  const photoQueue = [];
  const abort = new AbortController(), attachments = document.blocks.flatMap(block => block.images || []);
  const photoFeedback = $('[data-photo-feedback]'), photoStatus = $('[data-photo-status]'), withoutPhotos = $('[data-text-only]');
  const photosBlocked = () => options.includesImages && attachments.some(asset => !asset.excluded && !asset.bitmap);
  const photoRows = attachments.map((asset, index) => {
    asset.number = index + 1;
    const row = doc.createElement('li'), label = doc.createElement('span');
    const retry = doc.createElement('button'), remove = doc.createElement('button');
    row.hidden = true;
    retry.type = remove.type = 'button';
    retry.className = remove.className = 'quiet-button';
    retry.textContent = 'Retry'; retry.setAttribute('aria-label', `Retry photo ${asset.number}`);
    remove.textContent = 'Remove from card'; remove.setAttribute('aria-label', `Remove photo ${asset.number} from card`);
    retry.onclick = () => void prepareImages([asset]);
    remove.onclick = () => {
      asset.excluded = true;
      if (activePhoto?.asset === asset) activePhoto.cancel();
      update(true, true);
      const next = photoRows.find(item => !item.row.hidden && !item.remove.disabled);
      (next?.remove || ($('[data-share]').disabled ? $('[data-close]') : $('[data-share]'))).focus();
    };
    row.append(label, retry, remove);
    $('[data-photo-issues]').append(row);
    return { asset, row, label, retry, remove };
  });
  function photoControls() {
    const pending = options.includesImages && attachments.some(asset => !asset.excluded && !asset.bitmap && !asset.failed);
    let failed = 0;
    for (const { asset, row, label, retry, remove } of photoRows) {
      row.hidden = !options.includesImages || asset.excluded || (!asset.failed && activePhoto?.asset !== asset);
      if (row.hidden) continue;
      if (asset.failed) failed++;
      const message = `Photo ${asset.number} of ${attachments.length} ${asset.failed ? 'couldn’t load.' : 'is preparing…'}`;
      if (label.textContent !== message) label.textContent = message;
      retry.hidden = !asset.failed;
      retry.disabled = busy;
      remove.disabled = busy;
    }
    photoFeedback.hidden = !pending && !failed;
    const message = pending ? 'Preparing photos…' : failed ? 'Review the photos that couldn’t load before sharing.' : '';
    if (photoStatus.textContent !== message) photoStatus.textContent = message;
    withoutPhotos.hidden = !failed || !documentText(document).trim();
    withoutPhotos.disabled = busy;
  }
  $('[data-journey-controls]').hidden = document.kind !== 'note';
  $('[data-images-label]').hidden = !attachments.length;
  const urls = new Set(), revokeTimers = new Set();
  const alive = () => !disposed && isCurrent();
  const frame = $('.share-canvas-frame');
  function readingProgress() {
    if (!note || editing || fitCard || !pages.length) return;
    const { scrollHeight, clientHeight, scrollTop } = preview;
    const scrolls = scrollHeight > clientHeight + 1;
    fit.hidden = !scrolls;
    frame.classList.toggle('is-scrollable', scrolls && preview.clientWidth === preview.offsetWidth);
    if (scrolls) {
      frame.style.setProperty('--visible', clientHeight / scrollHeight * 100 + '%');
      frame.style.setProperty('--read', Math.max(0, Math.min(scrollTop, scrollHeight - clientHeight)) / scrollHeight * 100 + '%');
    }
  }
  function previewMode() {
    const canZoom = pages.length && canvas.height > canvas.width;
    const isLong = note ? canZoom && !fitCard : pages.length && canvas.height > 2000;
    proof.classList.toggle('is-long', isLong);
    frame.hidden = editing || !pages.length;
    frame.classList.remove('is-scrollable');
    $('.share-pages').hidden = editing || pages.length < 2;
    if (!editor) return;
    proof.style.setProperty('--share-ratio', canvas.width / canvas.height);
    dimensions.hidden = editing || !pages.length;
    dimensions.textContent = canvas.width + ' × ' + canvas.height + ' px';
    fit.hidden = editing || !canZoom;
    fit.textContent = fitCard ? 'Reading width' : 'Fit card';
    if (isLong) readingProgress();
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
  const status = text => {
    if (!alive()) return;
    const label = $('[data-status]');
    label.classList.toggle('share-visually-hidden', text === 'Image copied.');
    label.textContent = text;
  };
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
  // A modal's backdrop targets the dialog too; padding inside its bounds does not dismiss.
  // Wait for click so the complete gesture remains in the modal before restoring focus.
  const onBackdrop = event => {
    const bounds = dialog.getBoundingClientRect();
    return event.target === dialog && (event.clientX < bounds.left || event.clientX >= bounds.right || event.clientY < bounds.top || event.clientY >= bounds.bottom);
  };
  let backdropPointer = null, backdropClick = false;
  dialog.addEventListener('pointerdown', event => {
    backdropClick = false;
    backdropPointer = event.button === 0 && onBackdrop(event) ? event.pointerId : null;
    if (onBackdrop(event)) event.stopPropagation();
  }, { signal: abort.signal });
  dialog.addEventListener('pointerup', event => {
    backdropClick = backdropPointer === event.pointerId && onBackdrop(event);
    backdropPointer = null;
    if (onBackdrop(event)) event.stopPropagation();
  }, { signal: abort.signal });
  dialog.addEventListener('pointercancel', () => { backdropPointer = null; backdropClick = false; }, { signal: abort.signal });
  dialog.addEventListener('click', event => {
    const dismiss = backdropClick && event.button === 0 && onBackdrop(event);
    backdropClick = false;
    if (!onBackdrop(event)) return;
    event.preventDefault(); event.stopPropagation();
    if (dismiss) dispose();
  }, { signal: abort.signal });
  $('.share-readable pre').textContent = documentText(sourceDocument);
  const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
  function updateSamples() {
    const excerpt = document.blocks.find(block => block.text.trim());
    const { title, text } = excerpt ? shareProjection(excerpt, !!note) : { title: '', text: 'Tormie' };
    const body = text.slice(title.length).trim();
    function shorten(text, limit) {
      let sample = '';
      for (const { segment } of segmenter.segment(text)) {
        if (!limit--) break;
        sample += segment;
      }
      return sample;
    }
    const heading = shorten(title, 40), words = shorten(body, 96);
    for (const sample of dialog.querySelectorAll('.share-style-sample-text')) {
      sample.textContent = words;
      if (heading) {
        const strong = doc.createElement('strong');
        strong.textContent = heading;
        sample.prepend(strong);
      }
    }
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
    const resize = new ResizeObserver(readingProgress);
    resize.observe(preview);
    abort.signal.addEventListener('abort', () => resize.disconnect(), { once: true });
    preview.addEventListener('scroll', readingProgress, { passive: true, signal: abort.signal });
    fit.onclick = () => {
      if (!fitCard) readingPosition = preview.scrollTop;
      fitCard = !fitCard;
      previewMode();
      preview.scrollTop = fitCard ? 0 : readingPosition;
    };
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
  const recentKey=note&&workspaceKey&&preferenceScopeKey?'tormie.note-theme:'+preferenceScopeKey:null;
  let recent;
  try{if(recentKey)recent=localStorage.getItem(recentKey);}catch{}
  const themes=[...SHARE_STYLES].sort((a,b)=>Number(b.id===recent)-Number(a.id===recent));
  for (const style of themes) {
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
    button.onclick = () => { options.style = style.id; try{if(recentKey&&alive())localStorage.setItem(recentKey,style.id);}catch{} update(true); }; $('.share-styles').append(button);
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
  withoutPhotos.onclick = () => {
    options.includesImages = false; $('[data-images]').checked = false; update(true);
    $('[data-close]').focus();
  };
  $('[data-retry-preview]').onclick = () => update(true);
  $('[data-format]').onchange = event => { options.format = event.target.value; update(true); };
  $('[data-size]').oninput = event => { options.textSize = Number(event.target.value); $('[data-auto-size]').checked = false; queueReflow(); };
  for (const [key, option] of [['date','showsDate'], ['time','showsTime'], ['count','showsCount'], ['signature','showsSignature'], ['notes','showsNotes'], ['days','showsDays'], ['name','showsName']]) {
    $('[data-' + key + ']').checked = options[option];
    $('[data-' + key + ']').onchange = event => { options[option] = event.target.checked; rememberInformation(); update(true); };
  }
  $('[data-location-control]').hidden = !document.location;
  $('[data-location]').onchange = event => { options.showsLocation = event.target.checked; update(true); };
  $('[data-display-name]').value = options.displayName;
  $('[data-display-name]').oninput = event => { options.displayName = shareDisplayName(event.target.value); rememberInformation(); update(true); };
  let statsLoading = false, pendingStats = null;
  function applyStatistics(stats) {
    options.journeyStats = stats;
    $('[data-stats-status]').textContent = shareJourney(stats, { showsNotes: true, showsDays: true });
    if (options.showsNotes || options.showsDays) update(true);
    else controls();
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
  $('[data-previous]').onclick = () => { index--; readingPosition = preview.scrollTop = 0; update(); };
  $('[data-next]').onclick = () => { index++; readingPosition = preview.scrollTop = 0; update(); };
  function controls() {
    for (const action of dialog.querySelectorAll('.share-actions button:not([data-copy])')) action.disabled = editing || busy || loadingFont || photosBlocked() || !pages.length || !currentBlob;
    $('[data-copy]').disabled = composing || !documentText(document).trim();
    if (editor) {
      editor.readOnly = busy;
      editText.disabled = busy || composing;
      reset.disabled = busy || composing || document === sourceDocument;
    }
    $('[data-previous]').disabled = busy || composing || layoutDirty || loadingFont || index === 0;
    $('[data-next]').disabled = busy || composing || layoutDirty || loadingFont || index + 1 >= pages.length;
    for (const input of dialog.querySelectorAll('.share-settings input, .share-settings select, .share-style, [data-retry-preview], [data-retry-stats]')) input.disabled = busy;
    photoControls();
  }
  function update(reflow = false, keepPage = false) {
    if (!alive()) { dispose(); return; }
    if (composing) return;
    try {
      revision++; clearTimeout(timer);
      currentBlob = null;
      if (copyImage) copyImage.textContent = 'Copy image';
      controls();
      $('[data-retry-preview]').hidden = true;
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
          if (alive() && revision === requestedRevision) { loadingFont = false; update(true, keepPage); }
        }).catch(() => { if (alive() && revision === requestedRevision) { loadingFont = false; $('[data-retry-preview]').hidden = false; status('Template font didn’t load. Choose another template or select this one to retry.'); controls(); } });
        return;
      }
      loadingFont = false;
      if (reflow || layoutDirty || !pages.length) {
        const ctx = canvas.getContext('2d'); if (!ctx) throw new Error('Image rendering is unavailable.');
        const hasText = documentText(document).trim();
        const hasPhotos = options.includesImages && attachments.some(asset => !asset.excluded);
        let activeFont;
        const measure = (value, font) => {
          if (activeFont !== font) { ctx.font = font; activeFont = font; }
          return ctx.measureText(value).width;
        };
        pages = hasText || hasPhotos ? layoutCards(document, options, measure, value => measure(value, shareTagFont(geometry))) : [];
        index = keepPage ? Math.min(index, Math.max(0, pages.length - 1)) : 0;
        if (!keepPage) readingPosition = preview.scrollTop = 0;
        layoutDirty = false;
      }
      $('[data-all]').hidden = pages.length < 2;
      if (!pages.length) {
        canvas.width = canvas.height = 1;
        previewMode();
        status('Add text or include photos to make a share card.');
        controls();
        return;
      }
      if (options.textSize === 0) $('[data-size]').value = pages[index].geometry.fontSize;
      renderCard(canvas, document, options, pages, index);
      currentBlob = null;
      const encodingRevision = revision;
      if (!photosBlocked()) png(canvas).then(blob => {
        if (!alive() || revision !== encodingRevision) return;
        currentBlob = blob;
        shareCurrent = Boolean(exportFile) || canShareFile(pngFile(blob, index));
        shareAction.textContent = shareCurrent ? 'Share image' : 'Download image';
        controls();
      }).catch(error => { if (alive() && revision === encodingRevision) { $('[data-retry-preview]').hidden = false; status(error.message); controls(); } });
      previewMode();
      $('.share-pages output').textContent = `${index + 1} / ${pages.length}`;
      $('[data-all]').textContent = `Save all ${pages.length} pages`;
      status(''); controls();
    } catch (error) { pages = []; currentBlob = null; $('[data-retry-preview]').hidden = false; controls(); status(error.message + ' Change a style or format to try again.'); }
  }
  function download(blob, page) {
    const url = URL.createObjectURL(blob); urls.add(url);
    const link = doc.createElement('a'); link.href = url; link.download = `Tormie-${String(page + 1).padStart(3, '0')}.png`;
    doc.body.append(link); link.click(); link.remove();
    const timer = setTimeout(() => { URL.revokeObjectURL(url); urls.delete(url); revokeTimers.delete(timer); }, 60000); revokeTimers.add(timer);
  }
  async function exportImage({ share = false, all = false, copy = false } = {}) {
    if (!alive()) { dispose(); return; }
    if (editing || busy || loadingFont || photosBlocked() || !pages.length || !currentBlob) return;
    if (copyImage) copyImage.textContent = 'Copy image';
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
        const file = pngFile(blob, page);
        if (exportFile) {
          const result = await exportFile({ blob, filename: file.name, share, copy, isCurrent: () => alive() && expected === revision });
          if (!alive() || expected !== revision) { dispose(); return; }
          if (result?.cancelled) { status(''); return; }
          if (copy) copyImage.textContent = 'Copied';
          status(copy ? 'Image copied.' : share ? '' : 'Image saved.');
        } else if (share && canShareFile(file)) {
          // Some browsers lose transient activation while encoding. Their error
          // remains visible and Save image is always a usable separate action.
          await navigator.share({ files: [file] });
        } else { download(blob, page); status(share ? 'Image prepared for download. File sharing isn’t available in this browser.' : 'Image prepared for download.'); }
        await new Promise(resolve => setTimeout(resolve, 0));
      }
      if (all) status(exportFile ? 'Images saved.' : 'Images prepared for download. Allow multiple downloads if your browser asks.');
    } catch (error) {
      if (error.name === 'AbortError') status('');
      else status(copy ? 'Copy didn’t finish. Try again or choose Save image.' : 'Sharing didn’t finish. Try again or choose Save image.');
    } finally { if (all) output.width = output.height = 1; if (alive()) { busy = false; if (pendingStats) { const stats = pendingStats; pendingStats = null; applyStatistics(stats); } else controls(); } }
  }
  if (copyImage) copyImage.onclick = () => {
    $('.share-export-options').open = false;
    return exportImage({ copy: true });
  };
  shareAction.onclick = () => exportImage({ share: shareCurrent });
  $('[data-save]').onclick = () => exportImage();
  $('[data-all]').onclick = () => exportImage({ all: true });
  $('[data-copy]').onclick = async () => {
    if (!alive()) { dispose(); return; }
    try { await navigator.clipboard.writeText(documentText(document)); status('Copied selected text.'); }
    catch { status(note ? 'Copy didn’t finish. Select and copy the card text directly.' : 'Copy didn’t finish. Open Read selected text to copy your words.'); }
  };
  async function prepareImages(selected = attachments) {
    if (!alive()) return;
    for (const asset of selected) asset.failed = false;
    photoQueue.unshift(...selected);
    if (options.includesImages) update(true, true);
    if (activePhoto) return;
    while (photoQueue.length && alive()) {
      const asset = photoQueue.shift();
      if (asset.bitmap || asset.excluded) continue;
      const request = new AbortController(), cancel = () => request.abort();
      activePhoto = { asset, cancel };
      controls();
      abort.signal.addEventListener('abort', cancel, { once: true });
      const photoTimer = setTimeout(cancel, 24_000);
      try {
        const loaded = await loadImage(asset, { signal: request.signal });
        if (alive() && !asset.excluded) Object.assign(asset, loaded);
        else loaded.bitmap?.close?.();
      } catch {
        if (alive() && !asset.excluded) asset.failed = true;
      } finally {
        clearTimeout(photoTimer);
        abort.signal.removeEventListener('abort', cancel);
        activePhoto = null;
      }
      if (alive() && options.includesImages && !asset.excluded) update(true, true);
    }
    if (alive()) controls();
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
