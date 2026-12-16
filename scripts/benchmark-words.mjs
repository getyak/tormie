// Synthetic local benchmark. No account login, network, media or model.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { Store } from '../server/store.mjs';
import { CardTools } from '../server/card-tools.mjs';
import { Library } from '../server/library.mjs';

const dir=mkdtempSync(join(tmpdir(),'tormie-words-benchmark-'));
const store=new Store(dir);
try {
  store.library=new Library(store);
  const service=new CardTools(store);
  const user=store.createUser('benchmark@example.invalid','synthetic-password').id;
  const times={};
  const measure=async(key,fn)=>{
    const start=performance.now();
    const value=await fn();
    times[key]=Math.round((performance.now()-start)*10)/10;
    return value;
  };
  const topics=['音乐','庭院','登山','旅行','摄影','编程','设计','天文','阅读','花园','写作','朋友','咖啡'];
  const add=i=>store.createRecord(user,{
    text:(i%10===0?'误刷。一期一会。':'')+topics[i%13]+'。'+topics[Math.floor(i/13)%13]+'。项目 project'+(i%371)+
      '。沿着河边走到车站，经过书店。周末再来这里看看新书，整理上周留下来的想法，试着做个小实验。Weekend reading and a walk.',
    captured_at:new Date(Date.UTC(2025,0,1)+i*3600000).toISOString()
  },'note-'+i);
  for(let i=0;i<5000;i++)add(i);
  const run=(name,args)=>service.execute(user,'tormie_notes_'+name,args,{scope:{kind:'library'},budget:10000});
  const first=await measure('first_leaderboard',()=>run('words',{sort:'recurring',timeline:true}));
  assert.equal(first.coverage.analyzed,5000);
  const seed=add(5000);
  const updated=await measure('background_update',()=>store.words.execute(user,store.words.manifest(user),null,true));
  assert.equal(updated.scanned,1);
  const exact=await measure('count',()=>run('words',{term:'误刷'}));
  assert.equal(exact.stats.notes,501);
  await measure('cards_with_previews',()=>run('word_cards',{term:'误刷'}));
  await measure('earlier_notes',()=>run('word_links',{seed:{record_id:seed.id,version:1}}));
  await measure('warm_leaderboard',()=>run('words',{sort:'recurring',timeline:true}));
  await measure('unindexed_literal',()=>run('words',{term:'并未出现的短语'}));
  console.log(JSON.stringify({node:process.version,synthetic:true,initial:5000,updated,milliseconds:times},null,2));
} finally {
  store.close();
  rmSync(dir,{recursive:true,force:true});
}
