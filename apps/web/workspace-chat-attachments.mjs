import { chatAttachment } from './chat-attachment.mjs';
import { activeTranslator } from './interface-language.mjs';
const say = (key, args) => activeTranslator()(key, args);

// Selection is an unsent, account-owned draft. It performs no upload or model call.
export function mountChatAttachments({ root, picker, button, onChange, onError, sourceCount }) {
  let files = [], disposed = false;
  const tiles = new Map();
  const render = () => {
    if (disposed) return;
    root.hidden = !files.length;
    for (const file of files) {
      if (tiles.has(file.id)) continue;
      const tile = chatAttachment(file, file.url, { remove: id => clear([id]) });
      tiles.set(file.id, tile);
      root.append(tile.row);
    }
    root.scrollLeft = root.scrollWidth;
    onChange(files.length);
  };
  function clear(ids = files.map(item => item.id)) {
    for (const item of files) if (ids.includes(item.id)) {
      const tile = tiles.get(item.id);
      tile?.close();
      tile?.row.remove();
      tiles.delete(item.id);
      URL.revokeObjectURL(item.url);
    }
    files = files.filter(item => !ids.includes(item.id)); render();
  }
  button.onclick = () => picker.click();
  picker.onchange = () => {
    const picked = [...picker.files]; picker.value = '';
    if (picked.some(file => !file.size)) { onError(say('chatfiles.empty')); return; }
    if (files.length + picked.length + sourceCount() > 20) { onError(say('chatfiles.limit')); return; }
    if (picked.some(file => file.size > 20 * 1024 * 1024)) { onError(say('chatfiles.size')); return; }
    files.push(...picked.map(blob => ({ id: crypto.randomUUID(), recordId: crypto.randomUUID(), recordKey: crypto.randomUUID(), key: crypto.randomUUID(), filename: blob.name, mime: blob.type || 'application/octet-stream', blob, url: URL.createObjectURL(blob), capturedAt: new Date().toISOString() })));
    render();
  };
  return { get items() { return [...files]; }, clear,
    dispose() { clear(); disposed = true; button.onclick = null; picker.onchange = null; } };
}
