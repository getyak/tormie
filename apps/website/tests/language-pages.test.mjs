import {test} from 'node:test';
import assert from 'node:assert/strict';
import {languagePages} from '../src/language-pages.mjs';

test('localized introductions link every locale and disclose synthetic sources',()=>{
 const plugin=languagePages(),pages=new Map();
 plugin.generateBundle.call({emitFile:({fileName,source})=>pages.set(fileName,source)});
 assert.equal(pages.size,3);
 for(const lang of ['zh-Hans','zh-Hant','ja']){
  const path=lang.toLowerCase()+'/index.html',html=pages.get(path);
  assert.ok(html.includes('<html lang="'+lang+'">'));
  assert.match(html,/虚构|虛構|架空/);
  assert.equal(html.match(/<figcaption>/g)?.length,3);
  assert.equal(html.match(/rel="alternate"/g)?.length,4);
  assert.match(html,/href="\/privacy\/"/);
  assert.doesNotMatch(html,/<script|<form/);
  let body;
  plugin.configureServer({middlewares:{use:fn=>fn({url:'/'+path},{setHeader(){},end:x=>body=x})}});
  assert.equal(body,html);
 }
});
