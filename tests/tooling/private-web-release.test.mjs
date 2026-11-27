import test from 'node:test';import assert from 'node:assert/strict';import {mkdtemp,mkdir,writeFile,readFile,symlink,readlink,rm,chmod} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join} from 'node:path';import {createHash} from 'node:crypto';import {preparePrivateWebRelease} from '../../scripts/prepare-private-web-release.mjs';
test('private Web stage preserves resident backend/config links and adds only fixed public routes',async t=>{const root=await mkdtemp(join(tmpdir(),'tormie-web-overlay-'));t.after(()=>rm(root,{recursive:true,force:true}));const resident=join(root,'resident'),payload=join(root,'payload'),destination=join(root,'candidate');for(const p of [join(resident,'scripts'),join(resident,'server'),join(payload,'apps/web')])await mkdir(p,{recursive:true});const source="const routes=new Map();\nroutes.set('/', routes.get('/index.html'));\nexport const backend='resident';\n";await writeFile(join(resident,'scripts/serve.mjs'),source);await chmod(join(resident,'scripts/serve.mjs'),0o444);await writeFile(join(resident,'server/http.mjs'),'resident backend');await writeFile(join(root,'runtime.env'),'private runtime');await symlink(join(root,'runtime.env'),join(resident,'.env'));await writeFile(join(payload,'apps/web/index.html'),'<p>Synthetic shared desktop</p>');await writeFile(join(payload,'apps/web/desktop-assets.json'),'["desktop-application.mjs"]');const sha=createHash('sha256').update(source).digest('hex');await assert.rejects(()=>preparePrivateWebRelease({resident,payload,destination,expectedServeHash:'wrong'}),/baseline/);const result=await preparePrivateWebRelease({resident,payload,destination,expectedServeHash:sha});assert.equal(result.backendPreserved,true);assert.equal(await readFile(join(destination,'apps/web/desktop-assets.json'),'utf8'),'["desktop-application.mjs"]');assert.equal(await readFile(join(destination,'server/http.mjs'),'utf8'),'resident backend');assert.equal(await readlink(join(destination,'.env')),join(root,'runtime.env'));assert.equal(await readFile(join(resident,'scripts/serve.mjs'),'utf8'),source);assert.match(await readFile(join(destination,'scripts/serve.mjs'),'utf8'),/apps\/web\/index.html/);assert.equal(await readFile(join(destination,'apps/web/index.html'),'utf8'),'<p>Synthetic shared desktop</p>');});
for(const hostile of ['apps','apps/web','apps/web/index.html','scripts','scripts/serve.mjs','web-overlay-receipt.json'])test('private staging rejects resident overlay link '+hostile+' before touching its target',async t=>{const root=await mkdtemp(join(tmpdir(),'tormie-overlay-link-'));t.after(()=>rm(root,{recursive:true,force:true}));const resident=join(root,'resident'),payload=join(root,'payload'),outside=join(root,'live-target'),destination=join(root,'candidate');await mkdir(join(resident,'scripts'),{recursive:true});await mkdir(join(payload,'apps/web'),{recursive:true});const source="routes.set('/', routes.get('/index.html'));\n";await writeFile(join(resident,'scripts/serve.mjs'),source);await writeFile(join(payload,'apps/web/index.html'),'replacement');const directory=['apps','apps/web','scripts'].includes(hostile);if(directory){await mkdir(outside,{recursive:true});if(hostile==='scripts')await writeFile(join(outside,'serve.mjs'),source);else await writeFile(join(outside,'sentinel'),'live public bytes');}else await writeFile(outside,hostile==='scripts/serve.mjs'?source:'live public bytes');await mkdir(join(resident,hostile,'..'),{recursive:true});if(hostile==='scripts'||hostile==='scripts/serve.mjs')await rm(join(resident,hostile),{recursive:true,force:true});await symlink(outside,join(resident,hostile));const preserved=await readFile(directory?join(outside,hostile==='scripts'?'serve.mjs':'sentinel'):outside);await assert.rejects(()=>preparePrivateWebRelease({resident,payload,destination,expectedServeHash:createHash('sha256').update(source).digest('hex')}),/symbolic|symlink|regular/i);assert.deepEqual(await readFile(directory?join(outside,hostile==='scripts'?'serve.mjs':'sentinel'):outside),preserved);});
test('private staging refuses release-local database directories before copying',async t=>{const root=await mkdtemp(join(tmpdir(),'tormie-overlay-data-'));t.after(()=>rm(root,{recursive:true,force:true}));const resident=join(root,'resident'),payload=join(root,'payload'),destination=join(root,'candidate');await mkdir(join(resident,'scripts'),{recursive:true});await mkdir(join(resident,'.private/data'),{recursive:true});await mkdir(join(payload,'apps/web'),{recursive:true});const source="routes.set('/', routes.get('/index.html'));\n";await writeFile(join(resident,'scripts/serve.mjs'),source);await writeFile(join(resident,'.private/data/tormie.sqlite'),'Synthetic resident database');await writeFile(join(payload,'apps/web/index.html'),'Synthetic shared surface');await assert.rejects(()=>preparePrivateWebRelease({resident,payload,destination,expectedServeHash:createHash('sha256').update(source).digest('hex')}),/private data outside/);});

test('private Web staging includes the cursive face and its license as fixed public resources', async t => {
  const root = await mkdtemp(join(tmpdir(), 'tormie-cursive-overlay-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const resident = join(root, 'resident'), payload = join(root, 'payload'), destination = join(root, 'candidate');
  await mkdir(join(resident, 'scripts'), { recursive: true });
  await mkdir(join(payload, 'design/fonts'), { recursive: true });
  const source = "routes.set('/', routes.get('/index.html'));\n";
  await writeFile(join(resident, 'scripts/serve.mjs'), source);
  for (const name of ['TormieCursive-Regular.woff2', 'Caveat-OFL.txt']) {
    await writeFile(join(payload, 'design/fonts', name), await readFile(new URL('../../design/fonts/' + name, import.meta.url)));
  }
  const receipt = await preparePrivateWebRelease({ resident, payload, destination, expectedServeHash: createHash('sha256').update(source).digest('hex') });
  for (const name of ['TormieCursive-Regular.woff2', 'Caveat-OFL.txt']) {
    const bytes = await readFile(join(destination, 'design/fonts', name));
    assert.equal(receipt.assets['design/fonts/' + name], createHash('sha256').update(bytes).digest('hex'));
  }
});

for (const variant of ['legacy', 'current', 'unknown']) test(`opening artwork staging handles the ${variant} resident MIME table safely`, async t => {
  const root = await mkdtemp(join(tmpdir(), 'tormie-opening-overlay-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const resident = join(root, 'resident'), payload = join(root, 'payload'), destination = join(root, 'candidate');
  await mkdir(join(resident, 'scripts'), { recursive: true });
  await mkdir(join(payload, 'design/assets/tormie'), { recursive: true });
  const mime = variant === 'unknown' ? '' : "const mime = { png: 'image/png'," + (variant === 'current' ? " webp: 'image/webp'," : '') + ' };\n';
  const source = "routes.set('/', routes.get('/index.html'));\n" + mime;
  await writeFile(join(resident, 'scripts/serve.mjs'), source);
  const image = await readFile(new URL('../../design/assets/tormie/opening.webp', import.meta.url));
  await writeFile(join(payload, 'design/assets/tormie/opening.webp'), image);
  const options = { resident, payload, destination, expectedServeHash: createHash('sha256').update(source).digest('hex') };
  if (variant === 'unknown') {
    await assert.rejects(() => preparePrivateWebRelease(options), /static MIME anchor changed/);
    await assert.rejects(() => readFile(join(destination, 'scripts/serve.mjs')), { code: 'ENOENT' });
  } else {
    const receipt = await preparePrivateWebRelease(options);
    const candidate = await readFile(join(destination, 'scripts/serve.mjs'), 'utf8');
    assert.equal(receipt.backendPreserved, true);
    assert.equal(receipt.candidateServeHash, createHash('sha256').update(candidate).digest('hex'));
    assert.equal(candidate.match(/webp: 'image\/webp'/g).length, 1);
    assert.ok(candidate.includes('/design/assets/tormie/opening.webp'));
    assert.deepEqual(await readFile(join(destination, 'design/assets/tormie/opening.webp')), image);
  }
  assert.equal(await readFile(join(resident, 'scripts/serve.mjs'), 'utf8'), source);
});
