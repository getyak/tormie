const PREFIX='tormie-web-v1:'+new URL(self.registration.scope).pathname+':';
const CACHE=PREFIX+'20261224-sidebar-calendar';
// Replaced at packaging time with the immutable public filenames of this build.
const RELEASE=null;
// The manifest supplies the shared desktop. Only browser shell resources belong here.
const ASSETS = [
  './', './index.html', './desktop-assets.json', './browser-workspace-host.mjs',
  './style.css', './shell.css', './brand-shell.css', './components.css', './finishing.css',
  './boot.js', './web-opening.mjs', './workspace.mjs', './outbox.mjs', './companion.js', './companion.css',
  './workspace-record-work.mjs', './workspace-onboarding.mjs', './workspace-connections.mjs',
  './workspace-cards.mjs', './workspace-motion.mjs', './workspace-feedback.mjs', './product-feedback.mjs',
  './workspace-quiet.mjs', './workspace-layout.mjs', './workspace-composer.mjs', './workspace-chat-attachments.mjs',
  '/design/tokens.css', '/design/workspace.css', '/design/assets/tormie/opening.webp',
  '/design/assets/tormie/app-icon.png', '/design/assets/tormie/idle.png', '/design/assets/tormie/scan-seal.png',
  ...['record-work', 'onboarding', 'sharing', 'auth', 'motion', 'feedback',
      'quiet', 'layout', 'records', 'composer', 'chat'].map(name => `/design/workspace-${name}.css`),
  '/vendor/markdown-it/dist/browser/markdown-it.esm.min.mjs',
  ...['dist/index.min.js', 'dist/index.css', 'dist/js/lute/lute.min.js', 'dist/js/i18n/en_US.js']
    .map(path => '/vendor/vditor/' + path),
];
const OPTIONAL=['./assistant-ui.generated.mjs','/design/fonts/TormieBook-Regular.woff2','/design/fonts/TormieLetter-Regular.woff2','/design/fonts/TormieCursive-Regular.woff2','./companion/','./companion-preview.css','./companion-preview.js',...['wave','listening','thinking','saved','rest','photo'].map(name=>`/design/assets/tormie/${name}.png`)];
const PATHS=new Set([...ASSETS,...OPTIONAL].map(path=>new URL(path,self.registration.scope).pathname));
let desktopManifest;
async function desktopResources(fresh=false){
  if(!fresh&&desktopManifest)return desktopManifest;
  const url=new URL('./desktop-assets.json',self.registration.scope);
  desktopManifest=(async()=>{
    const cached=fresh?null:await (await caches.open(CACHE)).match(url);
    const response=cached||await fetch(url);if(!response?.ok)throw new Error('Desktop manifest did not load.');
    const files=await response.json();if(!Array.isArray(files))throw new Error('Invalid desktop manifest.');
    return files.map(file=>{if(typeof file!=='string'||!/^[a-z0-9-]+\.(?:mjs|css|json|webp)$/.test(file))throw new Error('Invalid desktop resource.');const target=new URL('./'+file,self.registration.scope);PATHS.add(target.pathname);return target.href;});
  })();
  try{return await desktopManifest;}catch(error){desktopManifest=null;throw error;}
}
async function installShell(){
  const paths = RELEASE ? ['./index.html',...RELEASE.core] : [...ASSETS,...await desktopResources(true)];
  const cache = await caches.open(CACHE);
  await cache.addAll([...new Set(paths.map(path=>new URL(path,self.registration.scope).href))]);
  await self.skipWaiting();
}
let warming;
async function warmTools() {
  const cache=await caches.open(CACHE);
  for(const path of RELEASE.warm){
    if(await cache.match(path))continue;
    const response=await fetch(path,{priority:'low',credentials:'omit',redirect:'error'});
    if(response.ok)await cache.put(path,response);
  }
}
self.addEventListener('message',event=>{
  if(!RELEASE || event.data!=='warm-public-tools')return;
  warming??=warmTools().catch(()=>{}).finally(()=>{warming=null;});
  event.waitUntil(warming);
});
self.addEventListener('install',event=>event.waitUntil(installShell()));
self.addEventListener('activate',event=>event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(key=>key.startsWith(PREFIX)&&key!==CACHE).map(key=>caches.delete(key)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',event=>{
  const url=new URL(event.request.url);
  if(event.request.method!=='GET'||url.origin!==self.location.origin||url.pathname.startsWith('/api/'))return;
  if(RELEASE){
    // Do not store query strings (including OAuth continuations or note links).
    if(url.search || event.request.headers.has('Range'))return;
    const document = event.request.mode==='navigate' && ['/', '/index.html'].includes(url.pathname);
    if(!document && !RELEASE.assets.includes(url.pathname))return;
    const key = document ? new URL('./index.html',self.registration.scope).href : event.request;
    event.respondWith((async()=>{
      const cache=await caches.open(CACHE).catch(()=>null);
      const hit=await cache?.match(key).catch(()=>null);
      if(hit)return hit;
      const response=await fetch(event.request);
      if(cache && !document && response.ok && !response.redirected)
        event.waitUntil(cache.put(key,response.clone()).catch(()=>{}));
      return response;
    })());
    return;
  }
  if(!PATHS.has(url.pathname)&&!/[.](?:mjs|css|json|webp)$/.test(url.pathname))return;
  event.respondWith((async()=>{
    if(!PATHS.has(url.pathname))await desktopResources();
    if(!PATHS.has(url.pathname))return fetch(event.request);
    try{const response=await fetch(event.request);if(response.ok){const clone=response.clone();caches.open(CACHE).then(cache=>cache.put(event.request,clone));}return response;}
    catch{return await caches.match(event.request)||(event.request.mode==='navigate'?await caches.match(new URL('./index.html',self.registration.scope)):new Response('',{status:503}));}
  })());
});
