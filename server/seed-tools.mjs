// Function events have no ASR item ID on the current wire protocol. Require
// a quotation of the current final turn as well as a fresh capture epoch.
// Compare only. The quotation is never submitted to the chat agent.
function quotation(text) {
  return typeof text==='string' ? text.normalize('NFKC').trim().toLowerCase()
    .replace(/[。！？、!?\s]/gu,'')
    .replace(/(?<!\p{N})[,.]|[,.](?!\p{N})/gu,'')
    .replace(/^(?:请)?(?:使用|调用)工具/u,'') : '';
}

// Only a new, completed recognition item in the current unmuted turn can
// authorize delegation. Provider text deltas and function arguments cannot.
export class SeedTools {
  #turn;
  #used=new Set();
  #seen=new Set();
  #fresh=false;
  #pending;
  constructor({start,write,send,scope,zone}) {
    Object.assign(this,{start,write,send,scope,zone});
  }
  forwarded() { this.#fresh=true; }
  mute() {
    this.#fresh=false;
    this.interrupt();
  }
  interrupt() {
    this.#turn=undefined;
    if(this.#pending)this.#pending.interrupted=true;
  }
  #reply(id,result) {
    this.write({type:'conversation.item.create',items:[{role:'tool',call_id:id,
      content:[{type:'input_text',text:JSON.stringify(result)}]}]});
  }
  observe(event,now) {
    if(event.type==='conversation.item.input_audio_transcription.started'){
      this.interrupt();
      if(typeof event.item_id!=='string'||!event.item_id || event.item_id.length>160 || this.#seen.has(event.item_id))return;
      this.#seen.add(event.item_id);
      if(this.#fresh)this.#turn={id:event.item_id};
      this.#fresh=false;
    }
    if(event.type==='conversation.item.input_audio_transcription.failed')this.interrupt();
    if(event.type==='conversation.item.input_audio_transcription.completed'){
      if(!this.#turn || this.#turn.id!==event.item_id || this.#turn.text)return;
      const text=event.text?.trim();
      if(!text || Buffer.byteLength(text)>8000)return this.interrupt();
      Object.assign(this.#turn,{text,at:now});
    }
    if(event.type!=='response.function_call_arguments.done')return;
    if(!Array.isArray(event.items)||event.items.length!==1)throw new Error('Unexpected function count');
    const item=event.items[0];
    if(typeof item?.call_id!=='string'||!/^[a-zA-Z0-9_-]{1,128}$/.test(item.call_id))throw new Error('Invalid function call');
    if(this.#used.has(item.call_id))return;
    this.#used.add(item.call_id);
    const turn=this.#turn;
    let args;
    try { args=JSON.parse(item.arguments); } catch { /* reject below */ }
    if(this.#pending || item.name!=='tormie_chat' || !args || typeof args!=='object' ||
      Array.isArray(args) || Object.keys(args).length!==1 || !turn?.text || now-turn.at>8000 ||
      event.response_id || item.response_id || (event.item_id && event.item_id!==turn.id) ||
      !quotation(args.utterance) || quotation(args.utterance)!==quotation(turn.text)) {
      this.#reply(item.call_id,{status:'failed'});
      if(!this.#pending)this.send({type:'tool',status:'failed'});
      return;
    }
    this.#turn=undefined;
    let poll;
    try { poll=this.start(this.scope,turn.text,this.zone); }
    catch {
      this.#reply(item.call_id,{status:'failed'});
      return this.send({type:'tool',status:'failed'});
    }
    this.#pending={id:item.call_id,poll,at:now};
    this.send({type:'tool',status:'running'});
  }
  tick(now) {
    const pending=this.#pending;
    if(!pending)return;
    let result;
    try { result=pending.poll(); } catch { result={status:'failed'}; }
    // A note lookup can require several tools. Keep the full duplex call
    // responsive while chat works, including during a longer search.
    if(!result && now-pending.at<45000)return;
    result??={status:'pending'};
    this.#pending=undefined;
    this.send({type:'tool',status:result.status});
    // The user moved on. Do not speak an older result over the next turn.
    if(!pending.interrupted)this.#reply(pending.id,result);
  }
}
