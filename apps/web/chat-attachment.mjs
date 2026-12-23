import { icon } from './desktop-icons.mjs';
import { activeTranslator } from './interface-language.mjs';
const say = (key, args) => activeTranslator()(key, args);
import { formatFileSize } from './workspace-composer.mjs';

// A local view of one unsent original. The owning draft manages the object URL.
export function chatAttachment(item, url, { remove, download, transcribe, deferred } = {}) {
  const { filename, mime, id } = item;
  const type = mime.split('/')[0];
  const size = formatFileSize(item.blob.size);
  const extension = filename.match(/\.([a-z0-9]{1,8})$/i)?.[1].toUpperCase();
  const node = (tag, className, text) => {
    const el = document.createElement(tag);
    el.className = className;
    if (text) el.textContent = text;
    return el;
  };
  function action(className, label, handler) {
    const button = node('button', className);
    button.type = 'button';
    button.title = label;
    button.setAttribute('aria-label', label);
    button.onclick = handler;
    return button;
  }
  const row = node('li', 'chat-attachment');
  row.dataset.chatFile = id;
  const open = action('chat-attachment-open', say('ios.attPreviewName', { name: filename }), preview);
  open.dataset.focusKey = id + '-preview';
  open.setAttribute('aria-haspopup', 'dialog');
  const discard = action('chat-attachment-remove', say('capture.removeName', { name: filename }), () => remove(id));
  discard.dataset.focusKey = id + '-remove';
  discard.innerHTML = icon('close', 12);
  row.append(open, discard);

  function file() {
    const glyph = node('span', 'chat-attachment-icon');
    glyph.innerHTML = icon(type === 'audio' ? 'mic' : type === 'video' ? 'video' : 'file', 21);
    const description = node('span', 'chat-attachment-description');
    const title = node('bdi', 'chat-attachment-name', filename);
    description.append(title, node('span', 'chat-attachment-size', [extension, size].filter(Boolean).join(' · ')));
    open.replaceChildren(glyph, description);
    row.removeAttribute('data-photo');
  }
  if (type === 'image') {
    const photo = node('img', 'chat-attachment-photo');
    photo.alt = '';
    photo.onerror = file;
    photo.src = url;
    row.dataset.photo = '';
    open.append(photo);
  } else file();

  let dialog;
  function close() {
    if (!dialog) return;
    dialog.onclose = null;
    dialog.close();
    dialog.remove();
    dialog = null;
  }
  function preview() {
    if (dialog || !row.isConnected) return;
    dialog = node('dialog', 'chat-attachment-preview');
    dialog.setAttribute('aria-label', say('ios.attPreviewName', { name: filename }));
    const header = node('div', 'chat-attachment-header');
    const done = action('chat-attachment-close', say('attachment.closePreview'), close);
    done.innerHTML = icon('close', 18);
    header.append(node('bdi', 'chat-attachment-title', filename), done);
    dialog.append(header);
    if (row.hasAttribute('data-photo') || type === 'video' || type === 'audio') {
      const media = node(type === 'image' ? 'img' : type, 'chat-attachment-media');
      if (type === 'image') media.alt = filename;
      else { media.controls = true; media.preload = 'metadata'; media.playsInline = true; }
      media.onerror = () => media.replaceWith(node('p', '', say('attachment.previewUnavailable')));
      media.src = url;
      dialog.append(media);
    }
    const footer = node('div', 'chat-attachment-footer');
    const save = download?.() || Object.assign(node('a', '', say('capture.downloadOriginal')), { href: url, download: filename });
    footer.append(node('span', '', size), save);
    dialog.append(footer);
    if (transcribe && (type === 'video' || type === 'audio')) {
      const label = deferred ? say('capture.transcribeAfterSending') : item.transcript ? say('ios.cardTranscribeAgain') : say('capture.createTranscript');
      if (item.transcript) dialog.append(node('p', '', say('capture.derivedTranscript') + ' · ' + item.transcript.text));
      if (item.transcriptionRequested) dialog.append(node('p', '', say('capture.transcriptionForSend')));
      else {
        const request = action('chat-attachment-transcribe', label, () => { close(); transcribe(); });
        request.textContent = label;
        dialog.append(request, node('p', '', deferred ? say('attachment.transcriptionStarts') : say('capture.transcriptionSends')));
      }
    }
    dialog.onclose = close;
    dialog.setAttribute('closedby', 'any');
    dialog.onkeydown = event => { if (event.key === 'Escape') event.stopPropagation(); };
    document.body.append(dialog);
    dialog.showModal();
  }
  return { row, close };
}
