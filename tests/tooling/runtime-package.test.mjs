import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,rm,stat,symlink,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {pluginFiles} from '../../apps/web/plugin-art.mjs';
import {packageRuntime,verifyRuntime} from '../../scripts/ops/runtime-package.mjs';

async function fixture(t){
 const root=await mkdtemp(join(tmpdir(),'tormie-runtime-package-'));
 t.after(()=>rm(root,{recursive:true,force:true}));
 const source=join(root,'source'),destination=join(root,'payload');
 const write=async(name,text)=>{const path=join(source,name);await mkdir(dirname(path),{recursive:true});await writeFile(path,text);};
 for(const [name,text] of Object.entries({
  'package.json':'{"type":"module","dependencies":{}}',
  'package-lock.json':'{"lockfileVersion":3}',
  'server/http.mjs':'export const synthetic=true;',
  'packages/conversation-tools/contract.mjs':'export const synthetic=true;',
  'packages/knowledge/word-matcher.mjs':'export const synthetic=true;',
  'packages/knowledge/word-matcher.wasm':'synthetic matcher',
  'packages/knowledge/word-matcher-MIT.txt':'synthetic notice',
  'packages/knowledge/unrelated.wasm':'not a runtime asset',
  'apps/web/index.html':'<p>Synthetic runtime surface</p>',
  'apps/website/public/assets/agents/pi.png':'synthetic Pi portrait',
  'apps/website/public/assets/agents/codex.png':'synthetic Codex portrait',
  'apps/website/public/assets/agents/claude.png':'synthetic Claude portrait',
  'apps/website/public/assets/agents/chatgpt.png':'synthetic marketing-only asset',
  'design/tokens.css':':root{color:black}',
  'scripts/serve.mjs':"import {origin} from './web-entry.mjs';import {editor} from '../apps/macos-prototype/editor-assets.mjs';export const startup={origin,editor};",
  'scripts/web-entry.mjs':"export {origin} from '../apps/macos-prototype/service-transport.mjs';",
  'scripts/backup.mjs':'export const backup=true;',
  'scripts/ops/backup-production.mjs':"import {backup} from '../backup.mjs';export {backup};",
  'apps/macos-prototype/editor-assets.mjs':'export const editor="synthetic-editor-assets";',
  'apps/macos-prototype/service-transport.mjs':"import {policy} from './transport-policy.mjs';export const origin='https://synthetic.invalid/'+policy;",
  'apps/macos-prototype/transport-policy.mjs':'export const policy="synthetic-transport-policy";',
  '.env':'SYNTHETIC_PRIVATE_SENTINEL=must-not-ship',
  'server/.private/account.json':'{"synthetic_private":"must-not-ship"}',
  'scripts/tests/private-fixture.mjs':'throw Error("Test fixtures must not ship");',
 }))await write(name,text);
 for(const key of pluginFiles)await write('apps/ios/Resources/ConnectApps/'+key+'.png','synthetic '+key);
 await write('apps/ios/Resources/ConnectApps/unlisted.png','not approved');
 return {root,source,destination,write};
}

test('runtime payload discovers the actual editor and transitive transport imports without a helper allowlist',async t=>{
 const f=await fixture(t),packed=await packageRuntime({sourceRoot:f.source,destination:f.destination});
 const manifest=JSON.parse(await readFile(join(f.destination,'runtime-manifest.json'),'utf8'));
 assert.ok(manifest.files['packages/knowledge/word-matcher.wasm']);
 assert.ok(manifest.files['packages/knowledge/word-matcher-MIT.txt']);
 assert.equal(manifest.files['packages/knowledge/unrelated.wasm'],undefined);
 for(const name of ['apps/macos-prototype/editor-assets.mjs','apps/macos-prototype/service-transport.mjs','apps/macos-prototype/transport-policy.mjs'])assert.match(manifest.files[name],/^[a-f0-9]{64}$/);
 for(const name of ['.env','server/.private/account.json','scripts/tests/private-fixture.mjs'])assert.equal(manifest.files[name],undefined);
 for(const kind of ['pi','codex','claude'])assert.match(manifest.files['apps/website/public/assets/agents/'+kind+'.png'],/^[a-f0-9]{64}$/);
 assert.equal(manifest.files['apps/website/public/assets/agents/chatgpt.png'],undefined);
 for(const key of pluginFiles)assert.ok(manifest.files['apps/ios/Resources/ConnectApps/'+key+'.png']);
 assert.equal(manifest.files['apps/ios/Resources/ConnectApps/unlisted.png'],undefined);
 const loaded=await import(pathToFileURL(join(f.destination,'scripts/serve.mjs')).href);
 assert.deepEqual(loaded.startup,{origin:'https://synthetic.invalid/synthetic-transport-policy',editor:'synthetic-editor-assets'});
 assert.deepEqual(await verifyRuntime({directory:f.destination,expectedManifestSHA256:packed.manifest_sha256}),{verified:true,...packed});
});

test('an omitted transport file or an altered approved manifest fails verification',async t=>{
 const f=await fixture(t),packed=await packageRuntime({sourceRoot:f.source,destination:f.destination});
 await rm(join(f.destination,'apps/macos-prototype/service-transport.mjs'));
 await assert.rejects(()=>verifyRuntime({directory:f.destination,expectedManifestSHA256:packed.manifest_sha256}),/ENOENT/);
 await writeFile(join(f.destination,'runtime-manifest.json'),'{}');
 await assert.rejects(()=>verifyRuntime({directory:f.destination,expectedManifestSHA256:packed.manifest_sha256}),/approved source payload/);
});

test('unresolved runtime imports stop packaging before a partial payload exists',async t=>{
 const f=await fixture(t);await rm(join(f.source,'apps/macos-prototype/transport-policy.mjs'));
 await assert.rejects(()=>packageRuntime({sourceRoot:f.source,destination:f.destination}),/Could not resolve/);
 await assert.rejects(()=>stat(f.destination),{code:'ENOENT'});
});

test('packaging never overwrites a release or follows cross-directory source links',async t=>{
 const f=await fixture(t);await mkdir(f.destination);await writeFile(join(f.destination,'sentinel'),'Keep existing release');
 await assert.rejects(()=>packageRuntime({sourceRoot:f.source,destination:f.destination}),{code:'EEXIST'});
 assert.equal(await readFile(join(f.destination,'sentinel'),'utf8'),'Keep existing release');
 await rm(join(f.source,'apps/macos-prototype/service-transport.mjs'));
 await symlink('transport-policy.mjs',join(f.source,'apps/macos-prototype/service-transport.mjs'));
 await assert.rejects(()=>packageRuntime({sourceRoot:f.source,destination:join(f.root,'linked-payload')}),/symbolic links/);
});
