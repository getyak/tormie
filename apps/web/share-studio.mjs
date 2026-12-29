import { installReadingLinks } from './share-links.mjs';
import { mountComposer } from './share-compose.mjs';
import { clock } from './share-editions.mjs';
import {presentation,translator,activeTranslator} from './interface-language.mjs';
import { imagePreviewURL } from './api.mjs';
import { shareProjection } from './share-markdown.mjs';
import { SHARE_STYLES, SHARE_FORMATS, cardSettings, layoutCards, documentText, shareMetadata, shareTemplate, defaultShareStyle, automaticPhotoLayout, shareJourney, shareFooterLayout, shareDisplayName, shareTagFont } from './share-core.mjs';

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
  if (line.section && y > geometry.top) {
    ctx.globalAlpha = .26;
    ctx.fillRect(left, y - Math.round(size * .45), contentWidth, 2);
    ctx.globalAlpha = 1;
  }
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
    if ((run.bold || run.metric || line.heading) && run.font.includes('"Tormie ')) {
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
  const t=translator(options?.language||'en');
  const page = pages[index];
  if (!page) throw new Error(activeTranslator()('share.choosePage'));
  const g = page.geometry || cardSettings(options, document), { style } = g;
  canvas.width = g.width; canvas.height = g.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error(activeTranslator()('share.renderUnavailableBrowser'));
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
      ctx.fillText(t('share.photoPlaceholder',{number:image.number}), image.x + image.width / 2, image.y + image.height / 2);
    }
  }
  ctx.textBaseline = 'top'; ctx.font = '500 28px -apple-system, BlinkMacSystemFont, sans-serif';
  ctx.fillStyle = style.accent;
  const textX = g.alignment === 'center' ? g.left + g.contentWidth / 2 : g.alignment === 'right' ? g.left + g.contentWidth : g.left;
  ctx.textAlign = g.alignment;
  const columnX = dx=>page.columnWidth ? g.left+(dx||0)+(g.alignment==='center'?page.columnWidth/2:g.alignment==='right'?page.columnWidth:0) : textX;
  for (const label of page.labels) ctx.fillText(label.text, columnX(label.dx), label.y,page.columnWidth||g.contentWidth);
  ctx.textAlign='left';
  if(page.divider) {
    const {kicker,figures,cover}=page.divider;
    ctx.font='500 27px Menlo, monospace';
    ctx.fillText(kicker,g.left,g.top);
    ctx.fillRect(g.left,g.top+55,g.contentWidth,2);
    if(cover){
      const available=g.bottom-(page.lines.at(-1)?.y||g.top)-130;
      const poster=options.edition==='poster';
      const rowHeight=poster?Math.min(204,Math.max(112,available/3)):68;
      const rows=figures.slice(0,Math.max(0,Math.floor(available/rowHeight)));
      rows.forEach((row,i)=>{
        const y=g.bottom-rowHeight*(rows.length-i);
        const parts=poster && row.match(/^[•·*\s-]*([\d,.]+%?)\s*(.+)$/u);
        if(parts){
          ctx.globalAlpha=.4;ctx.fillRect(g.left,y,g.contentWidth,2);ctx.globalAlpha=1;
          ctx.font='600 '+Math.min(rowHeight*.6,100)+'px -apple-system,sans-serif';
          ctx.fillStyle=style.ink;ctx.fillText(parts[1],g.left,y+rowHeight*.18,g.contentWidth*.46);
          ctx.fillStyle=style.accent;ctx.font='500 36px -apple-system,sans-serif';ctx.textAlign='right';
          ctx.fillText(parts[2],g.left+g.contentWidth,y+rowHeight*.37,g.contentWidth*.49);
          ctx.textAlign='left';return;
        }
        ctx.fillRect(g.left,y-18,g.contentWidth,1);
        ctx.font='500 38px -apple-system, sans-serif';
        ctx.fillText(row,g.left,y,g.contentWidth);
      });
    }else{
      ctx.fillRect(g.left,g.bottom-36,54,5);
    }
  }
  if(document.span!=null) {
    ctx.font='500 70px '+g.font.replace(/^\d+px /,'');
    ctx.fillText(t('share.apart',{count:document.span}),g.left,g.top-160,g.contentWidth);
    ctx.fillRect(g.left,g.top-52,g.contentWidth,2);
    if(page.columnWidth)ctx.fillRect(540,g.top,1,g.bottom-g.top);
  }
  if(options.wave){
    const {bins,duration}=options.wave;
    const step=g.contentWidth/bins.length;
    ctx.font='500 27px Menlo, monospace';
    ctx.fillText(t('share.voice'),g.left,g.top-216);
    ctx.textAlign='right';ctx.fillText(clock(Math.ceil(duration)),g.left+g.contentWidth,g.top-216);
    bins.forEach((v,i)=>{
      const h=5+v*112;
      ctx.beginPath();ctx.roundRect(g.left+i*step,g.top-104-h/2,step*.58,h,step*.29);ctx.fill();
    });
  }
  for (const line of page.lines) {
    if (line.runs) {
      ctx.textAlign = 'left';
      drawMarkdownLine(ctx,line,page.columnWidth ? {...g,left:g.left+line.dx,contentWidth:page.columnWidth}:g);
      continue;
    }
    ctx.textAlign = g.alignment;
    ctx.font = line.font || g.font; ctx.fillStyle = style.ink;
    const lineX = columnX(line.dx) + (line.indent || 0);
    if (line.emphasis==='underline'||line.emphasis==='marker') {
      const width=ctx.measureText(line.text).width;
      const x=lineX-(g.alignment==='center'?width/2:g.alignment==='right'?width:0);
      ctx.fillStyle=style.accent;ctx.globalAlpha=line.emphasis==='marker'?.22:.85;
      ctx.fillRect(x,line.y+g.fontSize*(line.emphasis==='marker'?.25:1.3),width,line.emphasis==='marker'?g.fontSize:3);
      ctx.globalAlpha=1;ctx.fillStyle=style.ink;
    }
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
    throw Object.assign(new Error(activeTranslator()('share.photoLoadFailed')), { status: response.status });
  }
  if (Number(response.headers.get('content-length')) > SHARE_PHOTO_LIMIT) {
    await response.body?.cancel().catch(() => {});
    throw new Error(activeTranslator()('share.photoTooLarge'));
  }
  const reader = response.body.getReader(), chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > SHARE_PHOTO_LIMIT) throw new Error(activeTranslator()('share.photoTooLarge'));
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
  if (!width || !height || width * height > SHARE_PIXEL_LIMIT) throw new Error(activeTranslator()('share.photoTooLarge'));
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
  if (!await isHEIF(blob)) throw new Error(activeTranslator()('share.photoDecodeFailed'));
  signal?.throwIfAborted();
  // The native WebKit image decoder also backs the Mac note's inline <img>.
  const url = URL.createObjectURL(blob.slice(0, blob.size, mime)), image = new Image();
  let abort;
  try {
    await new Promise((resolve, reject) => {
      abort = () => reject(signal.reason);
      signal?.addEventListener('abort', abort, { once: true });
      image.onload = resolve;
      image.onerror = () => reject(new Error(activeTranslator()('share.photoDeviceDecodeFailed')));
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
  if (!RASTER_TYPE.test(blob.type)) throw new Error(activeTranslator()('share.photoLoadFailed'));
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
  if (asset.size > SHARE_PHOTO_LIMIT) throw new Error(activeTranslator()('share.photoTooLarge'));
  const blob = await readPhotoBytes(original, { signal, headers });
  if (heif && (HEIF_TYPE.test(blob.type) || blob.type === 'application/octet-stream')) return decodeHEIF(blob, asset.mime, signal);
  return decodeRaster(blob, signal);
}

const png = canvas => new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error(activeTranslator()('share.imageSaveFailed'))), 'image/png'));
const pngFile = (blob, page) => new File([blob], `Tormie-${String(page + 1).padStart(3, '0')}.png`, { type: 'image/png' });
const canShareFile = file => typeof navigator.share === 'function' && navigator.canShare?.({ files: [file] }) === true;
export function openShareStudio({ document: sourceDocument, linkRequest, saveFile, photoOCR, audioURL=id=>"/api/v1/assets/"+encodeURIComponent(id), isCurrent = () => true, onClose = () => {}, exportFile, canCopyImage = false, ownerID, preferenceScope, workspaceKey, loadStats, loadImage = (asset, options) => readShareImage(asset, { ...options, ...(ownerID ? { headers: { "X-Tormie-User-ID": ownerID } } : {}) }) }) {
  // Preparation, omissions and bitmap lifetimes belong to this dialog only.
  sourceDocument = { ...sourceDocument, blocks: sourceDocument.blocks.map(block => block.images
    ? { ...block, images: block.images.map(image => ({ ...image })) } : block) };
  let document = sourceDocument;
  const hasContent = sourceDocument.audio?.length || sourceDocument.blocks.some(block => block.text.trim() || block.images?.length);
  const note = hasContent && sourceDocument.kind === 'note' ? sourceDocument.blocks[0] : null;
  const opener = window.document.activeElement;
  const doc = window.document;
  if(!doc.querySelector('link[href="/design/workspace-sharing.css"]')){
    const style=doc.createElement('link');style.rel='stylesheet';style.href='/design/workspace-sharing.css';doc.head.append(style);
  }
  // Keep the exported image in the language shown when its preview was opened.
  const {lang:language,t}=presentation({origin:preferenceScope||location.origin,userId:ownerID,workspaceKey});
  const dialog = doc.createElement('dialog');
  dialog.className = 'share-studio';
  dialog.setAttribute('aria-labelledby', 'shareStudioTitle');
  const canShareText = !exportFile && typeof navigator.share === 'function';
  const canCopyPNG = exportFile ? canCopyImage : typeof navigator.clipboard?.write === 'function'
    && typeof window.ClipboardItem === 'function' && window.ClipboardItem.supports?.('image/png') !== false;
  const attachments = sourceDocument.blocks.flatMap(block => block.images || []);
  dialog.innerHTML = `<header class="share-heading">
    <h2 id="shareStudioTitle">${t('share.title')}</h2>
    <div class="share-modes" role="group" aria-label="${t('share.title')}" hidden>
      <button type="button" data-card-mode aria-pressed="true">${t('share.cardMode')}</button>
      <button type="button" data-text-mode aria-pressed="false">${t('share.textMode')}</button>
    </div>
    <button type="button" class="quiet-button" data-close autofocus aria-label="${t('share.close')}">${t('share.done')}</button>
  </header>
  <div class="share-workspace">
    <section class="share-proof" aria-label="${t('share.cardPreview')}">
      <div class="share-canvas-frame"><div class="share-canvas-scroll"><canvas role="img" aria-label="${t(note?.images?.length ? 'share.cardPreviewImage' : 'share.selectedWordsPreview')}"></canvas></div></div>
      ${note ? `<div class="share-paper-editor" hidden><textarea id="shareCardText" aria-label="${t('share.cardText')}" placeholder="${t('share.cardTextPlaceholder')}" spellcheck="false"></textarea></div>` : ''}
      <div class="share-preview-tools">
        <span class="share-dimensions" hidden></span>
        <button type="button" class="quiet-button" data-fit hidden>${t('share.fitCard')}</button>
        ${note ? `<button type="button" class="quiet-button" data-reset-text hidden>${t('share.resetText')}</button>
        <button type="button" class="quiet-button" data-edit-text aria-controls="shareCardText">${t('share.editText')}</button>` : ''}
      </div>
      <div class="share-pages" hidden><button class="quiet-button" data-previous aria-label="${t('share.previousPage')}">${t('share.previous')}</button><output aria-live="polite"></output><button class="quiet-button" data-next aria-label="${t('share.nextPage')}">${t('share.next')}</button>
        <button class="quiet-button" data-all hidden>${t('share.saveAllPages')}</button></div>
    </section>
    <section class="share-settings" aria-label="${t('share.design')}">
      <div class="share-photo-feedback" data-photo-feedback hidden><p data-photo-status role="status" class="share-scope"></p><ul data-photo-issues></ul><button type="button" class="quiet-button" data-text-only hidden>${t('share.continueWithoutPhotos')}</button></div>
      <fieldset class="share-theme-picker"><legend class="share-theme-label">${t('share.theme')}</legend><div class="share-styles"></div></fieldset>
      <label class="share-setting-row">${t('share.format')}<select data-format aria-label="${t('share.format')}"></select></label>
      <div class="share-photo-picker" data-images-label hidden>
        <div class="share-setting-row">
          <label class="share-toggle"><input type="checkbox" data-images checked>${t('share.includePhotos')}</label>
          <select data-photo-layout aria-label="${t('share.photoLayout')}">
            <option value="auto"></option><option value="stack">${t('share.stack')}</option>
            <option value="grid">${t('share.grid')}</option><option value="pages">${t('share.separate')}</option>
          </select>
        </div>
        <div class="share-photos"></div>
      </div>
      <details class="share-refinements"><summary><span>${t('share.textAndAlignment')}</span><span data-type-summary></span></summary>
        <div class="share-customize-grid">
          <label>${t('share.font')}<select data-font aria-label="${t('share.font')}">
            <option value="theme">${t('share.fontTheme')}</option>
            <option value="serif">${t('share.fontSerif')}</option>
            <option value="sans">${t('share.fontSans')}</option>
            <option value="mono">${t('share.fontMono')}</option>
            <option value="cursive">${t('share.fontCursive')}</option>
          </select></label>
          <label>${t('share.alignment')}<select data-alignment aria-label="${t('share.alignment')}">
            <option value="left">${t('share.alignLeft')}</option>
            <option value="center">${t('share.alignCenter')}</option>
            <option value="right">${t('share.alignRight')}</option>
          </select></label>
          <label class="share-toggle"><input type="checkbox" data-auto-size checked>${t('share.autoTextSize')}</label>
          <label class="share-size-label">${t('share.textSize')}<input type="range" min="32" max="72" step="2" value="48" data-size aria-label="${t('share.textSize')}"></label>
        </div>
        <button type="button" class="quiet-button" data-reset-layout>${t('share.resetLayout')}</button>
      </details>
      <details class="share-details"><summary><span>${t('share.information')}</span><span data-info-summary></span></summary>
        <div class="share-info-grid">
          <label class="share-toggle"><input type="checkbox" data-date checked>${t('share.recordDate')}</label>
          <label class="share-toggle"><input type="checkbox" data-time>${t('share.recordTime')}</label>
          <label class="share-toggle" data-location-control hidden><input type="checkbox" data-location>${t('share.includeLocation')}</label>
          <label class="share-toggle"><input type="checkbox" data-count>${t('share.selectionCount')}</label>
          <label class="share-toggle"><input type="checkbox" data-signature checked>${t('share.tormieSignature')}</label>
          <div data-journey-controls hidden>
            <label class="share-toggle"><input type="checkbox" data-notes>${t('share.totalNotes')}</label>
            <label class="share-toggle"><input type="checkbox" data-days>${t('share.daysOfNotes')}</label>
            <p class="share-scope">${t('share.calendarDaysHint')}</p>
            <p data-stats-status role="status" class="share-scope"></p>
            <button type="button" class="quiet-button" data-retry-stats hidden>${t('share.retryStats')}</button>
          </div>
          <label class="share-toggle"><input type="checkbox" data-name>${t('share.showName')}</label>
          <label>${t('share.displayName')}<input type="text" data-display-name aria-label="${t('share.displayName')}" maxlength="160" autocomplete="off"></label>
          <p class="share-scope">${t('share.onlyEnabledInfo')}</p>
        </div>
      </details>
      ${note && sourceDocument.tags?.length ? `<fieldset class="share-tag-picker"><legend class="share-theme-label">${t('share.tagsOnCard')}</legend><div class="share-tag-options"></div></fieldset>` : ''}

      <details class="share-readable"><summary>${t(note ? 'share.readOriginal' : 'share.readSelected')}</summary><pre></pre></details>
    </section>
  </div>
  <section class="share-text-proof" hidden>
    <textarea readonly aria-label="${t('share.textMode')}" spellcheck="false"></textarea>
    <p class="share-scope">${t('share.textOnlyHint')}</p>
  </section>
  <div class="share-feedback"><p data-status role="status" class="share-status"></p><button type="button" class="quiet-button" data-retry-preview hidden>${t('share.retryPreview')}</button></div>
  <footer class="share-actions">
    <details class="share-export-options"><summary>${t('share.moreWays')}</summary><div class="share-export-menu">
      <button class="quiet-button" data-save>${t('share.saveImage')}</button><button class="quiet-button" data-copy>${t('share.copyText')}</button>
      ${note ? `<p class="share-scope">${t('share.publicLinksUnavailable')}</p>` : ''}
    </div></details>
    ${canCopyPNG ? `<button type="button" class="quiet-button" data-copy-image aria-label="${t('share.copyImage')}">${t('share.copyImage')}</button>` : ''}
    <div class="share-current">
      <span id="sharePageScope" data-page-scope hidden>${t('share.currentPage')}</span>
      <button class="solid-button" data-share>${exportFile ? t('share.shareImage') : t('share.downloadImage')}</button>
    </div>
  </footer>
  <footer class="share-text-actions" hidden>
    <button class="${canShareText ? 'quiet-button' : 'solid-button'}" data-copy-text>${t('share.copyText')}</button>
    ${canShareText ? `<button class="solid-button" data-share-text>${t('share.shareText')}</button>` : ''}
  </footer>`;
  doc.body.append(dialog);
  const $ = selector => dialog.querySelector(selector), canvas = $('canvas');
  const shareAction = $('[data-share]');
  let shareCurrent = Boolean(exportFile);
  const copyImage = $('[data-copy-image]');
  const editor = $('#shareCardText'), reset = $('[data-reset-text]'), preview = $('.share-canvas-scroll');
  const proof = $('.share-proof'), paperEditor = $('.share-paper-editor'), editText = $('[data-edit-text]');
  const fit = $('[data-fit]'), dimensions = $('.share-dimensions');
  let textMode = false, composing = false, editing = false, fitCard = false, readingPosition = 0;
  let disposed = false, revision = 0, timer, busy = false, pages = [], index = 0, currentBlob = null, layoutDirty = false;
  let options = { language, style: defaultShareStyle(document), font: 'theme', alignment: 'left', format: 'auto', photoLayout: 'auto', textSize: 0, showsDate: true, showsTime: false, showsCount: false, showsSignature: true, includesImages: true, showsNotes: false, showsDays: false, showsName: false, displayName: '' };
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
  const abort = new AbortController();
  const photoFeedback = $('[data-photo-feedback]'), photoStatus = $('[data-photo-status]'), withoutPhotos = $('[data-text-only]');
  const activePhotos=()=>document.blocks.flatMap(b=>b.images||[]);
  const photosBlocked = () => options.includesImages && activePhotos().some(asset => !asset.excluded && !asset.bitmap);
  const photoRows = attachments.map((asset, index) => {
    asset.number = index + 1;
    const row = doc.createElement('li'), label = doc.createElement('span');
    const retry = doc.createElement('button'), remove = doc.createElement('button');
    row.hidden = true;
    retry.type = remove.type = 'button';
    retry.className = remove.className = 'quiet-button';
    retry.textContent = t('share.retry'); retry.setAttribute('aria-label', t('share.retryPhoto',{number:asset.number}));
    remove.textContent = t('share.removeFromCard'); remove.setAttribute('aria-label', t('share.removePhoto',{number:asset.number}));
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
    const choice = doc.createElement('button');
    choice.type = 'button';
    choice.setAttribute('aria-label', t('share.includePhoto', { number: asset.number }));
    choice.hidden = true;
    choice.onclick = () => {
      asset.excluded = !asset.excluded;
      update(true, true);
    };
    $('.share-photos').append(choice);
    return { asset, row, label, retry, remove, choice };
  });
  function showThumbnail(asset, choice) {
    // Do not fetch a second rendition or retain another full-size bitmap.
    const thumb = doc.createElement('canvas');
    const scale = Math.min(1, 112 / Math.max(asset.width, asset.height));
    thumb.width = Math.max(1, Math.round(asset.width * scale));
    thumb.height = Math.max(1, Math.round(asset.height * scale));
    try {
      thumb.getContext('2d').drawImage(asset.bitmap, 0, 0, thumb.width, thumb.height);
      const image = doc.createElement('img');
      image.alt = '';
      image.src = thumb.toDataURL();
      choice.replaceChildren(image);
    } catch {
      // The decoded image can still be used if the small preview fails.
      choice.textContent = String(asset.number);
    } finally { thumb.width = thumb.height = 1; }
  }
  function photoControls() {
    const active = new Set(activePhotos());
    const pending = options.includesImages && [...active].some(asset => !asset.excluded && !asset.bitmap && !asset.failed);
    let failed = 0;
    const photoLayout = $('[data-photo-layout]');
    photoLayout.disabled = busy || !options.includesImages;
    $('.share-photos').hidden = !options.includesImages || attachments.length < 2;
    if (note && attachments.length) photoLayout.options[0].textContent = t(automaticPhotoLayout(document.blocks[0]) === 'stack' ? 'share.autoStack' : 'share.autoGrid');
    for (const { asset, row, label, retry, remove, choice } of photoRows) {
      choice.disabled = busy;
      choice.hidden = !active.has(asset) || !asset.bitmap;
      choice.setAttribute('aria-pressed', String(!asset.excluded));
      row.hidden = !active.has(asset) || !options.includesImages || asset.excluded || (!asset.failed && activePhoto?.asset !== asset);
      if (row.hidden) continue;
      if (asset.failed) failed++;
      const message = t(asset.failed ? 'share.photoFailed' : 'share.photoPreparing', { number: asset.number, total: attachments.length });
      if (label.textContent !== message) label.textContent = message;
      retry.hidden = !asset.failed;
      retry.disabled = busy;
      remove.disabled = busy;
    }
    photoFeedback.hidden = !pending && !failed;
    const message = pending ? t('share.preparingPhotos') : failed ? t('share.reviewFailedPhotos') : '';
    if (photoStatus.textContent !== message) photoStatus.textContent = message;
    withoutPhotos.hidden = !failed || !documentText(document).trim();
    withoutPhotos.disabled = busy;
  }
  const hasDate = document.date && Number.isFinite(new Date(document.date).valueOf());
  for (const key of ['date', 'time']) $(`[data-${key}]`).closest('label').hidden = !hasDate;
  $('[data-journey-controls]').hidden = document.kind !== 'note';
  $('[data-images-label]').hidden = !attachments.length;
  const urls = new Set(), revokeTimers = new Set();
  const alive = () => !disposed && isCurrent();
  const frame = $('.share-canvas-frame');
  function readingProgress() {
    if (textMode || editing || fitCard || !pages.length) return;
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
    const isLong = canZoom && !fitCard;
    proof.classList.toggle('is-long', isLong);
    frame.hidden = editing || !pages.length;
    frame.classList.remove('is-scrollable');
    $('.share-pages').hidden = editing || pages.length < 2;
    proof.style.setProperty('--share-ratio', canvas.width / canvas.height);
    dimensions.hidden = editing || !pages.length;
    dimensions.textContent = composer.draft.edited && document !== sourceDocument ? t('share.editedCopy') : canvas.width + ' × ' + canvas.height + ' px';
    if (editing) {
      dimensions.hidden = false;
      dimensions.textContent = t('share.editedCopy');
    }
    fit.hidden = editing || !canZoom;
    fit.textContent = fitCard ? t('share.readingWidth') : t('share.fitCard');
    if (isLong) readingProgress();
    if (paperEditor) paperEditor.hidden = !editing;
    if (isLong) {
      preview.tabIndex = 0;
      preview.setAttribute('role', 'region');
      preview.setAttribute('aria-label', t('share.scrollableCard'));
    } else {
      for (const attribute of ['tabindex', 'role', 'aria-label']) preview.removeAttribute(attribute);
    }
    if (!editor) return;
    reset.hidden = !editing;
    editText.textContent = editing ? t('share.doneEditing') : t('share.editText');
  }
  let cardStatus = '';
  const status = (text, forText = false) => {
    if (!forText) cardStatus = text;
    if (textMode !== forText) return;
    if (!alive()) return;
    const label = $('[data-status]');
    label.classList.toggle('share-visually-hidden', text === t('share.imageCopied'));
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
  {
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

    editor.value = note.text;
    editor.setSelectionRange(0, 0);
    const initialEditorValue = editor.value;
    function editCardText() {
      if (!alive() || busy || composing) return;
      const text = editor.value === initialEditorValue ? note.text : editor.value;
      document = composer.edit(text);
      updateSamples();
      queueReflow();
    }
    editor.oninput = editCardText;
    editor.oncompositionstart = () => { composing = true; queueReflow(); };
    editor.oncompositionend = () => { composing = false; editCardText(); };
    reset.onclick = () => {
      editor.value = composer.resetText();
      editor.setSelectionRange(0, 0);
      editor.scrollTop = 0;
      editCardText();
      editor.focus({ preventScroll: true });
    };
  }
  const recentKey=note&&workspaceKey&&preferenceScopeKey?'tormie.note-theme:'+preferenceScopeKey:null;
  let recent;
  try{if(recentKey)recent=localStorage.getItem(recentKey);}catch{}
  const styleKeys={paper:'share.stylePaper',editorial:'share.styleBook',botanical:'share.styleMarker',midnight:'share.styleNight',terracotta:'share.styleLetter',postcard:'share.styleFieldNotes',journal:'share.styleMargin',typewriter:'share.styleTypewriter'};
  const formatKeys={auto:'share.formatFit',portrait:'share.formatPortrait',square:'share.formatSquare',story:'share.formatStory'};
  const styleTitle=style=>styleKeys[style.id]?t(styleKeys[style.id]):style.title;
  const recommended=note?.images?.length?['postcard','paper','journal']:note?
    (note.text.length>220?['paper','journal','typewriter']:['editorial','terracotta','botanical']):['paper','typewriter','midnight'];
  const priority=[recent,options.style,...recommended,...SHARE_STYLES.map(v=>v.id)];
  const themes=[...SHARE_STYLES].sort((a,b)=>priority.indexOf(a.id)-priority.indexOf(b.id));
  for (const style of themes) {
    const button = doc.createElement('button'); button.type = 'button'; button.dataset.style = style.id;
    button.className = 'share-style'; button.setAttribute('aria-label', t('share.styleAria',{style:styleTitle(style)}));
    button.style.setProperty('--share-font', cardSettings({ style: style.id }).font.split("px ").slice(1).join("px "));
    button.style.setProperty('--share-paper', style.paper); button.style.setProperty('--share-ink', style.ink);
    button.style.setProperty('--share-accent', style.accent);
    if (style.marker) button.style.setProperty('--share-marker', style.marker);
    const sample = doc.createElement('span'); sample.className = 'share-style-sample'; sample.setAttribute('aria-hidden', 'true');
    const words = doc.createElement('span'); words.className = 'share-style-sample-text'; sample.append(words);
    const title = doc.createElement('span'); title.textContent = styleTitle(style);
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
  for (const format of SHARE_FORMATS) { const option = doc.createElement('option'); option.value = format.id; option.textContent = formatKeys[format.id] ? t(formatKeys[format.id]) : format.title; $('[data-format]').append(option); }
  $('[data-format]').value = 'auto';
  $('[data-auto-size]').onchange = event => { options.textSize = event.target.checked ? 0 : Number($('[data-size]').value); update(true); };
  for (const key of ['font', 'alignment']) $('[data-' + key + ']').onchange = event => { options[key] = event.target.value; update(true); };
  $('[data-photo-layout]').onchange = event => { options.photoLayout = event.target.value; update(true); };
  $('[data-reset-layout]').onclick = () => {
    options.font = $('[data-font]').value = 'theme';
    options.alignment = $('[data-alignment]').value = 'left';
    $('[data-auto-size]').checked = true;
    options.textSize = 0;
    update(true);
  };
  $('[data-images]').onchange = event => { options.includesImages = event.target.checked; update(true); };
  withoutPhotos.onclick = () => {
    options.includesImages = false; $('[data-images]').checked = false; update(true);
    $('[data-close]').focus();
  };
  $('[data-retry-preview]').onclick = () => update(true);
  $('[data-format]').onchange = event => { options.format = event.target.value; update(true, false); };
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
    $('[data-stats-status]').textContent = shareJourney(stats, { showsNotes: true, showsDays: true, language });
    if (options.showsNotes || options.showsDays) update(true);
    else controls();
  }
  async function prepareStatistics() {
    if (!note || statsLoading || !alive()) return;
    statsLoading = true; $('[data-stats-status]').textContent = t('share.loadingStats'); $('[data-retry-stats]').hidden = true;
    try {
      const stats = loadStats ? await loadStats({ signal: abort.signal }) : ownerID ? await fetch('/api/v1/records/share-stats', { credentials: 'same-origin', cache: 'no-store', redirect: 'error', signal: abort.signal, headers: { 'X-Tormie-User-ID': ownerID } }).then(response => { if (!response.ok) throw new Error(t('share.statsUnavailable')); return response.json(); }) : null;
      if (!alive()) return;
      if (!shareJourney(stats, { showsNotes: true })) throw new Error(t('share.statsUnavailable'));
      if (busy) pendingStats = stats;
      else applyStatistics(stats);
    } catch {
      if (!alive()) return;
      $('[data-stats-status]').textContent = t('share.statsUnavailableHint');
      $('[data-retry-stats]').hidden = false;
    } finally { statsLoading = false; }
  }
  $('[data-retry-stats]').onclick = prepareStatistics;
  $('[data-previous]').onclick = () => { index--; readingPosition = preview.scrollTop = 0; update(); };
  $('[data-next]').onclick = () => { index++; readingPosition = preview.scrollTop = 0; update(); };
  for (const details of dialog.querySelectorAll('.share-settings details')) {
    details.addEventListener('toggle', () => {
      if (!details.open || !alive() || textMode) return;
      const area = $('.share-settings');
      const bounds = area.getBoundingClientRect();
      const content = details.getBoundingClientRect();
      if (content.bottom > bounds.bottom) {
        area.scrollTop += Math.min(content.top - bounds.top, content.bottom - bounds.bottom) + 8;
      }
    });
  }
  const textPreview = $('.share-text-proof textarea');
  function switchMode(asText) {
    if (busy || composing || !alive() || (asText && !documentText(document).trim())) return;
    textMode = asText;
    $('.share-export-options').open = false;
    $('[data-card-mode]').setAttribute('aria-pressed', String(!asText));
    $('[data-text-mode]').setAttribute('aria-pressed', String(asText));
    $('.share-workspace').hidden = $('.share-actions').hidden = asText;
    $('.share-text-proof').hidden = $('.share-text-actions').hidden = !asText;
    if (asText) {
      textPreview.value = documentText(document);
      $('[data-do=shortCopy]').textContent=t('share.shortCopy');
    }
    else previewMode();
    status(asText ? '' : cardStatus, asText);
    controls();
  }
  $('[data-card-mode]').onclick = () => switchMode(false);
  $('[data-text-mode]').onclick = () => switchMode(true);
  function summarizeSettings() {
    const info = [
      hasDate && options.showsDate && t('share.recordDate'),
      hasDate && options.showsTime && t('share.recordTime'),
      options.showsLocation && t('share.includeLocation'),
      options.showsCount && t('share.selectionCount'),
      options.showsSignature && 'Tormie',
      options.showsNotes && t('share.totalNotes'),
      options.showsDays && t('share.daysOfNotes'),
      options.showsName && options.displayName && t('share.displayName'),
    ].filter(Boolean);
    $('[data-info-summary]').textContent = info.join(' · ') || t('share.noInfo');
    $('[data-type-summary]').textContent = [$('[data-font]').selectedOptions[0].textContent,
      $('[data-alignment]').selectedOptions[0].textContent, options.textSize ? options.textSize + ' px' : ''].filter(Boolean).join(' · ');
  }
  function controls() {
    const hasWords = !!documentText(document).trim();
    $('.share-modes').hidden = !hasWords && !editing;
    for (const button of dialog.querySelectorAll('.share-modes button, .share-text-actions button')) button.disabled = busy || composing || !hasWords;
    $('[data-page-scope]').hidden = pages.length < 2 || editing;
    if (pages.length > 1 && !editing) shareAction.setAttribute('aria-describedby', 'sharePageScope');
    else shareAction.removeAttribute('aria-describedby');
    summarizeSettings();
    const imageUnavailable = editing || busy || loadingFont || photosBlocked() || !pages.length || !currentBlob;
    for (const action of dialog.querySelectorAll('.share-actions button:not([data-copy],[data-reading-links]), [data-all]')) action.disabled = imageUnavailable;
    $('[data-copy]').disabled = composing || !hasWords;
    const links = $('[data-reading-links]');
    if (links) links.disabled = navigator.onLine === false || busy || composing || editing || !hasWords;
    $('[data-reset-layout]').disabled = busy || (options.font === 'theme' && options.alignment === 'left' && !options.textSize);
    if (editor) {
      editor.readOnly = busy;
      editText.disabled = busy || composing;
      reset.disabled = busy || composing || document === sourceDocument;
    }
    $('[data-previous]').disabled = busy || composing || layoutDirty || loadingFont || index === 0;
    $('[data-next]').disabled = busy || composing || layoutDirty || loadingFont || index + 1 >= pages.length;
    for (const input of dialog.querySelectorAll('.share-settings input, .share-settings select, .share-style, [data-retry-preview], [data-retry-stats]')) input.disabled = busy;
    photoControls();
    composer.updateUI(imageUnavailable);
  }
  function update(reflow = false, keepPage = true) {
    if (!alive()) { dispose(); return; }
    if (composing) return;
    try {
      revision++; clearTimeout(timer);
      // Text, copy and links must reflect edits even if a template font never loads.
      const previousWords = textMode ? documentText(document) : null;
      document = composer.project();
      if (textMode && previousWords !== documentText(document)) textPreview.value = documentText(document);
      currentBlob = null;
      if (copyImage) copyImage.textContent = t('share.copyImage');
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
        if (reflow) { frame.hidden = true; canvas.width = 1; pages = []; }
        loadingFont = true; currentBlob = null; controls(); status(t('share.preparingTemplate'));
        const requestedRevision = revision;
        void prepareShareTemplate(selectedStyle.id, options.font).then(() => {
          if (alive() && revision === requestedRevision) { loadingFont = false; update(true, keepPage); }
        }).catch(() => { if (alive() && revision === requestedRevision) { loadingFont = false; $('[data-retry-preview]').hidden = false; status(t('share.templateFontFailed')); controls(); } });
        return;
      }
      loadingFont = false;
      if (reflow || layoutDirty || !pages.length) {
        const visibleOptions=composer.renderOptions();
        const ctx = canvas.getContext('2d'); if (!ctx) throw new Error(t('share.renderUnavailable'));
        const hasText = documentText(document).trim();
        const hasPhotos = options.includesImages && document.blocks.some(block=>block.images?.some(asset=>!asset.excluded));
        let activeFont;
        const measure = (value, font) => {
          if (activeFont !== font) { ctx.font = font; activeFont = font; }
          return ctx.measureText(value).width;
        };
        pages = hasText || hasPhotos || options.wave ? layoutCards(document, visibleOptions, measure, value => measure(value, shareTagFont(geometry))) : [];
        index = keepPage ? Math.min(index, Math.max(0, pages.length - 1)) : 0;
        if (!keepPage) readingPosition = preview.scrollTop = 0;
        layoutDirty = false;
      }
      $('[data-all]').hidden = pages.length < 2;
      if (!pages.length) {
        canvas.width = canvas.height = 1;
        previewMode();
        status(t(options.edition==='voice' && !options.wave?'share.voicePending':'share.addTextOrPhotos'));
        controls();
        return;
      }
      if (options.textSize === 0) $('[data-size]').value = pages[index].geometry.fontSize;
      renderCard(canvas, document, composer.renderOptions(), pages, index);
      currentBlob = null;
      const encodingRevision = revision;
      if (!photosBlocked()) png(canvas).then(blob => {
        if (!alive() || revision !== encodingRevision) return;
        currentBlob = blob;
        shareCurrent = Boolean(exportFile) || canShareFile(pngFile(blob, index));
        shareAction.textContent = shareCurrent ? t('share.shareImage') : t('share.downloadImage');
        controls();
      }).catch(error => { if (alive() && revision === encodingRevision) { $('[data-retry-preview]').hidden = false; status(error.message); controls(); } });
      previewMode();
      $('.share-pages output').textContent = `${index + 1} / ${pages.length}`;
      $('[data-all]').textContent = t('share.saveAllPagesCount',{count:pages.length});
      status(''); controls();
    } catch (error) { pages = []; currentBlob = null; $('[data-retry-preview]').hidden = false; controls(); status(error.message + t('share.tryAnotherStyle')); }
  }
  function download(blob, page, filename) {
    const url = URL.createObjectURL(blob); urls.add(url);
    const link = doc.createElement('a'); link.href = url; link.download = filename || `Tormie-${String(page + 1).padStart(3, '0')}.png`;
    doc.body.append(link); link.click(); link.remove();
    const timer = setTimeout(() => { URL.revokeObjectURL(url); urls.delete(url); revokeTimers.delete(timer); }, 60000); revokeTimers.add(timer);
  }
  async function exportImage({ share = false, all = false, copy = false } = {}) {
    if (!alive()) { dispose(); return; }
    if (textMode || editing || busy || loadingFont || photosBlocked() || !pages.length || !currentBlob) return;
    if (copyImage) copyImage.textContent = t('share.copyImage');
    busy = true; controls(); const expected = revision;
    const output = all ? doc.createElement('canvas') : canvas;
    try {
      const indices = all ? pages.map((_, i) => i) : [index];
      for (const page of indices) {
        if (all) { status(t('share.savingImage',{page:page+1,total:pages.length})); renderCard(output, document, composer.renderOptions(), pages, page); }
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
          if (copy) copyImage.textContent = t('share.copied');
          status(copy ? t('share.imageCopied') : share ? '' : t('share.imageSaved'));
        } else if (copy) {
          // Use the already encoded page while the click still grants access.
          await navigator.clipboard.write([new window.ClipboardItem({ 'image/png': blob })]);
          if (!alive() || expected !== revision) return;
          copyImage.textContent = t('share.copied');
          status(t('share.imageCopied'));
        } else if (share && canShareFile(file)) {
          // Some browsers lose transient activation while encoding. Their error
          // remains visible and Save image is always a usable separate action.
          await navigator.share({ files: [file] });
        } else { download(blob, page); status(share ? t('share.downloadPreparedNoShare') : t('share.downloadPrepared')); }
        await new Promise(resolve => setTimeout(resolve, 0));
      }
      if (all) status(exportFile ? t('share.imagesSaved') : t('share.imagesDownloadPrepared'));
    } catch (error) {
      if (error.name === 'AbortError') status('');
      else status(copy ? t('share.copyFailed') : t('share.shareFailed'));
    } finally { if (all) output.width = output.height = 1; finishExport(); }
  }
  function finishExport() {
    if (!alive()) return;
    busy = false;
    if (pendingStats) { const stats = pendingStats; pendingStats = null; applyStatistics(stats); }
    else controls();
  }
  if (copyImage) copyImage.onclick = () => {
    $('.share-export-options').open = false;
    return exportImage({ copy: true });
  };
  shareAction.onclick = () => exportImage({ share: shareCurrent });
  $('[data-save]').onclick = () => exportImage();
  $('[data-all]').onclick = () => exportImage({ all: true });
  $('[data-copy]').onclick = $('[data-copy-text]').onclick = async () => {
    if (!alive()) { dispose(); return; }
    if (composing || !documentText(document).trim()) return;
    const fromText = textMode;
    try { await navigator.clipboard.writeText(textMode ? textPreview.value : documentText(document)); status(t('share.copiedSelectedText'), fromText); }
    catch {
      if (fromText && alive() && textMode) { textPreview.focus(); textPreview.select(); }
      status(t(fromText || note ? 'share.copyManualCard' : 'share.copyManualSelected'), fromText);
    }
  };
  if (canShareText) $('[data-share-text]').onclick = async () => {
    if (!alive()) { dispose(); return; }
    if (!textMode || busy || composing || !documentText(document).trim()) return;
    status('', true);
    busy = true; controls();
    try { await navigator.share({ text: textPreview.value }); }
    catch (error) { if (error.name !== 'AbortError') status(t('share.textShareError'), true); }
    finally { finishExport(); }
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
        if (alive() && !asset.excluded) {
          Object.assign(asset, loaded);
          if (attachments.length > 1) showThumbnail(asset, photoRows[asset.number - 1].choice);
        }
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
  const paint=page=>{
    const output=doc.createElement('canvas');
    renderCard(output,document,composer.renderOptions(),pages,page);
    return output;
  };
  async function save(create) {
    if(!alive()||busy||!currentBlob||editing)return;
    const expected=revision, current=()=>alive()&&expected===revision;
    busy=true;controls();$('.share-export-options').open=false;
    try {
      const [blob,ext]=await create(current);
      if(!current())return;
      const filename='Tormie.'+ext;
      if(saveFile) { if((await saveFile({blob,filename,isCurrent:current}))?.cancelled)return; }
      else download(blob,0,filename);
      if(current())status(t('share.downloadPrepared'));
    }catch(error){if(current()&&error.name!=='AbortError')status(t('share.failed'));}
    finally{finishExport();}
  }
  let lastEdition='continuous';
  const composer=mountComposer({dialog,source:sourceDocument,t,options,alive,signal:abort.signal,ownerID,
    scope:preferenceScopeKey,audioURL,save,paint,status,photoOCR,
    decodePhoto:async(file,signal)=>{
      if(file.size>SHARE_PHOTO_LIMIT)throw new Error(t('share.photoTooLarge'));
      return decodeRaster(file,signal);
    },
    state:()=>({pages,index,busy,text:documentText(document)}),
    selectPage:page=>{index=page;update();},
    refresh:keep=>{
      if(options.edition!==lastEdition){
        fitCard=['book','poster','carousel'].includes(options.edition);
        lastEdition=options.edition;
      }
      for(const key of ['format','font','alignment']) $('[data-'+key+']').value=options[key];
      $('[data-photo-layout]').value=options.photoLayout;
      $('[data-signature]').checked=options.showsSignature;
      $('[data-auto-size]').checked=!options.textSize;
      if(options.textSize)$('[data-size]').value=options.textSize;
      if(editor)editor.value=composer.firstText;
      if(editing&&composer.needsCompose())editing=false;
      composer.privacy();
      update(true,keep);updateSamples();
    }
  });
  dialog.addEventListener('click',event=>{
    if(event.target.closest('[data-style], [data-reset-layout], .share-photos button')&&!busy) composer.remember();
  },true);
  dialog.addEventListener('change',event=>{
    if(event.target.matches('[data-format],[data-font],[data-alignment],[data-photo-layout],[data-auto-size]')&&!busy) composer.remember();
  },true);
  canvas.onclick=e=>{
    const page=pages[index];if(!page||busy)return;
    const rect=canvas.getBoundingClientRect(),x=(e.clientX-rect.left)*canvas.width/rect.width,y=(e.clientY-rect.top)*canvas.height/rect.height;
    if(y>page.geometry.bottom&&!composer.draft.anonymous){
      $('.share-details').open=true;$('.share-details summary').focus();return;
    }
    if(page.images.some(i=>x>=i.x&&x<=i.x+i.width&&y>=i.y&&y<=i.y+i.height)){
      $('[data-photo-layout]').focus();return;
    }
    if(!editor||composer.needsCompose()) {
      const line=page.lines.find(l=>l.y<=y&&y<l.y+l.height&&(!page.columnWidth||x>=(l.dx||0)+page.geometry.left&&x<(l.dx||0)+page.geometry.left+page.columnWidth));
      composer.focusPart(line?.block||0);
    } else editText.click();
  };
  let finger;
  canvas.addEventListener('touchstart',e=>{finger=e.touches.length===1?e.touches[0]:null;},{passive:true});
  canvas.addEventListener('touchend',e=>{
    if(!finger||!e.changedTouches.length)return;
    const dx=e.changedTouches[0].clientX-finger.clientX,dy=e.changedTouches[0].clientY-finger.clientY;
    if(Math.abs(dx)>Math.max(56,Math.abs(dy)*1.5)) $(dx<0?'[data-next]':'[data-previous]').click();
    finger=null;
  },{passive:true});
  installReadingLinks({dialog,signal:abort.signal,controls,request:linkRequest,origin:preferenceScope||location.origin,alive,label:key=>t('share.'+key),words:()=>documentText(document)});
  composer.start();
  if (!hasContent) {
    $('.share-proof').textContent = t('share.noContent');
    $('.share-settings').hidden = true;
    $('.share-actions').hidden = true;
  } else { if (attachments.length) void prepareImages(); else update(true); }
  void prepareStatistics();
  dialog.showModal();
  return { dispose };
}
