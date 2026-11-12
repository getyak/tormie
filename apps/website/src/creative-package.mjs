import { storyOriginal, storyPrior, buildStoryPlan } from './playground/story-data.mjs';

export const creativeSources = [storyOriginal, ...storyPrior];
export const creativeReply = 'There’s already a small story in your notes: the doorway, the café, the river. Keep it to three photographs, on your phone. You can make this in one morning, without turning it into something you have to publish.';
export const creativeCaptions = [
  { title: 'The first light', text: 'Before the day asks anything of me, a little light at the door.', scene: 'light' },
  { title: 'An ordinary beginning', text: 'A door opens. Coffee starts. Nothing remarkable, except that I noticed.', scene: 'cafe' },
  { title: 'Room to linger', text: 'The river was in no hurry. For a few minutes, neither was I.', scene: 'river' },
];
export const escapeHTML = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));

export const photoScenes = Object.freeze({
  light: { src: '/assets/photo-essay/light.webp', place: 'Kyoto · 京都', alt: 'Morning light crossing a timber doorway and stone lane' },
  cafe: { src: '/assets/photo-essay/cafe.webp', place: 'Kyoto · 京都', alt: 'A small green-door cafe opening in the morning light' },
  river: { src: '/assets/photo-essay/river.webp', place: 'Kyoto · 京都', alt: 'A quiet river, stepping stones and green banks at dawn' },
});
export function landscape(scene, embedded) {
  const key = Object.hasOwn(photoScenes, scene) ? scene : 'river', photo = photoScenes[key];
  return `<img src="${escapeHTML(embedded?.[key] || photo.src)}" width="1200" height="800" alt="${escapeHTML(photo.alt)}" decoding="async">`;
}
export function galleryMarkup(captions = creativeCaptions, embedded) {
  return `<div class="creative-gallery"><div class="gallery-kicker">A morning in three frames</div><h2>Slow mornings</h2><div class="gallery-pictures">${captions.map((caption, i) => `<figure>${landscape(caption.scene, embedded)}<figcaption><span>0${i + 1} · ${escapeHTML(photoScenes[caption.scene]?.place || 'Kyoto · 京都')}</span><strong>${escapeHTML(caption.title)}</strong><p>${escapeHTML(caption.text)}</p></figcaption></figure>`).join('')}</div><div class="gallery-signature">A small thing, kept.</div></div>`;
}

export function buildCreativePackage(sources = creativeSources, captions = creativeCaptions, embedded) {
  if (!embedded || Object.keys(photoScenes).some(key => !/^data:image\/(webp|png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(embedded[key] || ''))) throw new Error('Three embedded gallery photographs are required.');
  const plan = buildStoryPlan(sources);
  const context = { purpose: 'Make a small photo essay for this weekend.', originals: sources.map(({ id, version, title, text }) => ({ id, version, title, text })), outline: plan.markdown, captions: captions.map(item => ({ ...item })) };
  const style = `*{box-sizing:border-box}body{margin:0;background:#f4f2eb;color:#293f33;font:16px/1.7 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}.creative-gallery{max-width:1100px;margin:auto;padding:80px 32px}.gallery-kicker{font-size:12px;color:#6c7a63}.creative-gallery h2{font:400 clamp(48px,7vw,80px)/1.1 Georgia,serif;letter-spacing:-3px;margin:18px 0 45px}.gallery-pictures{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:28px}figure{margin:0}figure img{width:100%;height:auto;display:block;border-radius:3px}figcaption{padding-top:16px}figcaption span{font-size:11px;color:#6c7a63}figcaption strong{display:block;font-size:15px;font-weight:500;margin:6px 0}figcaption p{font-size:13px;color:#5c6d57}.gallery-signature{font-size:12px;color:#6c7a63;border-top:1px solid #d5dccb;margin-top:55px;padding-top:18px}details{max-width:1036px;margin:0 auto 60px;padding:0 32px;font-size:12px;color:#60715a}details p{white-space:pre-wrap}@media(max-width:600px){.creative-gallery{padding:50px 24px}.gallery-pictures{grid-template-columns:1fr;gap:35px}}`;
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Slow mornings</title><style>${style}</style></head><body>${galleryMarkup(captions, embedded)}<details><summary>Original sources</summary>${sources.map(source => `<h3>${escapeHTML(source.title)} · version ${source.version}</h3><p>${escapeHTML(source.text)}</p>`).join('')}</details></body></html>`;
  return { context, plan, html };
}
