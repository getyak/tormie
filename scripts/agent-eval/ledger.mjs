// All monetary values are integer tenths of a microdollar. One ledger per
// campaign, shared by workers and phases. Never persist raw prompts here.
import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';

export const units = 10_000_000;
// Multipliers in thousandths of a microdollar. Round once per request,
// upwards to a ledger unit, including when the request is only reserved.
const rates = new Map([
  ['gpt-6.2-sol', [2000,100,2500,10000]],
  ['gpt-6.1-terra', [1000,50,1250,5000]],
  ['gpt-6-luna', [100,10,125,500]]
]);
export const solCost=usage=>textCost('gpt-6.2-sol',usage);
export function textCost(model,usage) {
  if(!rates.has(model))throw Error('Unpriced model');
  const {input_tokens:i,output_tokens:o,input_tokens_details:details}=usage;
  const read=details?.cached_tokens??0,write=details?.cache_write_tokens??0;
  const lifetime=details?.cache_write_tokens_details;
  if(lifetime&&(lifetime.ttl_12h_tokens!==0||lifetime.ttl_30m_tokens!==write))
    throw Error('Unpriced cache lifetime');
  if(![i,o,read,write].every(n=>Number.isSafeInteger(n)&&n>=0)||read+write>i)
    throw Error('Incomplete provider usage');
  const [input,cached,written,output]=rates.get(model);
  const subtotal=((i-read-write)*input+read*cached+write*written)*(i>272000?2:1)
    +o*output*(i>272000?1.5:1);
  if(!Number.isSafeInteger(subtotal))throw Error('Invalid provider usage');
  const cost=Math.ceil(subtotal/100);
  if(!Number.isSafeInteger(cost))throw Error('Invalid provider usage');
  return cost;
}

export class Budget {
  constructor(path,dollars) {
    const amount=Math.floor(dollars*units);
    if(!Number.isSafeInteger(amount)||amount<1)throw Error('Invalid budget');
    this.db=new DatabaseSync(path);
    this.db.exec(`PRAGMA busy_timeout=15000;
      CREATE TABLE IF NOT EXISTS budget(id INTEGER PRIMARY KEY CHECK(id=1),amount INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS spend(id TEXT PRIMARY KEY,stage TEXT,started INTEGER,elapsed INTEGER,
        status TEXT,reserved INTEGER,cost INTEGER,in_tokens INTEGER,out_tokens INTEGER,hit INTEGER,written INTEGER,model TEXT);`);
    // Existing receipts predate the write counter. Preserve their original
    // prices and keep the missing counter NULL.
    this.db.exec('BEGIN IMMEDIATE');
    try{
      if(!this.db.prepare('PRAGMA table_info(spend)').all().some(row=>row.name==='written'))
        this.db.exec('ALTER TABLE spend ADD COLUMN written INTEGER');
      if(!this.db.prepare('PRAGMA table_info(spend)').all().some(row=>row.name==='model'))
        this.db.exec("ALTER TABLE spend ADD COLUMN model TEXT DEFAULT 'gpt-6.2-sol'");
      this.db.exec('COMMIT');
    }catch(error){this.db.exec('ROLLBACK');this.close();throw error;}
    this.db.prepare('INSERT OR IGNORE INTO budget VALUES(1,?)').run(amount);
    if(this.db.prepare('SELECT amount FROM budget').get().amount!==amount){
      this.close();
      throw Error('Campaign budget changed');
    }
  }
  balance() {
    return this.db.prepare(`SELECT amount - (SELECT coalesce(sum(coalesce(cost,reserved)),0) FROM spend) AS available
      FROM budget`).get().available;
  }
  reserve(stage,body) {
    if(!/^[a-z][a-z0-9_.-]*$/i.test(stage)||!rates.has(body.model)||body.store!==false||!Number.isSafeInteger(body.max_output_tokens)
      ||body.max_output_tokens<1||body.previous_response_id||body.conversation||body.background||
      body.prompt||body.input_audio||body.modalities?.some(m=>m!=='text')||
      !Array.isArray(body.input)||body.input.some(item=>
        !['message','function_call','function_call_output',undefined].includes(item.type)||
        item.type==='function_call_output'&&typeof item.output!=='string'||
        item.content!=null && typeof item.content!=='string'&&
          (!Array.isArray(item.content)||item.content.some(block=>
            !['input_text','output_text'].includes(block.type)||typeof block.text!=='string'||
            block.prompt_cache_breakpoint!==undefined&&
              (block.type!=='input_text'||block.prompt_cache_breakpoint?.mode!=='explicit'||
               Object.keys(block.prompt_cache_breakpoint).length!==1))))||
      body.service_tier&&!['default','auto'].includes(body.service_tier)||
      body.tools?.some(t=>t.type!=='function')||body.prompt_cache_retention||
      body.prompt_cache_options&&(body.prompt_cache_options.mode!=='implicit'||Object.keys(body.prompt_cache_options).length!==1))
      throw Error('Unpriced request');
    const bytes=Buffer.byteLength(JSON.stringify(body));
    // Text only. Reserve for uncached UTF-8 bytes and message/schema framing.
    const upper=bytes+2048+128*((body.input?.length&&Array.isArray(body.input)?body.input.length:1)+(body.tools?.length||0));
    const max=textCost(body.model,{input_tokens:upper,output_tokens:body.max_output_tokens,
      input_tokens_details:{cache_write_tokens:upper}});
    if(!Number.isSafeInteger(max))throw Error('Invalid cost estimate');
    const id=randomUUID();
    this.db.exec('BEGIN IMMEDIATE');
    try{
      if(this.balance()<max)throw Error('budget_reservation');
      this.db.prepare("INSERT INTO spend(id,stage,started,status,reserved,model) VALUES(?,?,?,'pending',?,?)").run(id,stage,Date.now(),max,body.model);
      this.db.exec('COMMIT');
    }catch(err){this.db.exec('ROLLBACK');throw err;}
    return id;
  }
  finish(id,usage,status='settled') {
    if(!['settled','rejected','unknown'].includes(status)||!usage&&status==='settled')throw Error('Invalid settlement');
    const pending=this.db.prepare("SELECT model FROM spend WHERE id=? AND status='pending'").get(id);
    if(!pending)throw Error('Reservation already closed');
    const charge=usage?textCost(pending.model,usage):status==='rejected'?0:null;
    const result=this.db.prepare(`UPDATE spend SET elapsed=?-started,status=?,cost=?,in_tokens=?,out_tokens=?,hit=?,written=?
      WHERE id=? AND status='pending' RETURNING reserved`).get(Date.now(),status,charge,usage?.input_tokens??null,
        usage?.output_tokens??null,usage?.input_tokens_details?.cached_tokens??null,usage?.input_tokens_details?.cache_write_tokens??null,id);
    if(!result)throw Error('Reservation already closed');
    if(charge>result.reserved)throw Error('Reservation underestimated');
  }
  close(){this.db.close();}
}
