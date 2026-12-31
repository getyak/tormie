// Bounded, on-device OCR for Mac image attachments. Uses the existing native
// Vision preview bridge and never sends image bytes to an external provider.
export const OCR_PROVIDER = 'macos-vision';
export const OCR_MAX_EDGE = 1800;
export const OCR_MAX_ATTEMPTS = 24;
export const OCR_MAX_TEXT = 32000;

const imageMime = asset => String(asset?.mime_type || asset?.mimeType || '').toLowerCase();
const hasDerivedText = asset => (typeof asset?.derived_text === 'string' && asset.derived_text.trim())
  || (typeof asset?.derivedText === 'string' && asset.derivedText.trim());

export function ocrCandidateAssets(records) {
  const seen = new Set(), assets = [];
  for (const record of records || []) for (const asset of record?.assets || []) {
    if (!asset || typeof asset !== 'object' || typeof asset.id !== 'string' || seen.has(asset.id)) continue;
    seen.add(asset.id);
    const mime = imageMime(asset);
    if (!mime.startsWith('image/') || mime === 'image/svg+xml' || hasDerivedText(asset)) continue;
    assets.push(asset);
  }
  return assets;
}

export async function imageBlobToOcrJpeg(blob, maxEdge = OCR_MAX_EDGE) {
  const url = URL.createObjectURL(blob);
  try {
    const image = await new Promise((resolve, reject) => {
      const node = new Image();
      node.onload = () => resolve(node);
      node.onerror = () => reject(new Error('Image could not be loaded for local text recognition.'));
      node.src = url;
    });
    const width = image.naturalWidth || image.width, height = image.naturalHeight || image.height;
    if (!(width > 0 && height > 0)) throw new Error('Image dimensions unavailable.');
    const scale = Math.min(1, maxEdge / Math.max(width, height));
    const targetWidth = Math.max(1, Math.round(width * scale)), targetHeight = Math.max(1, Math.round(height * scale));
    if (targetWidth > maxEdge || targetHeight > maxEdge) throw new Error('Image exceeds the local recognition limit.');
    const canvas = document.createElement('canvas');
    canvas.width = targetWidth; canvas.height = targetHeight;
    try {
      const context = canvas.getContext('2d');
      if (!context) throw new Error('Image canvas unavailable.');
      context.drawImage(image, 0, 0, targetWidth, targetHeight);
      const encoded = canvas.toDataURL('image/jpeg', 0.86).split(',')[1] || '';
      if (!encoded || encoded.length > 8 * 1024 * 1024) throw new Error('Image preview is too large for local recognition.');
      return encoded;
    } finally {
      canvas.width = canvas.height = 1;
    }
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function createMacImageOcr({ getState, nativeRequest, fetchAsset, saveDerivedText, maxAttempts = OCR_MAX_ATTEMPTS }) {
  const attempted = new Set(), queue = [];
  let running = false;
  const supported = account => account?.status === 'signed_in' || account?.status === 'local_archive';
  const identity = account => [account?.status || '', account?.origin || '', account?.userId || '', account?.workspaceKey || '', account?.generation ?? 0].join('|');
  const key = (account, assetId) => JSON.stringify([identity(account), assetId]);
  const live = (account, workspaceKey, generation) => {
    const current = getState()?.account;
    return supported(current) && identity(current) === identity(account)
      && current.workspaceKey === workspaceKey && (current.generation ?? 0) === generation;
  };
  async function pump() {
    if (running) return;
    running = true;
    try {
      while (queue.length) {
        const job = queue.shift();
        if (!nativeRequest || !live(job.account, job.workspaceKey, job.generation)) continue;
        try {
          const response = await fetchAsset(job.asset, job.account);
          if (!response?.ok) continue;
          const blob = await response.blob();
          if (!blob?.size) continue;
          const jpeg = await imageBlobToOcrJpeg(blob);
          if (!live(job.account, job.workspaceKey, job.generation)) continue;
          const recognized = await nativeRequest('checkSharePhoto', { jpeg });
          if (!recognized || recognized.cancelled || recognized.error) continue;
          const text = Array.from(String(recognized.text ?? '')).slice(0, OCR_MAX_TEXT).join('').trim();
          if (!text || !live(job.account, job.workspaceKey, job.generation)) continue;
          await saveDerivedText(job.asset, text, job.account);
        } catch { /* Local OCR is best-effort; original media stays saved. */ }
      }
    } finally { running = false; }
  }
  function scan() {
    if (!nativeRequest) return;
    const state = getState(), account = state?.account;
    if (!supported(account) || typeof account.workspaceKey !== 'string') return;
    for (const asset of ocrCandidateAssets(state.records || [])) {
      if (attempted.size >= maxAttempts) break;
      const id = key(account, asset.id);
      if (attempted.has(id)) continue;
      attempted.add(id);
      queue.push({ asset, account: { ...account }, workspaceKey: account.workspaceKey, generation: account.generation ?? 0 });
    }
    if (queue.length) void pump();
  }
  return { scan, pending: () => queue.length + (running ? 1 : 0) };
}
