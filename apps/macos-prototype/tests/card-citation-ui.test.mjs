import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium, webkit } from 'playwright';
import { fixture } from './helpers/mac-surface.mjs';

const id=number=>`11111111-1111-4111-8111-${String(number).padStart(12,'0')}`;
const source=number=>({record_id:id(number),version:number===1?1:2,coordinate:number===1?'derived_transcript':'original_text',source_hash:'a'.repeat(64)});
const href=number=>`#tormie-source/${id(number)}/${number===1?1:2}/${number===1?'derived_transcript':'original_text'}`;
async function prepare(t,engine=chromium,signedIn=false){
  const result=await fixture(t,engine,{signedIn});const {page,state,old}=result;
  state.records[0].id=id(1);state.records[0].text='A newer synthetic edit is kept apart from the cited transcript.';
  for(const thread of state.threads){thread.recordId=id(1);thread.sourceLayer||='original_text';}
  state.threads[0].sourceHash='a'.repeat(64);state.threads[0].capturedAt='2026-11-10T01:00:00Z';
  for(const run of state.runs)run.recordId=id(1);
  const text='# Finding room for unplanned time\n\nAcross these notes, a useful pattern is emerging: protect one small part of the evening before adding another plan.\n\n'+
    Array.from({length:8},(_,index)=>`- ${['Leave an evening open','Notice the plans that restore energy','Keep the first step reversible','Separate a wish from a commitment','Preserve space for a walk','Review what changed','Make the next choice smaller','Return to the original wording'][index]} [${index+1}](${href(index+1)})`).join('\n')+
    `\n\nThis is a bounded interpretation. A [search candidate](${href(99)}) has not been inspected.`;
  state.threads[0].messages[0].text=text;state.runs[0].text=text;
  state.runs[0].toolRequests=Array.from({length:7},(_,index)=>({id:'read-'+(index+2),connectionId:'tormie-cards',name:'tormie_notes_read',status:'completed',result:{ref:source(index+2),text:'Synthetic inspected card '+(index+2)+': a small part of the evening can remain open.',captured_at:'2026-11-10T01:00:00Z'}}));
  state.runs[0].toolRequests.push({id:'candidate',connectionId:'tormie-cards',name:'tormie_notes_search',status:'completed',result:{items:[{ref:source(99),preview:'A candidate is not inspected evidence.'}]}});
  state.recordsRevision='citation-demo';
  await page.evaluate(next=>window.emitSyntheticState(next),state);
  await page.locator('#work-read-completed').click();
  await page.getByRole('dialog',{name:'A result from Pi',exact:true}).waitFor();
  return {...result,old};
}

for(const engine of [chromium,webkit])test(`${engine.name()}: Mac replies render many trusted inline sources and preview frozen demo versions without a request`,async t=>{
  const {page,state,old,errors}=await prepare(t,engine);
  const requests=[];await page.route('**/api/research/read',route=>{requests.push(route.request().postDataJSON());return route.fulfill({status:500,json:{error:'The synthetic demo must not read an account.'}});});
  const dialog=page.getByRole('dialog',{name:'A result from Pi',exact:true});
  assert.equal(await dialog.locator('a.card-citation').count(),8);
  assert.equal(await dialog.locator('a.card-citation').filter({hasText:'search candidate'}).count(),0);
  const citation=dialog.locator('a.card-citation').first();await citation.hover();
  const preview=page.getByRole('dialog',{name:'Cited card',exact:true});
  await preview.getByText(old,{exact:true}).waitFor();
  assert.match(await preview.innerText(),/Derived transcript · v1/);
  if(process.env.TORMIE_CITATION_EVIDENCE){await mkdir(process.env.TORMIE_CITATION_EVIDENCE,{recursive:true});await page.screenshot({path:process.env.TORMIE_CITATION_EVIDENCE+'/'+engine.name()+'-mac-many-citations.png',animations:'disabled'});}
  await page.keyboard.press('Escape');assert.equal(await preview.count(),0);
  await citation.click();await page.getByRole('dialog',{name:'Transcript · version 1',exact:true}).waitFor();
  assert.equal(await page.locator('.source-original').innerText(),old);
  assert.equal(requests.length,0);
  assert.equal(state.records[0].version,2);assert.deepEqual(errors,[]);
});

test('Mac source previews send exact bounded requests and discard late responses after an account boundary',async t=>{
  const {page,state,errors}=await prepare(t,webkit,true);
  let begin,release,finished;
  const began=new Promise(resolve=>{begin=resolve;}),pending=new Promise(resolve=>{release=resolve;}),done=new Promise(resolve=>{finished=resolve;});
  const requests=[];
  await page.route('**/api/research/read',async route=>{
    requests.push(route.request().postDataJSON());begin();await pending;
    try{await route.fulfill({json:{result:{ref:source(2),coordinate:'original_text',text:'LATE_PRIVATE_SOURCE_SENTINEL'}}});}catch{}finally{finished();}
  });
  await page.locator('.record-result-modal a.card-citation').nth(1).hover();await began;
  assert.deepEqual(requests[0],{...source(2),offset:0,length:1600});
  await page.evaluate(account=>window.emitSyntheticBoundary({account}),{status:'signed_out',workspaceKey:'signed-out',generation:state.account.generation+1});
  await page.getByRole('dialog',{name:'Cited card',exact:true}).waitFor({state:'detached'});
  release();await done;
  assert.equal(await page.getByText('LATE_PRIVATE_SOURCE_SENTINEL',{exact:true}).count(),0);
  assert.equal(await page.locator('a.card-citation').count(),0);assert.deepEqual(errors,[]);
});
