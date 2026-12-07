import {test} from 'node:test';
import assert from 'node:assert/strict';
import {webkit} from 'playwright';
import sharp from 'sharp';
import {fixture} from './helpers/mac-surface.mjs';

// A derived preview is a WebP the service renders for HEIC too, so the Mac host
// must read it instead of a multi-megabyte original that WebKit alone decodes.
test('Mac Notes reads a derived preview for a HEIC photo instead of its original', async t=>{
  const {page,state,errors}=await fixture(t,webkit,{signedIn:true,native:true,desktop:true,capabilities:{image_previews:true}});
  const asset={id:'22222222-2222-4222-8222-222222222222',mime_type:'image/heic',filename:'Synthetic photo.HEIC'};
  state.records[0].assets=[asset];
  const png=await sharp({create:{width:96,height:64,channels:3,background:'#769b7f'}}).png().toBuffer();
  const reads=[];
  await page.route('**/api/account/assets/**',route=>{
    const url=new URL(route.request().url());
    reads.push(url.pathname+(url.searchParams.get('size')?'?size='+url.searchParams.get('size'):''));
    if(url.pathname.endsWith('/preview'))return route.fulfill({contentType:'image/png',body:png});
    return route.fulfill({status:500,contentType:'application/octet-stream',body:'synthetic original'});
  });
  await page.evaluate(value=>window.emitSyntheticState(value),state);
  const tile=page.locator('[data-note-photo][data-asset="'+asset.id+'/0"]');
  const image=tile.getByRole('img',{name:asset.filename,exact:true});
  await image.waitFor();
  assert.match(await image.getAttribute('src'),/\/preview\?[^/]*size=(480|960)/);
  assert.equal(await tile.getAttribute('data-photo-state'),'ready');
  assert.deepEqual(reads.filter(read=>!read.includes('/preview')),[]);
  assert.deepEqual(errors,[]);
});
