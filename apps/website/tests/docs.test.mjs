import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {docsPages,renderDocs} from '../src/docs-pages.mjs';
import {guides,reviewed,platforms} from '../../../packages/knowledge/product-guide.mjs';

const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
test('the public guide exposes every Chat topic without scripts or private data',()=>{
  const page=renderDocs(read('docs/index.html'));
  for(const [id,guide] of Object.entries(guides)){
    assert.ok(page.includes('id="'+id+'"') && page.includes('href="#'+id+'"'));
    assert.ok(page.includes(guide.title));
    assert.ok(!Object.hasOwn(guide,'chat'));
  }
  assert.ok(page.includes(reviewed));
  assert.doesNotMatch(page,/<!-- guide-|<!-- reviewed|undefined|tool_session_hash/);
  assert.match(read('index.html'),/href="\/docs\/"/);
  assert.match(read('public/sitemap.xml'),/tormie.com\/docs\//);
});
test('download badges use the same platform statuses as Chat',()=>{
  const page=docsPages().transformIndexHtml.handler(read('download/index.html'),{filename:'/download/index.html'});
  for(const p of platforms)assert.ok(page.includes('>'+p.status+'</span>'));
  assert.doesNotMatch(page,/<!-- status-/);
});

test('production downloads work without the gallery or a signed-in session',()=>{
  const page=read('download/index.html');
  assert.match(page,/https:\/\/apps.apple.com\/app\/id6828768708/);
  const mac=page.match(/href="(https:\/\/github.com\/getyak\/tormie\/releases\/download\/mac-v[\d.]+\/)Tormie-[\d.]+-\d+-arm64.zip"/);
  assert.ok(mac && page.includes(mac[1]+'SHA256SUMS.txt'));
  assert.ok(page.includes('href="/download/windows/checksum"') && page.includes('unsigned'));
  assert.doesNotMatch(page,/private preview|no public Mac installer/i);
  for(const view of ['agent','notes','photo']){
    assert.ok(page.includes('data-view="'+view+'"'));
    assert.equal(readFileSync(new URL('../public/assets/platforms/'+view+'.webp',import.meta.url)).toString('ascii',8,12),'WEBP');
  }
  assert.match(page,/fictional notes, generated photos and scripted replies/);
});

test('links outside the download page also point to current public channels',()=>{
  assert.match(read('public/voice-notes/index.html'),/apps.apple.com\/app\/id6828768708/);
  assert.match(read('index.html'),/href="\/download\/#mac"/);
  assert.match(read('public/chat-with-your-notes/index.html'),/platforms\/agent.webp/);
  const {version} = JSON.parse(readFileSync(new URL('../../../packages/public-cli/package.json', import.meta.url)));
  assert.ok(read('cli/index.html').includes('@getyak/tormie@' + version));
});
