// One writer per lane. The judge is an injected, tool-free, stateless request.
// Store bounded decisions and their evidence fingerprint, never a raw response.
import {DatabaseSync} from 'node:sqlite';
import {createHash,randomInt} from 'node:crypto';
import {join} from 'node:path';
import {lstatSync,readFileSync} from 'node:fs';
import {
  expectationRequest,parseExpectation,reviewRequest,parseReview,comparisonRequest,parseComparison
} from './review.mjs';

function lane(root,variant,offset) {
  if(!/^[a-z][a-z0-9_-]*$/.test(variant)||!Number.isSafeInteger(offset)||offset<0)throw Error('Invalid lane');
  const dir=join(root,variant+'-'+offset);
  const stat=lstatSync(dir);
  if(!stat.isDirectory()||stat.mode&0o077||!/^[a-f0-9]{64}$/.test(readFileSync(join(dir,'.tormie-replay'),'utf8')))
    throw Error('Expected private replay lane');
  const db=new DatabaseSync(join(dir,'tormie.sqlite'),{readOnly:true});
  db.exec('PRAGMA busy_timeout=15000');
  return db;
}

const cases=`SELECT idx,ref,record_id,reply,feedback,memory,library,text,captured_at FROM replay
  JOIN records ON records.id=replay.record_id WHERE checked=1`;

function evidence(db,row){
  const id=row.record_id;
  const memory=db.prepare(`SELECT section,basis,value,until FROM personal_items i
    JOIN personal_jobs j ON i.job=j.id WHERE j.source_id=? ORDER BY i.rowid`).all(id);
  const library=[
    ...db.prepare('SELECT type,summary,fields FROM library_entries WHERE record_id=? ORDER BY rowid').all(id),
    ...db.prepare('SELECT category,title,summary,fields FROM collection_events WHERE record_id=? ORDER BY rowid').all(id)
  ];
  return {
    note:{text:row.text,captured_at:row.captured_at},reply:row.reply,memory,library,
    execution:{feedback:row.feedback,memory:row.memory,library:row.library}
  };
}

export async function judgeLane({dir,variant,offset,asOf,compareTo,judge,stop=()=>false}){
  const stat=lstatSync(dir);
  if(!stat.isDirectory()||stat.mode&0o077)throw Error('Use a private campaign directory');
  if(typeof judge!=='function'||!Number.isFinite(Date.parse(asOf))||compareTo===variant)
    throw Error('Invalid review plan');
  const src=lane(dir,variant,offset);
  let other,out;
  try{
    if(compareTo)other=lane(dir,compareTo,offset);
    out=new DatabaseSync(join(dir,'grades.db'));
    out.exec(`PRAGMA busy_timeout=15000;
      CREATE TABLE IF NOT EXISTS grades(variant TEXT,idx INTEGER,ref TEXT,report TEXT,elapsed INTEGER,PRIMARY KEY(variant,idx));
      CREATE TABLE IF NOT EXISTS labels(idx INTEGER PRIMARY KEY,ref TEXT,memory TEXT,library TEXT);
      CREATE TABLE IF NOT EXISTS pairs(l TEXT,r TEXT,idx INTEGER,ref TEXT,first TEXT,choice TEXT,useful TEXT,reason TEXT,PRIMARY KEY(l,r,idx));
      CREATE TABLE IF NOT EXISTS proofs(idx INTEGER PRIMARY KEY,digest TEXT);`);
    const at=other?.prepare(cases+' AND idx=?');
    const label=out.prepare('SELECT ref FROM labels WHERE idx=?');
    const grade=out.prepare('SELECT ref FROM grades WHERE variant=? AND idx=?');
    const pair=out.prepare('SELECT ref FROM pairs WHERE l=? AND r=? AND idx=?');
    for(const row of src.prepare(cases+' ORDER BY idx').iterate()){
      if(stop())return;
      const {idx,ref,text:body,captured_at:ts}=row;
      const prior=at?.get(idx);
      if(other&&(!prior||prior.ref!==ref||prior.text!==body||prior.captured_at!==ts))throw Error('Unmatched comparison');
      const hash=createHash('sha256').update(JSON.stringify([ref,body,ts,asOf])).digest('hex');
      out.prepare('INSERT OR IGNORE INTO proofs VALUES(?,?)').run(idx,hash);
      if(out.prepare('SELECT digest FROM proofs WHERE idx=?').get(idx).digest!==hash)throw Error('Evidence changed');
      const expected=label.get(idx),scored=grade.get(variant,idx),compared=other&&pair.get(compareTo,variant,idx);
      if([expected,scored,compared].some(x=>x&&x.ref!==ref))throw Error('Conflicting reference');
      if(!expected){
        const value=parseExpectation(await judge('expected',expectationRequest({body,ts,asOf})));
        out.prepare('INSERT INTO labels VALUES(?,?,?,?)').run(idx,ref,value.memory,value.library);
      }
      if(stop())return;
      if(!scored){
        const start=Date.now();
        const value=parseReview(await judge('judge',reviewRequest(evidence(src,row))));
        out.prepare('INSERT INTO grades VALUES(?,?,?,?,?)').run(variant,idx,ref,JSON.stringify(value),Date.now()-start);
      }
      if(stop())return;
      if(other&&!compared){
        const flip=randomInt(2);
        const versions=flip?[variant,compareTo]:[compareTo,variant];
        const [a,b]=flip?[row,prior]:[prior,row];
        const winner=key=>key==='tie'?'tie':versions[key==='A'?0:1];
        const result=a.reply===b.reply?{choice:'tie',usefulness:'tie',reason:'equivalent'}:
          parseComparison(await judge('blind',comparisonRequest(body,a.reply,b.reply)));
        out.prepare('INSERT INTO pairs VALUES(?,?,?,?,?,?,?,?)').run(compareTo,variant,idx,ref,versions[0],
          winner(result.choice),winner(result.usefulness),result.reason);
      }
    }
  }finally{out?.close();other?.close();src.close();}
}
