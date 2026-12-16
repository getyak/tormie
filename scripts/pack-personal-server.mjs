import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, writeFileSync, lstatSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Build from source, with a fixed allowlist. Never package a checkout, .env,
// generated databases, user plugins, local builds or signing assets wholesale.
export function personalServerBundle(output) {
  const cwd = fileURLToPath(new URL('../', import.meta.url));
  const files = [
    'LICENSE','packages/knowledge/word-matcher.wasm','package.json','package-lock.json','docs/personal-server.md',
    'scripts/build-chat.mjs','scripts/serve.mjs','scripts/web-entry.mjs','scripts/self-host.mjs',
    'scripts/personal-ai.mjs','scripts/personal-ai-dialog.js',
    'apps/macos-prototype/service-transport.mjs','apps/macos-prototype/editor-assets.mjs','apps/macos-prototype/map-assets.mjs'
  ];
  function include(dir, pattern, recurse = false) {
    for (const entry of readdirSync(join(cwd,dir), { withFileTypes:true })) {
      if (entry.name.startsWith('.') || ['node_modules','target','build','dist','tests'].includes(entry.name)) continue;
      const name = dir + '/' + entry.name;
      if (entry.isDirectory() && recurse) include(name,pattern,true);
      if (entry.isFile() && pattern.test(entry.name) && !entry.name.endsWith('.generated.mjs')) files.push(name);
    }
  }
  for (const dir of ['server','packages/capabilities','packages/conversation-tools','packages/knowledge','packages/i18n']) {
    include(dir, /\.(mjs|json|sql|md|txt)$/,true);
  }
  include('apps/web',/\.(html|tsx?|css|m?js|json)$/,true);
  include('design',/^(workspace.*|tokens)\.css$/);
  include('design/assets/tormie',/^(app-icon|idle|wave|listening|thinking|saved|rest|photo|scan-seal|opening)\.(png|webp)$/);
  include('design/fonts',/(\.woff2|-OFL\.txt)$/);
  include('apps/website/public/assets/agents',/^(pi|codex|claude)\.png$/);
  include('apps/ios/Resources/ConnectApps',/\.png$/);
  for (const file of files) if (!lstatSync(join(cwd,file)).isFile() || !/^[a-zA-Z0-9._/-]+$/.test(file)) throw new Error('Unexpected bundle source');
  mkdirSync(output,{recursive:true});
  const name = 'tormie-personal-v1.tar.gz';
  const archive = resolve(output,name);
  execFileSync('tar',['-czf',archive,'-T','-'],{cwd,input:files.sort().join('\n')+'\n',env:{...process.env,COPYFILE_DISABLE:'1'}});
  writeFileSync(archive+'.sha256',createHash('sha256').update(readFileSync(archive)).digest('hex')+'  '+name+'\n');
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  personalServerBundle(process.argv[2] || '.private/self-host-download');
}
