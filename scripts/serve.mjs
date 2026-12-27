import {pluginFiles} from '../apps/web/plugin-art.mjs';
import desktopApplicationFiles from '../apps/web/desktop-assets.json' with {type:'json'};
import {webEntryMode,createSharedWorkspaceEntry} from './web-entry.mjs';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { realpathSync, existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { editorAssetFiles, editorAssetRoot } from '../apps/macos-prototype/editor-assets.mjs';
import { mapAssetFiles, mapAssetSource } from '../apps/macos-prototype/map-assets.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
// Shared desktop resources are also bundled by Mac and cached by the Web worker.
const webFiles = [
  ...desktopApplicationFiles,
  'assistant-ui.generated.mjs', 'boot.js', 'web-opening.mjs', 'brand-shell.css',
  'browser-workspace-host.mjs', 'companion-preview.css', 'companion-preview.html', 'companion-preview.js',
  'companion.css', 'companion.js', 'components.css', 'finishing.css',
  'index.html', 'outbox.mjs', 'product-feedback.mjs', 'shell.css',
  'style.css', 'sw.js', 'workspace-cards.mjs', 'workspace-chat-attachments.mjs',
  'workspace-composer.mjs', 'workspace-connections.mjs', 'workspace-feedback.mjs', 'workspace-layout.mjs',
  'workspace-motion.mjs', 'workspace-onboarding.mjs', 'workspace-quiet.mjs', 'workspace-record-work.mjs',
  'workspace.mjs',
];
const routes = new Map(webFiles.map(name => ['/' + name, resolve(root, 'apps/web', name)]));
routes.set('/design/workspace-sharing.css', resolve(root, 'design/workspace-sharing.css'));
routes.set('/vendor/markdown-it/dist/browser/markdown-it.esm.min.mjs', resolve(root, 'node_modules/markdown-it/dist/browser/markdown-it.esm.min.mjs'));
for (const name of editorAssetFiles) routes.set('/vendor/vditor/' + name, resolve(editorAssetRoot(resolve(root,'apps/macos-prototype')), name));
for (const name of mapAssetFiles.keys()) routes.set('/vendor/maplibre/' + name, mapAssetSource(root, name));
const optimized = resolve(root,'apps/web/optimized');
const immutable = new Set();
if (existsSync(resolve(optimized,'assets.json'))) {
  const assets = JSON.parse(readFileSync(resolve(optimized,'assets.json'),'utf8'));
  const retained = resolve(optimized,'retained.json');
  if (existsSync(retained)) assets.push(...JSON.parse(readFileSync(retained,'utf8')));
  for (const name of assets) {
    if (!/^[a-z0-9-]+-[a-z0-9]{8,}\.(js|css|webp)$/i.test(name) || routes.has('/'+name)) throw Error('Invalid shell asset');
    routes.set('/'+name,resolve(optimized,name));
    immutable.add('/'+name);
  }
  for (const name of ['index.html','sw.js']) routes.set('/'+name,resolve(optimized,name));
}
routes.set('/', routes.get('/index.html'));
routes.set('/design/tokens.css', resolve(root, 'design/tokens.css'));
routes.set('/design/workspace.css', resolve(root, 'design/workspace.css'));
for (const name of ['chat', 'layout', 'records', 'composer', 'quiet', 'auth', 'motion', 'feedback', 'cards', 'record-work', 'onboarding']) routes.set(`/design/workspace-${name}.css`, resolve(root, `design/workspace-${name}.css`));
routes.set('/companion/', resolve(root, 'apps/web/companion-preview.html'));
for (const name of ['app-icon', 'idle', 'wave', 'listening', 'thinking', 'saved', 'rest', 'photo', 'scan-seal']) {
  routes.set(`/design/assets/tormie/${name}.png`, resolve(root, `design/assets/tormie/${name}.png`));
}
routes.set('/design/assets/tormie/opening.webp', resolve(root, 'design/assets/tormie/opening.webp'));
for (const name of ['pi', 'codex', 'claude']) routes.set(`/assets/agents/${name}.png`, resolve(root, `apps/website/public/assets/agents/${name}.png`));
for (const name of pluginFiles) routes.set(`/assets/plugins/${name}.png`, resolve(root, `apps/ios/Resources/ConnectApps/${name}.png`));
for (const name of ['TormieBook-Regular.woff2', 'TormieLetter-Regular.woff2', 'TormieCursive-Regular.woff2', 'Noto-OFL.txt', 'WenKai-OFL.txt', 'Caveat-OFL.txt']) routes.set('/design/fonts/' + name, resolve(root, 'design/fonts', name));
const specimen = resolve(homedir(), '.gstack/projects/github-com-getyak-tormie/designs/2026-10-30-foundation/preview.html');
routes.set('/brand/', specimen);
const mime = { html: 'text/html', js: 'text/javascript', mjs: 'text/javascript', css: 'text/css', png: 'image/png', webp: 'image/webp', woff2: 'font/woff2', txt: 'text/plain' };

// A fixed route table prevents serving repository files or following URL paths on disk.
export function createPreviewServer({ application = null, serverFactory = createServer } = {}) {
  const server = serverFactory(async (request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'no-referrer');
    const pathname = new URL(request.url, 'http://localhost').pathname;
    if (application?.config.personal_server && pathname === '/brand/') return response.writeHead(404).end();
    if (pathname === '/pair/' && application?.config.personal_server && request.method === 'GET') {
      response.setHeader('Content-Type','text/html; charset=utf-8');
      response.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'; connect-src 'self'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'");
      return response.end(await readFile(resolve(root, 'apps/web/pair-phone.html')));
    }
    if (pathname.startsWith('/api/v1/') && application) {
      await application.handle(request, response);
      return;
    }
    if (!['GET', 'HEAD'].includes(request.method)) {
      response.writeHead(405, { Allow: 'GET, HEAD' }).end('Read-only preview');
      return;
    }
    const file = routes.get(pathname);
    if (!file) {
      response.writeHead(404).end('Not found');
      return;
    }
    try {
      const body = await readFile(file);
      if (pathname === '/sw.js') response.setHeader('Service-Worker-Allowed', '/');
      if (immutable.has(pathname)) {
        response.setHeader('Cache-Control','public, max-age=31536000, immutable');
        response.setHeader('Cloudflare-CDN-Cache-Control','public, max-age=31536000');
      }
      const type = mime[file.split('.').pop()] || 'application/octet-stream';
      response.setHeader('Content-Type', type + (type.startsWith('text/') ? '; charset=utf-8' : ''));
      response.writeHead(200).end(request.method === 'HEAD' ? undefined : body);
    } catch (error) {
      if (error.code === 'ENOENT') {
        response.writeHead(404).end(pathname === '/brand/' ? 'Local brand specimen is not present on this machine. See DESIGN.md.' : 'Not found');
      } else {
        response.writeHead(500).end('Unable to read preview resource');
      }
    }
  });
  // The public tunnel can reuse an idle connection for 90s. If another
  // request stalls the event loop, a shorter origin timer can fire before
  // Node reads the proxy's already-queued next request, resetting the socket.
  if (application?.config?.public_url && !application.config.personal_server) {
    server.keepAliveTimeout = 120_000;
  }
  if (application?.upgrade) server.on('upgrade', application.upgrade);
  return server;
}

// Stop accepting HTTP work and close upgraded voice sockets together. Waiting
// for HTTP drain before closing the application can strand an active caption.
export async function closePreviewServer(server, application) {
  await Promise.all([
    new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())),
    application.close(),
  ]);
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.TORMIE_PORT || 4173);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('TORMIE_PORT must be between 1 and 65535');
  const {configuration}=await import('../server/config.mjs');
  const mode=webEntryMode(configuration());
  const application=mode.kind==='service'?(await import('../server/http.mjs')).createApplication():null;
  const server=application?createPreviewServer({application}):createSharedWorkspaceEntry(mode.origin);
  server.on('error',async error=>{console.error(error.message);await application?.close();process.exitCode=1;});
  server.listen(port,'127.0.0.1',()=>console.log(mode.kind==='shared'?`Tormie Web: http://127.0.0.1:${port} → ${mode.origin}/`:`Tormie account service: http://127.0.0.1:${port}`));
  const shutdown=()=>Promise.resolve(application?closePreviewServer(server,application):new Promise(resolve=>server.close(resolve))).then(()=>process.exit(0),()=>process.exit(1));
  process.once('SIGTERM', shutdown); process.once('SIGINT', shutdown);
}
