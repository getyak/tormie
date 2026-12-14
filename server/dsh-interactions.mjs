import {record,transition} from './dsh-goals.mjs';
import {randomUUID} from 'node:crypto';
import {fail} from './store.mjs';

const valid=(value,limit)=>typeof value==='string' && value.trim().length>0 && value.length<=limit;

export function normalize(questions){
  if(!Array.isArray(questions)||!questions.length||questions.length>4 ||
    new Set(questions.map(item=>item?.id)).size!==questions.length)return null;
  const result=[];
  for(const item of questions){
    if(!valid(item?.id,80)||!valid(item.question,600))return null;
    const options=item.options??[];
    if(!Array.isArray(options)||options.length>8||options.some(option=>!valid(option?.label,160)))return null;
    result.push({id:item.id,question:item.question,multiple:item.multiSelect===true,options:options.map(option=>option.label)});
  }
  return result;
}

export class DshInteractions {
  waiting=new Map();
  plans=new Map();

  view(row,session){
    if(row.status!=='running')return {};
    const input=row.input&&JSON.parse(row.input);
    if(input?.activity?.question)return input.tool_session_hash===session?{todos:input.activity.todos,question:input.activity.question}:{};
    if(input?.goal)return input.tool_session_hash===session?{todos:input.goal.todos,question:input.goal.question}:{};
    const entry=this.waiting.get(row.id);
    return {todos:this.plans.get(row.id),question:entry?.session===session?entry?.batch:undefined};
  }

  plan(row,todos){
    if(Array.isArray(todos) && todos.length<=32 && todos.every(todo=>valid(todo?.content,512)))
      this.plans.set(row.id,todos.map(({content,status})=>({content,status})));
  }

  ask(row,session,items,signal){
    signal.throwIfAborted();
    const questions=normalize(items);
    if(!questions || this.waiting.has(row.id))return {answers:[]};
    return new Promise(resolve=>{
      const finish=answers=>{
        signal.removeEventListener('abort',skip);
        this.waiting.delete(row.id);
        resolve({answers});
      };
      const skip=()=>finish(questions.map(({id})=>({id,selected:[]})));
      signal.addEventListener('abort',skip,{once:true});
      this.waiting.set(row.id,{session,batch:{id:randomUUID(),questions},finish,skip});
    });
  }

  answer(row,session,body,service){
    const input=row.input&&JSON.parse(row.input);
    const activity=input?.goal??input?.activity;
    if(activity?.question && service && !row.lease){
      const batch=activity.question;
      const finish=answers=>{
        activity.answers.push({questions:batch.questions,answers});
        delete activity.question;
        record(activity,answers.length?'answered':'skipped');
        transition(service,row,input,false);
      };
      return this.resolve(row,session,body,{batch,session:input.tool_session_hash,finish,skip:()=>finish([])});
    }
    return this.resolve(row,session,body,this.waiting.get(row.id));
  }

  resolve(row,session,body,entry){
    if(row.status!=='running'||!entry||session!==entry.session||entry.batch.id!==body?.id)
      fail(409,'question_closed','This question is no longer waiting for an answer.');
    if(body.skip===true)return entry.skip();
    const invalid=()=>fail(400,'invalid_answer','Choose a listed option or enter a reply.');
    if(!Array.isArray(body.answers)||body.answers.length!==entry.batch.questions.length)invalid();
    const answers=entry.batch.questions.map(({id,options,multiple},index)=>{
      const answer=body.answers[index];
      const selected=answer?.selected;
      const custom=answer?.custom;
      if(answer?.id!==id||!Array.isArray(selected)||selected.length>options.length||
        new Set(selected).size!==selected.length||selected.some(value=>!options.includes(value))||
        (!multiple&&selected.length+(custom?1:0)>1)||(!selected.length&&!custom)||
        (custom!==undefined&&!valid(custom,2000)))invalid();
      return {id,selected,...(custom?{custom}:{})};
    });
    entry.finish(answers);
  }

  close(row){
    this.waiting.get(row.id)?.skip();
    this.plans.delete(row.id);
  }
}
