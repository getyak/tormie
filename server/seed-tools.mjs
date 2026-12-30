import {localized,replyLanguage} from './reply-language.mjs';

const prompts={
  en:{lookup:'Let me check.',work:'I’m on it.',review:'Please open the chat to review this.',pending:'Still working. Check the chat for the result.',failed:'I couldn’t confirm the result.',more:'There’s more in the chat.'},
  'zh-Hans':{lookup:'好，我来查一下。',work:'好，我来处理。',review:'需要你到聊天里确认一下。',pending:'还在处理，稍后可以在聊天里查看。',failed:'这次没能确认结果。',more:'详细内容在聊天里。'},
  'zh-Hant':{lookup:'好，我來查一下。',work:'好，我來處理。',review:'需要你到聊天裡確認一下。',pending:'還在處理，稍後可以在聊天裡查看。',failed:'這次沒能確認結果。',more:'詳細內容在聊天裡。'},
  ja:{lookup:'確認しますね。',work:'対応しますね。',review:'チャットでご確認ください。',pending:'処理中です。後でチャットをご確認ください。',failed:'結果を確認できませんでした。',more:'詳細はチャットにあります。'},
  ko:{lookup:'확인할게요.',work:'처리할게요.',review:'채팅에서 확인해 주세요.',pending:'처리 중입니다. 나중에 채팅을 확인해 주세요.',failed:'결과를 확인하지 못했습니다.',more:'자세한 내용은 채팅에 있습니다.'}
};

// Send only speakable text to synthesis, never tool arguments or raw evidence.
// Do not cut a sentence before a qualification or read a long URL aloud.
function spoken(result,copy) {
  if(result.status!=='complete')return copy[result.status]??copy.failed;
  const answer=result.answer.split('```')[0].replace(/!?\[([^\]\n]*)\]\([^\s)]*\)/gu,'$1')
    .replace(/(?:https?|tormie):\/\/\S+/giu,'').replace(/[*#`_]+/gu,'').replace(/\s+/gu,' ').trim();
  if(!answer)return copy.more;
  // A chat answer often repeats its lead in a paragraph with citations.
  // Keep the first self-contained sentence, not a second reading of the note.
  const cjk=/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Hangul}]/u.test(answer);
  const lead=answer.match(/^.{2,60}?[。！？]|^.{2,135}?[.!?](?=\s|$)/u)?.[0];
  const verbose=result.truncated || [...answer].length>(cjk?48:140);
  if(lead && lead!==answer && (verbose || /\n\s*\n|\]\(#/u.test(result.answer)))return lead+' '+copy.more;
  if(!verbose)return answer;
  return lead ? lead+' '+copy.more : copy.more;
}

// Function events have no ASR item ID on the current wire protocol. Require
// a quotation of the current final turn as well as a fresh capture epoch.
// Compare only. The quotation is never submitted to the chat agent.
function quotation(text) {
  return typeof text==='string' ? text.normalize('NFKC').trim().toLowerCase()
    .replace(/[。！？、!?\s]/gu,'')
    .replace(/(?<!\p{N})[,.]|[,.](?!\p{N})/gu,'')
    .replace(/^(?:请)?(?:使用|调用)工具/u,'') : '';
}

// A request to keep the result private suppresses speech, never the durable
// operation. Respect a change of mind even if it comes after a preamble.
function chatOnly(text,followUp=false) {
  if(followUp && /算了|取消|不用了|先停|停下|换一个|改成|\b(?:stop|cancel|never mind|nevermind)\b/iu.test(text))return true;
  return /(?:别|別|不用|不要|不必|不许|不能|先不|停止|禁止)(?:再|继续|帮我|大声|给我|往下|直接){0,3}(?:把.{0,20})?(?:说|說|查|搜|读|讀|念|播|讲|講|报|发声|出声)|(?:只|就)(?:放|发|留|写|显示|用)(?:到|在|给我)?(?:文字|文本|聊天)|旁边有人|読み上げない|読まないで|읽지 마/iu.test(text) ||
    /\b(?:keep (?:it|that) private|(?:chat|text) only|(?:do not|don['’]t|no need to|never)\s+(?:read|speak|say|announce|share|tell|play|repeat|search|look up))\b/iu.test(text);
}

// Only a new, completed recognition item in the current unmuted turn can
// authorize delegation. Provider text deltas and function arguments cannot.
export class SeedTools {
  #turn;
  #used=new Set();
  #seen=new Set();
  #fresh=false;
  #pending;
  #listening=false;
  #speaking=false;
  #quietAfter=0;
  #announcement;
  constructor({start,write,send,scope,zone}) {
    Object.assign(this,{start,write,send,scope,zone});
  }
  forwarded() { this.#fresh=true; }
  mute() {
    this.#fresh=false;
    this.#turn=undefined;
    this.#listening=false;
    if(this.#pending)this.#pending.silent=true;
  }
  // A speech commit releases the current function turn. A late tool reply
  // for that same call_id is ignored by Seeduplex, so synthesize the final
  // result independently once both sides of the conversation are quiet.
  #speak(text,now) {
    this.#announcement=text;
    this.#quietAfter=now+2500;
    this.write({type:'speech_text_buffer.commit',text});
  }
  #reply(id,result) {
    this.write({type:'conversation.item.create',items:[{role:'tool',call_id:id,
      content:[{type:'input_text',text:JSON.stringify(result)}]}]});
  }
  observe(event,now) {
    if(event.type==='conversation.item.input_audio_transcription.started'){
      if(typeof event.item_id!=='string'||!event.item_id || event.item_id.length>160 || this.#seen.has(event.item_id))return;
      // A privacy instruction may suppress playback even if this ASR
      // boundary has no fresh audio to authorize another operation.
      this.#turn={id:event.item_id,authorized:this.#fresh};
      this.#listening=true;
      this.#speaking=false;
      this.#announcement=undefined;
      this.#seen.add(event.item_id);
      this.#fresh=false;
    }
    if(event.type==='response.output_audio.started'){
      if(event.tts_type==='chat_tts_text' && !this.#announcement)return;
      this.#speaking=true;
      if(event.tts_type==='chat_tts_text'){
        const text=this.#announcement;
        this.#announcement=undefined;
        return text;
      }
    }
    if(event.type==='response.output_audio.done' && this.#speaking){
      this.#speaking=false;
      if(!this.#listening)this.#quietAfter=now+240;
    }
    if(event.type==='conversation.item.input_audio_transcription.failed'){
      if(event.item_id && event.item_id!==this.#turn?.id)return;
      if(this.#pending)this.#pending.silent=true;
      this.#turn=undefined;
      this.#listening=false;
      this.#quietAfter=now+1200;
    }
    if(event.type==='conversation.item.input_audio_transcription.completed'){
      if(!this.#turn || this.#turn.id!==event.item_id || this.#turn.text)return;
      this.#listening=false;
      this.#quietAfter=now+1600;
      const text=event.text?.trim();
      if(!text || Buffer.byteLength(text)>8000){
        if(this.#pending)this.#pending.silent=true;
        this.#turn=undefined;
        return;
      }
      if(this.#pending && chatOnly(text,true)){
        this.#pending.silent=true;
        // A playback instruction is not a second delegated chat request.
        // This still applies if the worker finishes before the function event.
        this.#turn.quiet=chatOnly(text);
      }
      Object.assign(this.#turn,{text,at:now});
    }
    if(event.type!=='response.function_call_arguments.done')return;
    if(!Array.isArray(event.items)||event.items.length!==1)throw new Error('Unexpected function count');
    const item=event.items[0];
    if(typeof item?.call_id!=='string'||!/^[a-zA-Z0-9_-]{1,128}$/.test(item.call_id))throw new Error('Invalid function call');
    if(this.#used.has(item.call_id))return;
    this.#used.add(item.call_id);
    const turn=this.#turn;
    if(turn?.quiet){
      this.#reply(item.call_id,{status:'quiet'});
      return;
    }
    let args;
    try { args=JSON.parse(item.arguments); } catch { /* reject below */ }
    if(item.name!=='tormie_chat' || !args || typeof args!=='object' ||
      Array.isArray(args) || Object.keys(args).length!==1 || !turn?.authorized || !turn.text || now-turn.at>8000 ||
      event.response_id || item.response_id || (event.item_id && event.item_id!==turn.id) ||
      !quotation(args.utterance) || quotation(args.utterance)!==quotation(turn.text)) {
      this.#reply(item.call_id,{status:'failed'});
      if(!this.#pending)this.send({type:'tool',status:'failed'});
      return;
    }
    // A valid request consumes this utterance even when the slot is busy.
    // A fresh provider call ID must not turn a rejection into a later write.
    this.#turn=undefined;
    if(this.#pending){
      this.#reply(item.call_id,{status:'busy'});
      return;
    }
    let poll;
    try { poll=this.start(this.scope,turn.text,this.zone); }
    catch {
      this.#reply(item.call_id,{status:'failed'});
      return this.send({type:'tool',status:'failed'});
    }
    const copy=localized(replyLanguage(turn.text),prompts);
    this.#pending={poll,at:now,copy,silent:chatOnly(turn.text)};
    this.send({type:'tool',status:'running'});
    const lookup=/查|搜索|找|几点|幾點|\b(?:find|look up|check|search)\b/iu.test(turn.text);
    this.#speak(lookup?copy.lookup:copy.work,now);
  }
  tick(now,playing=false) {
    const pending=this.#pending;
    if(!pending)return;
    // Re-check the run and all evidence at the moment of disclosure. Never
    // cache private text during another turn or replay an interrupted answer.
    const busy=playing || this.#listening || this.#speaking || now<this.#quietAfter;
    const expired=now-pending.at>=45000;
    if(!pending.silent && busy && !expired)return;
    let result;
    try { result=pending.poll(); } catch { result={status:'failed'}; }
    if(!result && !expired)return;
    result??={status:'pending'};
    this.#pending=undefined;
    this.send({type:'tool',status:result.status});
    if(!pending.silent && !busy)this.#speak(spoken(result,pending.copy),now);
  }
}
