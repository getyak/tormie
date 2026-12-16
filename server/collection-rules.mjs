// Match only the saved text and attached media. Never call a provider on save.
const text=(key,label)=>({key,label,type:'text'});
export const defaults=[
  {id:'person',name:'People',layout:'timeline',fields:[text('observation','Observation'),text('event','Together')]},
  {id:'film',name:'Films',layout:'gallery',fields:[text('status','Status'),text('impression','Impression')]},
  {id:'book',name:'Books',layout:'gallery',fields:[text('status','Status'),text('impression','Impression')]}
].map(item=>({...item,revision:1,template:'',rule:{enabled:true,keywords:[],image:false},builtin:true}));
export const normalize=value=>value.normalize('NFKC').trim().replace(/\s+/gu,' ').toLowerCase();
const relatives=/爸爸|妈妈|爷爷|奶奶|外公|外婆|父亲|母亲|哥哥|姐姐|弟弟|妹妹|\b(?:Dad|Mom|Mum|Father|Mother)\b/giu;
const uncertain=/(?:如果|是不是|假如|也许|听说|不确定|没打算|不想|不准备|没看|还没|没读|并非|[?？]|\b(?:if|maybe|might|never|not|didn't|hasn't|don't)\b)/iu;
const preference=/(?:很|最|特别|非常|一直|也|比较|真的|不|超级|挺)*(?:喜欢|爱好|爱吃|爱看|讨厌|偏爱|擅长|钟爱|害怕|热爱)|^\s*(?:really\s+)?(?:loves?|likes?|enjoys?|prefers?|hates?)\b/iu;
function media(before){
  const book=/(?:读|阅读|翻阅|读完|读了|读过|看书|书籍|这本书|本书|\bread(?:ing)?\b)[^《》]{0,12}$/iu.test(before);
  const plan=/(?:准备|计划|想|打算|要|希望|决定|安排|下次|明天|将|want to|planning to|plan to|going to|will)[^《》]{0,15}$/iu.test(before);
  const done=/(?:看完|看过|看了|读了|读完|读过|刚看|刚读|重温|正在看|正在读|watched|finished|saw|reading|read)\s*(?:了|电影|书|the film|the book)?\s*$/iu.test(before);
  if(!(book||/(?:看|电影|观影|watch|watched|saw|film|movie)[^《》]{0,10}$/iu.test(before))||(!plan&&!done))return;
  if(/(?:他|她|朋友|有人|爸爸|妈妈)(?:说|想|准备|看|刚|打算|读)/u.test(before))return;
  const status=plan?(book?'Want to read':'Want to watch'):book?(/正在读|reading/iu.test(before)?'Reading':'Read'):/正在看/u.test(before)?'Watching':'Watched';
  return [book?'book':'film',status];
}
export function matchCollections(record,types){
  const text=record.text||'',events=new Map(),input=normalize(text);
  const image=record.kind==='image'||record.assets?.some(asset=>String(asset.mime_type||asset.mime||asset.type).startsWith('image/'));
  const eligible=types.filter(type=>type.rule.enabled!==false);
  const put=(category,title,summary,fields={})=>{
    if(!title||title.length>160||!summary)return;
    const key=category+'\n'+normalize(title);
    const old=events.get(key);
    events.set(key,{category,title,summary:summary.slice(0,1000),fields:{...old?.fields,...fields}});
  };
  const people=eligible.find(t=>t.id==='person');
  const names=new Set(text.match(relatives));
  for(const alias of people?.rule.keywords||[])if(text.includes(alias))names.add(alias);
  for(const sentence of text.split(/(?<=[。！？!?\n])|(?<=\.)\s+/u)){
    if(!sentence.trim()||uncertain.test(sentence))continue;
    if(people)for(const name of names){
      const idx=sentence.indexOf(name);
      if(idx<0||/(?:他的|她的|朋友的|同事的|别人的|[他她]的?)$/u.test(sentence.slice(0,idx)))continue;
      const after=sentence.slice(idx+name.length).split(/[，,。；;！!]/u)[0];
      const match=preference.exec(after);
      if(match&&match.index<=3&&/^[\s也很最特别非常一直比较真的不超级挺]*$/u.test(after.slice(0,match.index))){
        put('person',name,sentence.trim(),{observation:(name+after).slice(0,800)});
      }
      if(/(?:一起|和我|跟我|我和|我跟|with |together|went |visited )/iu.test(sentence))
        put('person',name,sentence.trim(),{event:sentence.trim().slice(0,800)});
    }
    let prior;
    for(const m of sentence.matchAll(/《([^《》\n]{1,160})》|“([^”\n]{1,160})”|"([^"\n]{1,160})"/gu)){
      const prefix=sentence.slice(0,m.index).split(/[，,；;]/u).at(-1);
      const context=media(prefix)||(/(?:》|”|")\s*(?:和|、|及|and)\s*$/iu.test(prefix)?prior:null);
      if(!context)continue;
      prior=context;
      const [category,status]=context;
      if(eligible.some(type=>type.id===category))put(category,(m[1]||m[2]||m[3]).trim(),sentence.trim(),{status});
    }
  }
  for(const type of eligible){
    const {image:needsImage,keywords}=type.rule;
    if(type.builtin||(!needsImage&&!keywords.length)||(needsImage&&!image))continue;
    if(keywords.length&&!keywords.some(value=>input.includes(normalize(value))))continue;
    const lines=text.split(/\r?\n/u).map(s=>s.trim()).filter(Boolean);
    const title=lines[0]?.slice(0,160)||'Image · '+record.captured_at.slice(0,10);
    const fields=Object.create(null);
    for(const line of lines){
      const pair=line.match(/^([^:：]+)[:：]\s*(.+)$/u);
      if(!pair)continue;
      const field=type.fields.find(f=>normalize(f.key)===normalize(pair[1])||normalize(f.label)===normalize(pair[1]));
      if(!field)continue;
      try{fields[field.key]=['text','date'].includes(field.type)?pair[2]:JSON.parse(pair[2]);}catch{}
    }
    put(type.id,title,text.trim()||'Image',fields);
  }
  return [...events.values()];
}
