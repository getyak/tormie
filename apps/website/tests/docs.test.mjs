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
