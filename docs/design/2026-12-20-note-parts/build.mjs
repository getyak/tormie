// Offline design specimen. Run with node build.mjs /path/to/Tormie.html
import {readFileSync, writeFileSync} from 'node:fs';
import {desktopCard} from '../../../apps/web/desktop-view.mjs';
import {icon} from '../../../apps/web/desktop-icons.mjs';

const read = path => readFileSync(new URL(path, import.meta.url));
const webp = path => 'data:image/webp;base64,' + read('../../../' + path).toString('base64');
const surface = read('../../../apps/web/desktop-surface.css').toString();
const frame = surface.match(/\/\* Notes cards share[\s\S]+?(?=\/\* Main chat mounts)/)?.[0];
if (!frame || !process.argv[2]) throw Error('Check shared card CSS and supply an output file.');
const card = desktopCard({
  timestamp:'2026-12-20T08:12:00+08:00', stampLabel:'08:12', stampTitle:'08:12',
  actions:'<span id="stamp"></span>',
  writing:'<p id="text"></p>',
  attachments:`<div id="photos"><img id="cafe" src="${webp('apps/website/public/assets/photo-essay/cafe.webp')}"><img id="light" src="${webp('apps/website/public/assets/photo-essay/light-sm.webp')}"></div>
    <div id="voice"><div class="track">${icon('mic',16)}<div id="wave" aria-hidden="true"></div>0:06</div>
    <div id="transcript"></div></div>`,
  details:'<div id="outcome" aria-live="polite" aria-atomic="true"></div>'
});
const html = read('preview.html').toString().replace('/* tokens */',read('../../../design/tokens.css').toString())
  .replace('/* frame */',frame).replace('<!-- card -->',card)
  .replace('/* model */',read('parts.mjs').toString().replace('export function plan','function plan'))
  .replaceAll('@avatar',webp('design/assets/tormie/opening.webp'))
  .replace(/@icon\((\w+)\)/g,(_,name)=>icon(name,18));
writeFileSync(process.argv[2],html);
