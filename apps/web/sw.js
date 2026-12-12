const PREFIX='tormie-web-v1:'+new URL(self.registration.scope).pathname+':';
const CACHE=PREFIX+'20261212-live-voice-workspace';
const ASSETS=['./','./index.html','./style.css','./shell.css','./brand-shell.css','./components.css','./finishing.css','./boot.js','./app.js','./api.mjs','./workspace.mjs','./outbox.mjs','./companion.js','./companion.css','/design/tokens.css','/design/workspace.css','/design/assets/tormie/app-icon.png','/design/assets/tormie/idle.png','/design/assets/tormie/scan-seal.png'];
ASSETS.push('/design/assets/tormie/opening.webp');
ASSETS.push('./workspace-record-work.mjs','/design/workspace-record-work.css','./workspace-onboarding.mjs','./workspace-connections.mjs','./workspace-chat-tools.mjs','/design/workspace-onboarding.css','./share-core.mjs','./share-studio.mjs','/design/workspace-sharing.css','./workspace-cards.mjs','/design/workspace-cards.css','./workspace-motion.mjs','./workspace-feedback.mjs','./product-feedback.mjs','/design/workspace-auth.css','/design/workspace-demo.css','/design/workspace-motion.css','/design/workspace-feedback.css','./workspace-quiet.mjs','/design/workspace-quiet.css','./workspace-layout.mjs','./workspace-composer.mjs','/design/workspace-layout.css','/design/workspace-records.css','/design/workspace-composer.css');
ASSETS.push('./workspace-chat-attachments.mjs','/design/workspace-chat.css');
ASSETS.push('./card-citations.mjs','./card-citations.css','./card-citation-read.mjs','./insight-sources.mjs');
ASSETS.push('./chat-keyboard.mjs');
ASSETS.push('./capability-settings.mjs','./capability-settings.css');
ASSETS.push('./writing-references.mjs','./writing-references.css');
const OPTIONAL=['./assistant-ui.generated.mjs','/design/fonts/TormieBook-Regular.woff2','/design/fonts/TormieLetter-Regular.woff2','/design/fonts/TormieCursive-Regular.woff2','./companion/','./companion-preview.css','./companion-preview.js',...['wave','listening','thinking','saved','rest','photo'].map(name=>`/design/assets/tormie/${name}.png`)];
ASSETS.push(...['browser-workspace-host.mjs','desktop-workspace.mjs','desktop-workspace.css','account-onboarding.mjs','workspace-reminders.mjs','workspace-drafts.mjs','workspace-delivery.mjs','live-caption-host.mjs','capture-media.mjs','capture-media.css','capture-workspace.mjs','capture-workspace.css','writing-editor.mjs','writing-editor.css','writing-selection.mjs','workspace-markdown.mjs','workspace-conversations.mjs','reply-excerpt.mjs','account-conversation.mjs','account-conversation.css','agent-workspace.mjs','agent-workspace.css','account-records.mjs','account-records.css','account-privacy.mjs','account-settings.mjs','account-settings-view.mjs','account-settings.css','account-devices.mjs','account-devices.css'].map(name=>'./'+name));
ASSETS.push(...['record-trash.mjs','record-trash.css','voice-player.mjs','voice-player.css','record-tags.mjs','desktop-card-menu.mjs','desktop-card-menu.css','desktop-view.mjs','desktop-surface.css','desktop-sidebar.mjs','desktop-discussion.mjs','desktop-capture.mjs','desktop-inline-editor.mjs','desktop-tags.mjs','desktop-icons.mjs','desktop-sidebar.css','desktop-discussion.css','desktop-inline.css','desktop-writing.css','desktop-tags.css'].map(name=>'./'+name));
ASSETS.push('/vendor/markdown-it/dist/browser/markdown-it.esm.min.mjs',...['dist/index.min.js','dist/index.css','dist/js/lute/lute.min.js','dist/js/i18n/en_US.js'].map(path=>'/vendor/vditor/'+path));
ASSETS.push('./desktop-assets.json');
const PATHS=new Set([...ASSETS,...OPTIONAL].map(path=>new URL(path,self.registration.scope).pathname));
let desktopManifest;
async function desktopResources(fresh=false){
  if(!fresh&&desktopManifest)return desktopManifest;
  const url=new URL('./desktop-assets.json',self.registration.scope);
  desktopManifest=(async()=>{
    const cached=fresh?null:await caches.match(url);
    const response=cached||await fetch(url);if(!response?.ok)throw new Error('Desktop manifest did not load.');
    const files=await response.json();if(!Array.isArray(files))throw new Error('Invalid desktop manifest.');
    return files.map(file=>{if(typeof file!=='string'||!/^[a-z0-9-]+\.(?:mjs|css|json)$/.test(file))throw new Error('Invalid desktop resource.');const target=new URL('./'+file,self.registration.scope);PATHS.add(target.pathname);return target.href;});
  })();
  try{return await desktopManifest;}catch(error){desktopManifest=null;throw error;}
}
self.addEventListener('install',event=>event.waitUntil(desktopResources(true).then(files=>caches.open(CACHE).then(cache=>cache.addAll([...new Set([...ASSETS,...files].map(path=>new URL(path,self.registration.scope).href))]))).then(()=>self.skipWaiting())));
self.addEventListener('activate',event=>event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(key=>key.startsWith(PREFIX)&&key!==CACHE).map(key=>caches.delete(key)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',event=>{
  const url=new URL(event.request.url);
  if(event.request.method!=='GET'||url.origin!==self.location.origin||url.pathname.startsWith('/api/'))return;
  if(!PATHS.has(url.pathname)&&!/[.](?:mjs|css|json)$/.test(url.pathname))return;
  event.respondWith((async()=>{
    if(!PATHS.has(url.pathname))await desktopResources();
    if(!PATHS.has(url.pathname))return fetch(event.request);
    try{const response=await fetch(event.request);if(response.ok){const clone=response.clone();caches.open(CACHE).then(cache=>cache.put(event.request,clone));}return response;}
    catch{return await caches.match(event.request)||(event.request.mode==='navigate'?await caches.match(new URL('./index.html',self.registration.scope)):new Response('',{status:503}));}
  })());
});
