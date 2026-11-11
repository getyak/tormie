import { escapeHTML as esc } from './api.mjs';
import { formatFileSize } from './workspace-composer.mjs';

// Selection is an unsent, account-owned draft. It performs no upload or model call.
export function mountChatAttachments({ root, picker, button, onChange, onError, sourceCount }) {
  let files = [], disposed = false;
  const render = () => {
    if (disposed) return;
    root.hidden = !files.length;
    root.innerHTML = files.map(item => `<div class="aui-draft-file" data-chat-file="${item.id}">${/^image\/(png|jpeg|webp|gif)$/.test(item.mime) ? `<img src="${esc(item.url)}" alt="Unsent attachment">` : ''}<div><strong>${esc(item.filename)}</strong><span>${esc(formatFileSize(item.blob.size))} · not sent</span></div><button type="button" data-remove-chat-file="${item.id}" aria-label="Remove ${esc(item.filename)}">×</button></div>`).join('');
    root.querySelectorAll('[data-remove-chat-file]').forEach(button => button.onclick = () => clear([button.dataset.removeChatFile]));
    onChange(files.length);
  };
  function clear(ids = files.map(item => item.id)) {
    for (const item of files) if (ids.includes(item.id)) URL.revokeObjectURL(item.url);
    files = files.filter(item => !ids.includes(item.id)); render();
  }
  button.onclick = () => picker.click();
  picker.onchange = () => {
    const picked = [...picker.files]; picker.value = '';
    if (picked.some(file => !file.size)) { onError('Choose a file with content. Nothing was added.'); return; }
    if (files.length + picked.length + sourceCount() > 20) { onError('Use at most 20 attachments and source references in one message.'); return; }
    if (picked.some(file => file.size > 20 * 1024 * 1024)) { onError('Choose files smaller than 20 MB. Nothing was added.'); return; }
    files.push(...picked.map(blob => ({ id: crypto.randomUUID(), recordId: crypto.randomUUID(), recordKey: crypto.randomUUID(), key: crypto.randomUUID(), filename: blob.name, mime: blob.type || 'application/octet-stream', blob, url: URL.createObjectURL(blob), capturedAt: new Date().toISOString() })));
    render();
  };
  return { get items() { return [...files]; }, clear,
    dispose() { clear(); disposed = true; button.onclick = null; picker.onchange = null; } };
}
