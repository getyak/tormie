import {createServer} from 'node:http';
import {writeFileSync,mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createApplication} from '../../../server/http.mjs';
import {configuration} from '../../../server/config.mjs';
import {sha} from '../../../server/store.mjs';

// Synthetic records and sessions in an isolated temporary database. No providers.
const directory=mkdtempSync(join(tmpdir(),'tormie-record-tags-'));
const app=createApplication({config:configuration({TORMIE_DATA_DIR:directory})});
const users=['owner','peer'].map(name=>app.store.createUser(`${name}@synthetic.invalid`,'synthetic-password'));
for(const [index,user] of users.entries()){
 const token=index===0?'tms_synthetic-tags-owner':'tms_synthetic-tags-peer';
 app.store.db.prepare('INSERT INTO sessions VALUES(?,?,?,?,?,?,?)').run(sha(token),user.id,'session','["*"]',new Date(Date.now()+3600000).toISOString(),'Synthetic tag fixture',new Date().toISOString());
}
for(let i=0;i<65;i++)app.store.createRecord(users[0].id,{text:`Synthetic ${i<61?'needle':'other'} ${i} #Work/Project${i===64?' #C++ #阅读/📚 #100% #under_score\n'+Array(8).fill('A synthetic long original for checking tag taps and card expansion.').join('\n'):''}`,captured_at:new Date(Date.UTC(2026,9,30,0,i)).toISOString()},`work-${i}`);
app.store.createRecord(users[0].id,{text:'Synthetic sibling #Workbook',captured_at:'2026-11-01T00:00:00Z'},'sibling');
app.store.createRecord(users[0].id,{text:'Synthetic delayed scope #Slow',captured_at:'2026-11-01T00:00:00Z'},'slow');
app.store.createRecord(users[1].id,{text:'Synthetic peer #Work/Private'},'peer');
const server=createServer((req,res)=>{
 const url=new URL(req.url,'http://localhost');
 if(url.searchParams.get('tag')==='#Sparse'){
  const index=Number(url.searchParams.get('cursor')||0);
  const row={id:'sparse-'+index,text:'Synthetic #Sparse',kind:index===3?'audio':'text',captured_at:'2026-11-01T00:00:00Z',version:1,tags:['#Sparse']};
  res.setHeader('Content-Type','application/json');
  res.end(JSON.stringify({records:[row],tag_scope:'#Sparse',sort_scope:'newest',next_cursor:index<3?String(index+1):null,total:4}));return;
 }
 if(url.searchParams.get('tag')==='#Legacy'){
  res.setHeader('Content-Type','application/json');
  res.end(JSON.stringify({records:[{id:'legacy-unfiltered',text:'Synthetic unfiltered legacy #Workbook',kind:'text',captured_at:'2026-10-30T01:00:00Z',version:1,tags:['#Workbook']}],next_cursor:null,total:999}));return;
 }
 if(url.searchParams.get('tag')==='#Slow' || (url.searchParams.get('tag')==='#Work' && (url.searchParams.has('cursor') || url.searchParams.get('q')==='needle')))setTimeout(()=>void app.handle(req,res),350);
 else void app.handle(req,res);
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
writeFileSync(process.argv[2],JSON.stringify({port:server.address().port,owner:users[0].id,peer:users[1].id}));
async function close(){server.close();await app.close();rmSync(directory,{recursive:true,force:true});process.exit(0);}
process.on('SIGTERM',close);process.on('SIGINT',close);
