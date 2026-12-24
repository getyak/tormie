import {identityKey,workspaceIdentity} from './workspace-drafts.mjs';
import { activeTranslator } from './interface-language.mjs';
const say = (key, args) => activeTranslator()(key, args);

const key='capture-default-v1';
/** This account's default on this device; original/delivery drafts stay separate. */
export function createCapturePreferences({drafts,getIdentity,receivingRules=false,web=false}){
 const identity=workspaceIdentity(getIdentity()),owner=identityKey(identity),store=drafts.forIdentity?.(identity)||drafts;
 let recipient='',agents=[],disposed=false,writes=Promise.resolve();
 const listeners=new Set();
 const current=()=>!!owner&&!disposed&&owner===identityKey(workspaceIdentity(getIdentity()));
 const ensure=()=>{if(!current())throw Error(say('capturepref.accountChanged'));};
 const emit=()=>{if(current())for(const listener of listeners)listener(recipient);};
 const ready=(async()=>{
  const saved=await store.read(key);ensure();
  if(saved!=null&&(typeof saved.recipient!=='string'||saved.recipient.length>200))throw Error(say('capturepref.readFailed'));
  recipient=saved?.recipient||'';return recipient;
 })();
 void ready.catch(()=>{});
 function choices(){
  const counts=new Map();for(const agent of agents)counts.set(agent.name,(counts.get(agent.name)||0)+1);
  const options=[{value:'',label:say('prefs.saveOnly')},...(receivingRules?[{value:'rules',label:say('prefs.receivingRulesOnThisMac')}]:[]),...agents.map(agent=>({value:agent.id,disabled:agent.enabled===false,
   label:(web?say('capturepref.briefBy'):say('capturepref.briefFrom'))+' '+agent.name+(counts.get(agent.name)>1?agent.id==='tormie'?' '+say('capturepref.builtIn'):` (${agent.host_name||agent.created_at?.slice(0,10)||say('capturepref.accountAgent')} · ${agent.id.slice(-6)})`:'')}))];
  if(recipient&&!options.some(option=>option.value===recipient))options.push({value:recipient,label:say('prefs.selectedAgentUnavailable'),disabled:true});
  return options;
 }
 return {ready,read:()=>recipient,choices,setAgents(value){agents=value;},subscribe(listener){listeners.add(listener);return ()=>listeners.delete(listener);},
  save(value){
   const pending=writes.catch(()=>{}).then(async()=>{
    await ready;ensure();
    const option=choices().find(option=>option.value===value);
    if(!option||option.disabled)throw Error(say('capturepref.thatAgentUnavailable'));
    await store.save(key,{recipient:value});ensure();recipient=value;emit();return recipient;
   });writes=pending;return pending;
  },
  dispose(){disposed=true;listeners.clear();},
 };
}
