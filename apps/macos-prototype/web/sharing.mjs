import { noteDocument, conversationDocument } from './share-core.mjs';
import { openShareStudio, readShareImage } from './share-studio.mjs';

// Identity values are snapshotted: hosts may mutate their current state object.
const identityKey = identity => identity == null ? null : typeof identity === 'string' ? identity : JSON.stringify([
  identity.origin ?? identity.serviceOrigin ?? identity.serviceURL ?? '',
  identity.accountId ?? identity.accountID ?? identity.userId ?? identity.userID ?? identity.workspaceKey ?? '',
  identity.generation ?? identity.epoch ?? 0,
]);

export function createMacSharing({ getIdentity, nativeRequest, loadStats }) {
  let studio = null, monitor = null, generation = 0;
  function dispose() {
    generation++;
    clearInterval(monitor); monitor = null;
    const current = studio; studio = null; current?.dispose();
  }
  function open(document) {
    dispose();
    const owner = identityKey(getIdentity()), expected = generation;
    const isCurrent = () => generation === expected && owner !== null && identityKey(getIdentity()) === owner;
    const retire = () => { if (generation === expected) dispose(); };
    if (!isCurrent()) return;
    studio = openShareStudio({ document, isCurrent, ownerID: getIdentity()?.userId, preferenceScope: getIdentity()?.origin, workspaceKey:getIdentity()?.workspaceKey, loadStats: loadStats || (async () => { throw new Error("Statistics unavailable"); }), loadImage: (asset, { signal }) => { const identity = getIdentity(); const url = '/api/account/assets/' + encodeURIComponent(asset.id) + '?workspace=' + encodeURIComponent(identity.workspaceKey || identity.accountId || '') + '&epoch=' + encodeURIComponent(identity.generation || 0); return readShareImage(asset, { signal, url }); }, onClose: () => {
      if (generation !== expected) return;
      clearInterval(monitor); monitor = null; studio = null;
    }, ...(nativeRequest ? { canCopyImage: true, exportFile: async ({ blob, filename, share, copy, isCurrent: currentExport }) => {
      // Encode only the current PNG; never pass source metadata to the host.
      const bytes = new Uint8Array(await blob.arrayBuffer());
      if (!currentExport()) { retire(); return { cancelled: true }; }
      let binary = '';
      for (let start = 0; start < bytes.length; start += 32768) binary += String.fromCharCode(...bytes.subarray(start, start + 32768));
      if (!currentExport()) { retire(); return { cancelled: true }; }
      const result = await nativeRequest(copy ? 'copyShareCard' : share ? 'shareCard' : 'saveShareCard', { filename, pngBase64: btoa(binary) });
      if (!currentExport()) { retire(); return { cancelled: true }; }
      if (result?.error || (!result?.ok && !result?.cancelled)) throw new Error('Image export failed.');
      return result;
    } } : {}) });
    // Close even an idle preview on account replacement; no further interaction
    // is needed to remove the previous account's selected words.
    monitor = setInterval(() => { if (!isCurrent()) retire(); }, 100);
    return studio;
  }
  return {
    async exportFile({blob,filename,isCurrent=()=>true}) {
      const owner=identityKey(getIdentity()),valid=()=>owner!==null&&identityKey(getIdentity())===owner&&isCurrent();
      if(!valid())return {cancelled:true};
      if(!nativeRequest){const url=URL.createObjectURL(blob),link=document.createElement('a');link.href=url;link.download=filename;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);return {ok:true};}
      if(blob.size>32*1024*1024)throw new Error('This original exceeds the file export limit.');
      const bytes=new Uint8Array(await blob.arrayBuffer());let binary='';
      for(let start=0;start<bytes.length;start+=32768)binary+=String.fromCharCode(...bytes.subarray(start,start+32768));
      if(!valid())return {cancelled:true};
      const result=await nativeRequest('saveOriginal',{filename,base64:btoa(binary)});
      if(!valid())return {cancelled:true};
      if(result?.error||(!result?.ok&&!result?.cancelled))throw new Error(result?.error||'Original file export failed.');
      return result;
    },
    shareNote(record) {
      const meta = record.meta || {};
      const derived = meta.text_layer != null ? meta.text_layer === 'derived_transcript'
        : meta.source === 'ios' && record.kind === 'audio' && meta.transcript?.derived === true;
      return open(noteDocument(String(record.text ?? record.body ?? ''), {
        captureContext: meta.capture_context, assets: record.assets, tags: record.tags, derived, date: record.captured_at ?? record.capturedAt ?? record.created_at ?? record.createdAt,
      }));
    },
    shareMessages(messages, selected) { return open(conversationDocument(messages, selected)); },
    dispose,
  };
}
