// Read-only accounting. Capture, dialogue and evaluation work share a ledger
// but only explicitly selected, completed cohorts define per-person rates.
import {DatabaseSync} from 'node:sqlite';
import {readdirSync,lstatSync,readFileSync,writeFileSync,linkSync,unlinkSync} from 'node:fs';
import {createHash,randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {units} from './ledger.mjs';

const phases=['feedback','library','memory'];
const safeLabel=/^[a-z][a-z0-9_-]*$/i;
const sum=(rows,key)=>rows.reduce((total,row)=>total+row[key],0);
export function combineUsage(rows){
  const keys=['requests','settled','unknown','rejected','pending','input','output','cached','cost','held'];
  const result=Object.fromEntries(keys.map(key=>[key,sum(rows,key)]));
  return {...result,tokens:result.input+result.output,usd:result.cost/units,heldUSD:result.held/units};
}

function read(dir,fn){
  const db=new DatabaseSync(join(dir,'tormie.sqlite'),{readOnly:true});
  try{return fn(db);}finally{db.close();}
}
function costGroups(dir){
  const db=new DatabaseSync(join(dir,'budget.db'),{readOnly:true});
  try{
    const model=db.prepare('PRAGMA table_info(spend)').all().some(c=>c.name==='model')?'model':"'legacy'";
    const groups=db.prepare(`SELECT stage,${model} AS model,min(started) AS start,max(started) AS end,
      count(*) AS requests,sum(status='settled') AS settled,sum(status='rejected') AS rejected,
      sum(status='unknown') AS unknown,sum(status='pending') AS pending,
      coalesce(sum(in_tokens),0) AS input,coalesce(sum(out_tokens),0) AS output,coalesce(sum(hit),0) AS cached,
      coalesce(sum(cost),0) AS cost,coalesce(sum(CASE WHEN cost IS NULL THEN reserved ELSE 0 END),0) AS held
      FROM spend GROUP BY 1,2 ORDER BY 1,2`).all();
    if(!groups.length)throw Error('No campaign receipts');
    for(const row of groups){
      if(row.requests!==row.settled+row.unknown+row.rejected+row.pending||row.cached>row.input)
        throw Error('Invalid usage totals');
    }
    return groups;
  }finally{db.close();}
}

function denominators(dir,variant,offsets,dialogue,seen){
  if(!safeLabel.test(variant)||!Array.isArray(offsets)||!offsets.length||
      offsets.some(n=>!Number.isSafeInteger(n)||n<0)||new Set(offsets).size!==offsets.length)
    throw Error('Invalid cohort');
  const parent=dialogue?join(dir,'dialogues'):dir;
  const included=new Set(offsets.map(offset=>variant+'-'+offset));
  for(const entry of readdirSync(parent,{withFileTypes:true})){
    if(entry.isDirectory()&&entry.name.startsWith(variant+'-')&&/^\d+$/.test(entry.name.slice(variant.length+1))&&
        !included.has(entry.name))throw Error('All lanes for this stage prefix must be included');
  }
  return offsets.reduce((n,offset)=>{
    const folder=join(dir,dialogue?'dialogues':'',variant+'-'+offset);
    return n+read(folder,db=>{
      const users=db.prepare('SELECT count(*) AS n FROM users').get().n;
      if(users!==1)throw Error('Expected one isolated workspace owner');
      const rows=db.prepare(dialogue?'SELECT done AS finished FROM turns':
        'SELECT checked AS finished,ref FROM replay').all();
      if(!rows.length||rows.some(row=>row.finished!==1))throw Error('Incomplete cohort');
      if(!dialogue)for(const row of rows){
        if(!row.ref||seen.has(row.ref))throw Error('Repeated capture in a single-person cohort');
        seen.add(row.ref);
      }
      return rows.length;
    });
  },0);
}

export function campaignUsage({dir,captures={},dialogues={}}){
  const groups=costGroups(dir);
  const totals=combineUsage(groups);
  if(totals.pending)throw Error('Unsettled campaign');
  const result={start:Math.min(...groups.map(g=>g.start)),end:Math.max(...groups.map(g=>g.end)),totals,groups,dialogues:{}};
  const seen=new Set();
  const labels=Object.keys(captures);
  if(labels.length){
    const count=labels.reduce((n,v)=>n+denominators(dir,v,captures[v],false,seen),0);
    const stages=Object.fromEntries(phases.map(p=>{
      const refs=labels.map(v=>v+'.'+p);
      const rows=groups.filter(g=>refs.includes(g.stage));
      if(refs.some(ref=>!rows.some(r=>r.stage===ref)))throw Error('Missing capture stage');
      return [p,combineUsage(rows)];
    }));
    result.capture={count,stages,...combineUsage(Object.values(stages))};
  }
  for(const [v,offsets] of Object.entries(dialogues)){
    if(labels.includes(v))throw Error('Dialogue and capture labels overlap');
    const count=denominators(dir,v,offsets,true,seen);
    const selected=groups.filter(g=>g.stage.startsWith(v+'.'));
    if(!selected.length)throw Error('Missing dialogue receipts');
    result.dialogues[v]={count,...combineUsage(selected)};
  }
  return result;
}

export function forecast(capture,cards,dialogue,turns,days=1){
  if(![cards,turns,days].every(v=>Number.isFinite(v)&&v>=0)||!(capture?.count>0)||turns&&!(dialogue?.count>0))
    throw Error('Invalid workload');
  const scaled=key=>days*(cards*capture[key]/capture.count+(turns?turns*dialogue[key]/dialogue.count:0));
  return {input:scaled('input'),output:scaled('output'),cached:scaled('cached'),
    tokens:scaled('tokens'),usd:scaled('usd')};
}

// The account stays in its original private workspace. Pin identity and
// paths without copying sessions, keys, addresses or note content.
export function retainCampaign(plan,sourceTag){
  if(!/^[a-f0-9]{64}$/.test(sourceTag))throw Error('Expected a verified source fingerprint');
  const {dir}=plan;
  const info=lstatSync(dir);
  if(!info.isDirectory()||(info.mode&0o077))throw Error('Use a private campaign directory');
  const workspaces=[];
  function scan(folder){
    for(const entry of readdirSync(join(dir,folder),{withFileTypes:true})){
      const relative=join(folder,entry.name);
      if(entry.isDirectory())scan(relative);
      if(entry.name!=='tormie.sqlite')continue;
      if(!entry.isFile())throw Error('Expected a local workspace');
      const identity=read(join(dir,folder),db=>{
        const owners=db.prepare('SELECT id FROM users').all();
        if(owners.length!==1||!owners[0].id)throw Error('Ambiguous workspace owner');
        return createHash('sha256').update(owners[0].id).digest('hex');
      });
      workspaces.push({relative,identity});
    }
  }
  scan('');
  if(!workspaces.length)throw Error('Missing evaluation workspaces');
  workspaces.sort((a,b)=>a.relative.localeCompare(b.relative,'en'));
  const record={version:1,sourceTag,workspaces,usage:campaignUsage(plan)};
  const path=join(dir,'retained.json');
  const tmp=path+'.'+randomUUID();
  const serialized=JSON.stringify(record,null,2)+'\n';
  writeFileSync(tmp,serialized,{flag:'wx',mode:0o600});
  try{
    try{linkSync(tmp,path);}
    catch(error){
      if(error.code!=='EEXIST')throw error;
      if(!lstatSync(path).isFile()||readFileSync(path,'utf8')!==serialized)
        throw Error('Retained campaign changed. Keep the original and start a new campaign.');
    }
  }finally{unlinkSync(tmp);}
  return record;
}
