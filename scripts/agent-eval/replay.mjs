// Programmatic entry point. It has no credentials and never opens the
// configured service database. Only the caller-provided transport can send.
import {createHash,randomUUID} from 'node:crypto';
import {mkdirSync,readdirSync,readFileSync,writeFileSync,lstatSync} from 'node:fs';
import {join} from 'node:path';
import {setTimeout as wait,setImmediate as yieldTurn} from 'node:timers/promises';
import {configuration} from '../../server/config.mjs';
import {createApplication} from '../../server/http.mjs';

const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const endpoint='https://replay.invalid';
const running=new Set();

function prepare(dir,rows,seed,offset,variant){
  if(!Number.isSafeInteger(seed)||!Number.isSafeInteger(offset)||seed<0||offset<seed||seed>rows.length||
    !/^[a-z][a-z0-9_-]*$/.test(variant))throw Error('Invalid replay plan');
  let time=-Infinity;
  const seen=new Set();
  for(const row of rows){
    const stamp=Date.parse(row.ts);
    if(!Number.isFinite(stamp)||stamp<time||!row.ref||seen.has(row.ref)||typeof row.body!=='string'||!row.body.trim()||
      !Array.isArray(row.tags))throw Error('Expected ordered, unique, nonempty text captures');
    seen.add(row.ref);
    time=stamp;
  }
  mkdirSync(dir,{recursive:true,mode:0o700});
  const stat=lstatSync(dir);
  if(!stat.isDirectory()||(stat.mode&0o077))throw Error('Use a private replay directory');
  const marker=join(dir,'.tormie-replay');
  const fingerprint=digest(['v1',variant,seed,offset,rows]);
  const files=readdirSync(dir);
  if(!files.length)writeFileSync(marker,fingerprint,{flag:'wx',mode:0o600});
  else if(!files.includes('.tormie-replay')||readFileSync(marker,'utf8')!==fingerprint)
    throw Error('Use an empty directory or resume the identical ordered dataset and variant');
  return stat.dev+':'+stat.ino;
}

export async function replayCaptures({dir,rows,variant,offset=0,seed=0,transport,prepareOnly=false,stop=()=>false,onReceipt=()=>{}}){
  if(!prepareOnly&&typeof transport!=='function')throw Error('Provide an explicit evaluation transport');
  const key=prepare(dir,rows,seed,offset,variant);
  if(running.has(key))throw Error('Lane already active');
  running.add(key);
  let app,calls=0;
  try{
    const config=configuration({TORMIE_DATA_DIR:dir,TORMIE_AI_PROVIDER:'deepseek',DEEPSEEK_API_KEY:'fixture',
      DEEPSEEK_BASE_URL:endpoint,DEEPSEEK_MODEL:'evaluation',TORMIE_WEB_SEARCH_ENABLED:'0',TORMIE_AI_TIMEOUT_MS:'180000'});
    app=createApplication({config,startBackgroundWork:false,fetchImpl:(url,options)=>{
      if(prepareOnly||String(url)!==endpoint+'/chat/completions')throw Error('Unexpected evaluation destination');
      calls++;
      return transport(JSON.parse(options.body),options.signal);
    }});
    const {store,library,runs}=app,{db,personalMemory:memory}=store;
    const email='evaluation@example.invalid';
    const users=db.prepare('SELECT id,email FROM users').all();
    if(users.length>1||users.length&&users[0].email!==email)throw Error('Unexpected replay workspace');
    const user=users[0]?.id??store.createUser(email,randomUUID()).id;
    if(!users.length){
      const disclosure_version=store.privacy.disclosure().version;
      store.privacy.update(user,{ai_processing:true,voice_transcription:false,disclosure_version});
      library.setSettings(user,{enabled:true,agent_read_enabled:true,disclosure_version});
      memory.configure(user,{notes:true,messages:true,chat:true,timezone:'Asia/Shanghai'});
    }
    db.exec(`CREATE TABLE IF NOT EXISTS replay(idx INTEGER PRIMARY KEY,ref TEXT UNIQUE,record_id TEXT,run_id TEXT,
      started INTEGER,elapsed INTEGER,feedback TEXT,reply TEXT,library TEXT,memory TEXT,counts TEXT,calls INTEGER,checked INTEGER)`);
    const input=row=>({kind:'text',text:row.body,tags:row.tags,captured_at:row.ts,meta:{source:'web'}});
    // A sealed lane binds every prior row to the fingerprint in prepare().
    // Advance only after the save-only receipt commits. A crash between the
    // two statements simply reuses that same idempotent receipt.
    db.exec('CREATE TABLE IF NOT EXISTS replay_prefix(owner TEXT PRIMARY KEY,n INTEGER NOT NULL)');
    const savedPrefix=db.prepare('SELECT n FROM replay_prefix WHERE owner=?').get(user)?.n??0;
    if(savedPrefix>seed)throw Error('Invalid replay prefix');
    const advance=db.prepare('INSERT OR REPLACE INTO replay_prefix VALUES(?,?)');
    for(let i=savedPrefix;i<seed;i++){
      if(stop())return;
      const row=rows[i];
      store.createRecord(user,input(row),'seed-'+digest(row.ref),{saveOnly:true});
      advance.run(user,i+1);
      // Other lanes may be waiting for a streamed response or a job lease.
      await yieldTurn();
    }
    if(prepareOnly||stop())return;
    // Let sibling lanes finish synchronous store initialization before
    // starting timed requests on this shared event loop.
    await yieldTurn();
    if(stop())return;
    runs.start();
    for(const [i,row] of rows.slice(seed).entries()){
      if(stop())return;
      const idx=offset+i;
      let saved=db.prepare('SELECT * FROM replay WHERE idx=?').get(idx);
      if(saved?.checked)continue;
      calls=0;
      const started=Date.now();
      // A crash between capture and run creation reuses the capture receipt.
      const {record}=library.capture(user,input(row),'case-'+digest(row.ref));
      if(!saved)saved=store.transaction(()=>{
        const run=runs.insert(user,{kind:'feedback',record_id:record.id,include_space:true,include_workspace:true,
          include_onboarding:true,space_sources_authorized:true});
        return db.prepare('INSERT INTO replay(idx,ref,record_id,run_id,started) VALUES(?,?,?,?,?) RETURNING *')
          .get(idx,row.ref,record.id,run.id,started);
      });
      if(record.id!==saved.record_id||store.getCurrentRecord(user,record.id).text!==row.body)throw Error('Original changed');
      const lib=()=>db.prepare('SELECT status FROM library_jobs WHERE record_id=?').get(record.id)?.status;
      const mem=()=>db.prepare('SELECT status FROM personal_jobs WHERE source_id=?').get(record.id)?.status;
      async function drain(read,process){
        while(['queued','processing'].includes(read())){
          if(stop())return;
          if(!await process())await wait(150);
        }
      }
      async function reply(){
        runs.wake();
        for(;;){
          if(stop())return null;
          const r=runs.get(user,saved.run_id);
          if(!['queued','pending','running'].includes(r.status))return r;
          await wait(100);
        }
      }
      const [r]=await Promise.all([reply(),drain(lib,()=>library.processNext()),drain(mem,()=>memory.processNext())]);
      if(!r||stop())return;
      const count=sql=>db.prepare('SELECT count(*) AS n FROM '+sql).get(record.id).n;
      const counts={events:count('collection_events WHERE record_id=?'),entries:count('library_entries WHERE record_id=?'),
        memories:count('personal_items i JOIN personal_jobs j ON i.job=j.id WHERE j.source_id=?')};
      const receipt={idx,elapsed:Date.now()-saved.started,feedback:r.status,library:lib()??null,memory:mem()??null,counts,calls};
      db.prepare('UPDATE replay SET elapsed=?,feedback=?,reply=?,library=?,memory=?,counts=?,calls=?,checked=1 WHERE idx=?')
        .run(receipt.elapsed,receipt.feedback,r.partial_text??'',receipt.library,receipt.memory,JSON.stringify(counts),calls,idx);
      await onReceipt(receipt);
    }
  }finally{
    try{await app?.close();}finally{running.delete(key);}
  }
}
