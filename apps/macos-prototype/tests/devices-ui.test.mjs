import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync} from 'node:fs';
import {chromium,webkit} from 'playwright';
import {fixture} from './helpers/mac-surface.mjs';

for(const engine of [chromium,webkit])test(`${engine.name()}: Mac opens shared Devices from Settings and confirms remote sign-out`,async t=>{
 const {page,state,errors}=await fixture(t,engine,{signedIn:true});
 const row={id:'20000000-0000-4000-8000-000000000001',client:'macos',platform:'macOS',browser:null,current:true,status:'online',sign_in_method:'email',created_at:'2026-11-11T01:12:00Z',last_seen_at:'2026-11-12T02:23:00Z',expires_at:'2027-12-11T01:12:00Z',ended_at:null};
 const peer={...row,id:'20000000-0000-4000-8000-000000000002',client:'ios',platform:'iOS',current:false};let removed=false;const writes=[];
 await page.route('**/api/shared/**',async route=>{
  const req=route.request(),path=new URL(req.url()).pathname.slice('/api/shared'.length);
  if(path==='/config')return route.fulfill({json:{auth:{providers:{email:true},native_identity_linking:false}}});
  if(path==='/auth/session')return route.fulfill({json:{user:{id:state.account.userId,email:state.account.email,providers:['email']},session:{realm:state.account.origin}}});
  if(path==='/onboarding')return route.fulfill({json:{onboarding:{status:'active',step:'welcome',version:1}}});
  if(path==='/auth/devices')return route.fulfill({json:{user_id:state.account.userId,server_time:'2026-11-12T02:23:30Z',devices:removed?[row]:[row,peer],recent_sign_ins:[row,{...peer,...(removed?{status:'signed_out',ended_at:'2026-11-12T02:23:30Z'}:{})}]}});
  if(path==='/auth/devices/'+peer.id&&req.method()==='DELETE'){writes.push(path);removed=true;return route.fulfill({json:{ok:true}});}
  return route.fulfill({status:404,json:{error:'Synthetic route unavailable'}});
 });
 await page.getByRole('button',{name:'Open Settings',exact:true}).click();await page.getByRole('button',{name:'Devices',exact:true}).click();
 await page.getByText('This device',{exact:true}).waitFor();assert.equal(writes.length,0);mkdirSync('/tmp/tormie-devices-evidence',{recursive:true});
 if(engine===chromium)await page.screenshot({path:'/tmp/tormie-devices-evidence/mac-desktop.png'});
 await page.getByRole('button',{name:'Sign out Tormie for iPhone',exact:true}).click();assert.equal(writes.length,0);
 await page.getByRole('button',{name:'Sign out device',exact:true}).click();await page.getByText('Device signed out.',{exact:true}).waitFor();assert.equal(writes.length,1);assert.equal(await page.locator('[data-device-id]').count(),1);assert.deepEqual(errors,[]);
});
