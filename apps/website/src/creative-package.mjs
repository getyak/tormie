import { storyOriginal, storyPrior, buildStoryPlan } from './playground/story-data.mjs';

export const creativeSources = [storyOriginal, ...storyPrior];
export const creativeReply = 'There’s already a small story in your notes: the doorway, the café, the river. Keep it to three photographs, on your phone. You can make this in one morning, without turning it into something you have to publish.';
export const creativeCaptions = [
  { title: 'The first light', text: 'Before the day asks anything of me, a little light at the door.', scene: 'light' },
  { title: 'An ordinary beginning', text: 'A door opens. Coffee starts. Nothing remarkable, except that I noticed.', scene: 'cafe' },
  { title: 'Room to linger', text: 'The river was in no hurry. For a few minutes, neither was I.', scene: 'river' },
];
export const escapeHTML = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));

export function landscape(scene) {
  const shapes = {
    light: '<path fill="#dbe2c9" d="M0 0h100v70H0z"/><path fill="#a7b78f" d="M0 0h48v70H0z"/><path fill="#617758" d="M15 12h26v58H15z"/><path fill="#efe2b0" d="m41 39 48 31H41z"/><path fill="#fcf5db" d="M20 17h15v30H20z"/><path fill="none" stroke="#526849" d="M0 59h100"/>',
    cafe: '<path fill="#e6ddc7" d="M0 0h100v70H0z"/><path fill="#8f9f7f" d="M14 11h72v59H14z"/><path fill="#e9e8d7" d="M21 19h29v38H21z"/><path fill="#435e4a" d="M56 19h23v51H56z"/><path fill="#637c5d" d="M7 8h86v10H7z"/><path stroke="#e9dfc6" stroke-width="2" d="M72 45v8"/>',
    river: '<path fill="#e5e8d7" d="M0 0h100v70H0z"/><circle cx="77" cy="18" r="7" fill="#eee3b8"/><path fill="#b2c1a3" d="m0 35 22-10 24 10 28-9 26 12v32H0z"/><path fill="#788e78" d="M0 44h100v26H0z"/><path fill="#cbd3bd" d="m34 45 6 25h30L59 45z"/><path stroke="#e5e8d7" stroke-width="1.4" d="M43 52h17m-15 8h18"/>',
  };
  return `<svg viewBox="0 0 100 70" aria-hidden="true">${shapes[scene] || shapes.river}</svg>`;
}

export function galleryMarkup(captions = creativeCaptions) {
  return `<div class="creative-gallery"><div class="gallery-kicker">A morning in three frames</div><h2>Slow mornings</h2><div class="gallery-pictures">${captions.map((caption, i) => `<figure>${landscape(caption.scene)}<figcaption><span>0${i + 1}</span><strong>${escapeHTML(caption.title)}</strong><p>${escapeHTML(caption.text)}</p></figcaption></figure>`).join('')}</div><div class="gallery-signature">A small thing, kept.</div></div>`;
}

export function buildCreativePackage(sources = creativeSources, captions = creativeCaptions) {
  const plan = buildStoryPlan(sources);
  const context = { purpose: 'Make a small photo essay for this weekend.', originals: sources.map(({ id, version, title, text }) => ({ id, version, title, text })), outline: plan.markdown, captions: captions.map(item => ({ ...item })) };
  const style = `*{box-sizing:border-box}body{margin:0;background:#f4f2eb;color:#293f33;font:16px/1.7 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}.creative-gallery{max-width:1100px;margin:auto;padding:80px 32px}.gallery-kicker{font-size:12px;color:#6c7a63}.creative-gallery h2{font:400 clamp(48px,7vw,80px)/1.1 Georgia,serif;letter-spacing:-3px;margin:18px 0 45px}.gallery-pictures{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:28px}figure{margin:0}figure svg{width:100%;display:block;border-radius:3px}figcaption{padding-top:16px}figcaption span{font-size:11px;color:#6c7a63}figcaption strong{display:block;font-size:15px;font-weight:500;margin:6px 0}figcaption p{font-size:13px;color:#5c6d57}.gallery-signature{font-size:12px;color:#6c7a63;border-top:1px solid #d5dccb;margin-top:55px;padding-top:18px}details{max-width:1036px;margin:0 auto 60px;padding:0 32px;font-size:12px;color:#60715a}details p{white-space:pre-wrap}@media(max-width:600px){.creative-gallery{padding:50px 24px}.gallery-pictures{grid-template-columns:1fr;gap:35px}}`;
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Slow mornings</title><style>${style}</style></head><body>${galleryMarkup(captions)}<details><summary>Original sources · illustrative workflow</summary>${sources.map(source => `<h3>${escapeHTML(source.title)} · version ${source.version}</h3><p>${escapeHTML(source.text)}</p>`).join('')}</details></body></html>`;
  return { context, plan, html };
}
