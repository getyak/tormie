import {readPreferences,replyLanguages,validateReplyLanguage} from './preferences.mjs';
import {syncLabel} from './account-ui.mjs';
const key=value=>value?JSON.stringify([value.origin,value.userId?.toLowerCase(),value.generation,value.workspaceKey]):'';
export function createMacDeviceSettings({getState,getIdentity,request,onState=()=>{},onReview=()=>{}}){
 const current=context=>context?.isCurrent?.()!==false&&key(context?.identity)===key(getIdentity());
 const ensure=context=>{if(!current(context))throw new Error('The account changed. Reopen Settings.');};
 async function stateAction(path,body,method,context){ensure(context);const result=await request(path,{method,body,identity:context.identity});ensure(context);if(result.workspaceKey!==context.identity.workspaceKey||result.account?.generation!==context.identity.generation||result.account?.userId?.toLowerCase()!==context.identity.userId?.toLowerCase())throw new Error('The settings response belongs to another workspace.');onState(result);return result;}
 return {
  read(){const state=getState(),account=state?.account;return {replyLanguage:readPreferences(state?.preferences).replyLanguage,languages:replyLanguages,syncLabel:account?.syncStatus?syncLabel(account):'Status unavailable',total:Number(account?.total??state?.recordsTotal??0),lastSyncedAt:account?.lastSyncedAt,error:account?.error,needsReview:Number(account?.needsReview||0)};},
  saveReplyLanguage(code,context){validateReplyLanguage(code);return stateAction('preferences',{replyLanguage:code},'PATCH',context);},
  synchronize(context){return stateAction('account/sync',{},'POST',context);},
  async review(context){ensure(context);const result=await request('records/review',{identity:context.identity});ensure(context);if(!Array.isArray(result.records))throw new Error('The review list could not be opened.');return onReview(result,structuredClone(context.identity));}
 };
}
