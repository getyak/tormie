// Read only receipts and bounded verdicts. No originals, replies, source
// identifiers, account details or tool arguments leave this module.
import {DatabaseSync} from 'node:sqlite';
import {join} from 'node:path';
import {parseReview,parseExpectation} from './review.mjs';

const dimensions=['grounding','usefulness','tone','memory','library'];
const avg=values=>values.length?Number((values.reduce((a,b)=>a+b,0)/values.length).toFixed(4)):null;
const ratio=(n,d)=>d?Number((n/d).toFixed(4)):null;

function writes(rows,key){
  const actual=row=>key==='memory'?row.counts.memories>0:row.counts.entries+row.counts.events>0;
  const positive=rows.filter(actual);
  const scores=positive.flatMap(r=>r.grade?[r.grade[key]]:[]);
  let tp=0,tn=0,fp=0,fn=0,uncertain=0,unlabeled=0;
  for(const row of rows){
    const label=row.expected?.[key];
    if(!label){unlabeled++;continue;}
    if(label==='uncertain'){uncertain++;continue;}
    if(label==='none'){if(actual(row))fp++;else tn++;}
    else if(actual(row))tp++;
    else fn++;
  }
  return {positive:positive.length,judgedPositive:scores.length,positiveScore:avg(scores),
    actionAgreement:{tp,tn,fp,fn,uncertain,unlabeled,precision:ratio(tp,tp+fp),recall:ratio(tp,tp+fn)}};
}

export function summarize(rows){
  const issues={};
  const complete=rows.filter(r=>r.checked);
  const judged=complete.filter(r=>r.grade);
  const sorted=complete.map(r=>r.elapsed).sort((a,b)=>a-b);
  for(const {grade} of judged)for(const key of grade.issues)issues[key]=(issues[key]??0)+1;
  return {attempted:rows.length,checked:complete.length,judged:judged.length,
    successfulReplies:complete.filter(r=>r.feedback==='complete'&&r.replyLength>0).length,
    libraryReady:complete.filter(r=>r.library==='ready').length,
    memoryFailed:complete.filter(r=>r.memory==='failed').length,
    elapsedMs:{p50:sorted[Math.ceil(sorted.length*.5)-1]??null,p95:sorted[Math.ceil(sorted.length*.95)-1]??null},
    scores:Object.fromEntries(dimensions.map(key=>[key,avg(judged.map(r=>r.grade[key]))])),issues,
    memory:{...writes(complete,'memory'),basis:memoryBasis(complete)},library:writes(complete,'library')};
}

// A review-only observation and a stated default have different consequences.
// Count per source and give stated items priority when both were written.
function memoryBasis(rows){
  const byExpectation={};
  for(const row of rows){
    const key=row.expected?.memory??'unlabeled';
    const counts=byExpectation[key]??={skipped:0,stated:0,reviewOnly:0,unknown:0};
    if(!row.counts.memories)counts.skipped++;
    else if(row.stated)counts.stated++;
    else if(row.reviewOnly)counts.reviewOnly++;
    else counts.unknown++;
  }
  return byExpectation;
}

// A row joins by both the input position and its opaque source reference.
// A comparison with missing or mismatched evidence stays visibly incomplete.
export function report({dir,variant,offsets}){
  if(!/^[a-z][a-z0-9_-]*$/.test(variant)||!offsets.every(x=>Number.isSafeInteger(x)&&x>=0))
    throw Error('Invalid lane selection');
  const judgments=new DatabaseSync(join(dir,'grades.db'),{readOnly:true});
  const rows=[],seen=new Set();
  try{
    judgments.exec('PRAGMA busy_timeout=15000');
    const grade=judgments.prepare('SELECT report FROM grades WHERE variant=? AND idx=? AND ref=?');
    const expectation=judgments.prepare('SELECT memory,library FROM labels WHERE idx=? AND ref=?');
    for(const offset of offsets){
      const lane=new DatabaseSync(join(dir,variant+'-'+offset,'tormie.sqlite'),{readOnly:true});
      try{
        lane.exec('PRAGMA busy_timeout=15000');
        const select=lane.prepare(`SELECT idx,ref,checked,feedback,library,memory,length(reply) AS replyLength,elapsed,counts,
          m.stated,m.reviewOnly FROM replay LEFT JOIN (
            SELECT j.source_id,MAX(i.basis='stated') stated,MAX(i.basis IN ('tentative','question')) reviewOnly
            FROM personal_jobs j JOIN personal_items i ON i.job=j.id GROUP BY j.source_id
          ) m ON m.source_id=replay.record_id`);
        for(const {idx,ref,counts,...row} of select.iterate()){
          if(seen.has(idx))throw Error('Overlapping replay lanes');
          seen.add(idx);
          const score=grade.get(variant,idx,ref),expect=expectation.get(idx,ref);
          const c=JSON.parse(counts??'{}');
          rows.push({...row,counts:{entries:c.entries,events:c.events??c.films,memories:c.memories},
            grade:score&&parseReview(score.report),expected:expect&&parseExpectation(JSON.stringify(expect))});
        }
      }finally{lane.close();}
    }
  }finally{judgments.close();}
  return summarize(rows);
}
