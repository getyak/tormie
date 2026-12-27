// Mac presentation preferences are separate from preserved originals and revisions.
import { localDraftOwner } from './local-workspace.mjs';
import { recordTags } from './path-guard.mjs';

const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const active = new Set(['pending', 'queued', 'starting', 'running', 'cancel_requested', 'awaiting_approval']);
export function cardState(store) { return store.data.cardState ||= { pins: {}, deleted: {}, deleteReceipts: {} }; }
export function recordVisible(store, id) { return !store.data.cardState?.deleted?.[id]; }
export function pendingDeletion(store,id) {
  const entry=Object.entries(store.data.cardState?.deleteIntents || {}).find(([,intent])=>intent.id===id);
  return entry ? {receipt:entry[0],expectedVersion:entry[1].version,...(entry[1].expectedUpdatedAt?{expectedUpdatedAt:entry[1].expectedUpdatedAt}:{})} : null;
}
export function orderedRecords(store) {
  const pins = store.data.cardState?.pins || {};
  // Stable partition preserves the account's chronological order within each group.
  return store.data.records.filter(record => recordVisible(store, record.id)).map(record => ({ ...record, pinned: pins[record.id] === true, pendingDeletion:pendingDeletion(store,record.id) })).sort((a,b) => Number(b.pinned)-Number(a.pinned));
}
export function savedVersion(value) {
  const version = typeof value === 'string' && /^[1-9]\d*$/.test(value) ? Number(value) : value;
  if (!Number.isSafeInteger(version) || version < 1) throw fail('Choose a saved record version.');
  return version;
}
function originalProjection(record, id) {
  const result = structuredClone(record);
  for (const key of ['versions', 'pendingEdit', 'pendingOriginal', 'captureRequestHash', 'pinned', 'pendingDeletion']) delete result[key];
  return { ...result, id };
}
export function readCard(store, id, version) {
  version = savedVersion(version);
  const current = store.data.records.find(record => record.id === id && recordVisible(store,id));
  if (!current) throw fail('This saved record version is unavailable.',404);
  const original = current.version === version ? current : current.versions?.find(item => item.version === version);
  if (!original || typeof original.text !== 'string') throw fail('This saved record version is unavailable.',404);
  const pinned = store.data.cardState?.pins?.[id] === true;
  const pending=pendingDeletion(store,id);
  return {record:{...originalProjection(original,id),pinned,pendingDeletion:pending},latestVersion:current.version,pinned,pendingDeletion:pending};
}
export function setPinned(store, id, input) {
  const record = store.require('records',id);
  if (!recordVisible(store,id)) throw fail('This record was not found.',404);
  if (typeof input.pinned !== 'boolean') throw fail('Choose whether to pin this record.');
  if (savedVersion(input.expectedVersion) !== record.version) throw fail('This record changed. Reopen its current version.',409);
  assertNotDeleting(store,id);
  const state = cardState(store); state.pins ||= {};
  if (input.pinned) state.pins[id] = true; else delete state.pins[id];
  return input.pinned;
}
const words = text => new Set((String(text).slice(0,40000).toLocaleLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || []).slice(0,2000));
const tags = record => new Set([...recordTags(record.text),...(record.tags || []).map(tag=>String(tag).toLocaleLowerCase().replace(/^#/,''))]);
export function relatedRecords(store, source) {
  const sourceTags=tags(source), sourceWords=words(source.text);
  const scored=orderedRecords(store).slice(0,5000).filter(record=>record.id!==source.id).map((record,index)=>{
    const tagScore=[...tags(record)].filter(tag=>sourceTags.has(tag)).length;
    const wordScore=[...words(record.text)].filter(word=>sourceWords.has(word)).length;
    return {record,index,score:tagScore*20+Math.min(wordScore,15)};
  }).filter(item=>item.score>0).sort((a,b)=>b.score-a.score||a.index-b.index);
  return {records:scored.slice(0,12).map(item=>item.record),method:'tags-and-words',cached:true};
}
export function assertNotDeleting(store,id) {
  if (store.cardDeleting?.has(id) || Object.values(store.data.cardState?.deleteIntents || {}).some(intent=>intent.id===id) || !recordVisible(store,id)) throw fail('This record is being removed. Reopen the workspace before continuing.',409);
}
export function validateDeleteInput(input) {
  savedVersion(input.expectedVersion);
  if (input.expectedUpdatedAt !== undefined && (typeof input.expectedUpdatedAt !== 'string' ||
      input.expectedUpdatedAt.length > 64 || !Number.isFinite(Date.parse(input.expectedUpdatedAt)))) throw fail('Choose a saved record timestamp.');
  if (typeof input.receipt !== 'string' || !/^[\x21-\x7e]{1,150}$/.test(input.receipt)) throw fail('Use a stable deletion identity.');
}
export function commonEditDraftRecordID(store,key,workspaceKey) {
  const owner=store.data.owner ?? (workspaceKey==='demo' ? localDraftOwner : null);
  if (!owner?.origin || !owner?.id || !workspaceKey) return null;
  let parts;try { parts=JSON.parse(key); } catch { return null; }
  if (!Array.isArray(parts) || parts.length!==5 || parts[0]!=='tormie-workspace-draft-v1' || parts[1]!==owner.origin || parts[2]!==owner.id.toLowerCase() || parts[4]!==workspaceKey || typeof parts[3]!=='string') return null;
  const match=parts[3].match(/^account-record-edit:([a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12})(?::media)?$/i);
  return match?.[1] || null;
}
export function assertDeletable(store,id,input,workspaceKey) {
  validateDeleteInput(input);
  const record=store.require('records',id);
  if (record.version !== input.expectedVersion) throw fail('This record changed. Review its current version before deleting.',409);
  if (record.pendingEdit || record.pendingOriginal !== undefined || ['pending','conflict','local-only'].includes(record.syncState) || (store.data.outbox || []).some(item=>item.recordId===id)) throw fail('Finish syncing or recovering this original before deleting it.',409);
  for (const [key,draft] of Object.entries(store.data.clientDrafts || {})) {
    const occupied = Array.isArray(draft?.value?.attachments) ? draft.value.attachments.length > 0 : draft?.value != null;
    if (occupied && commonEditDraftRecordID(store,key,workspaceKey)===id) throw fail('Save or discard this record’s edit draft before deleting the original.',409);
  }
  if ((store.data.runs || []).some(run=>(run.recordId===id || (run.sources || []).some(source=>source.record_id===id)) && active.has(run.status))) throw fail('Finish the active work on this record before deleting it.',409);
  return record;
}
export function deletionReceipt(store,id,input,now=Date.now()) {
  validateDeleteInput(input);
  const previous=store.data.cardState?.deleteReceipts?.[input.receipt];
  if (previous && (previous.id!==id || previous.version!==input.expectedVersion)) throw fail('This deletion identity belongs to another request.',409);
  if (previous?.deleted_at && store.data.cardState?.deleted?.[id]?.deleted_at !== previous.deleted_at) throw Object.assign(fail('This deletion has already been restored. Reopen the note before deleting again.',409),{code:'stale_deletion'});
  if(previous?.expires_at&&Date.parse(previous.expires_at)<=now)throw Object.assign(fail('This note’s seven-day recovery period has ended.',410),{code:'trash_expired'});
  return previous;
}
export function setRecordMutationBarrier(store,id,seq) {
  const state=cardState(store);state.mutationSeq ||= {};state.mutationGeneration ||= {};
  const known=Number.isSafeInteger(seq)&&seq>=0;
  const observed=Math.max(Number(state.mutationSeq[id]||0),Number(state.observedSeq?.[id]||0),Number(state.deleted?.[id]?.seq||0),Number(store.data.records.find(record=>record.id===id)?.cloudSeq||0));
  if(known&&seq<observed)return false;
  state.mutationSeq[id]=known?seq:null;state.mutationGeneration[id]=(state.mutationGeneration[id]||0)+1;
  return true;
}
export function finishDeletion(store,id,input,receipt={}) {
  const previous=deletionReceipt(store,id,input,receipt.now??Date.now());if(previous)return {...previous,record_id:id,deleted:true};
  const state=cardState(store);state.deleted ||= {};state.deleteReceipts ||= {};state.trash ||= {};
  if(!receipt.local&&!setRecordMutationBarrier(store,id,receipt.sync_seq))throw Object.assign(fail('This deletion was superseded. Refresh your notes.',409),{code:'stale_deletion'});
  const original=store.data.records.find(record=>record.id===id);
  const now=receipt.now??Date.now(),deleted_at=receipt.deleted_at||new Date(Math.max(now,(state.lastDeletionAt||0)+1)).toISOString();
  const expires_at=receipt.expires_at||new Date(Date.parse(deleted_at)+7*86400000).toISOString();
  state.lastDeletionAt=Date.parse(deleted_at);state.deletionCycles ||= {};state.deletionCycles[id]=deleted_at;
  const confirmed={id,version:input.expectedVersion,...(input.expectedUpdatedAt?{expectedUpdatedAt:input.expectedUpdatedAt}:{}),record_id:id,deleted:true,deleted_at,expires_at,...(Number.isSafeInteger(receipt.sync_seq)?{sync_seq:receipt.sync_seq}:{})};
  state.deleted[id]={version:input.expectedVersion,deleted_at,seq:Number.isSafeInteger(receipt.sync_seq)?receipt.sync_seq:state.deleted[id]?.seq??0};state.deleteReceipts[input.receipt]=confirmed;
  if(receipt.local&&original)state.trash[id]={record:structuredClone(original),deleted_at,expires_at};
  delete state.pins?.[id];
  store.data.records=store.data.records.filter(record=>record.id!==id);
  return confirmed;
}
export function cleanupLocalTrash(store,now=Date.now()) {
  let changed=false;
  for(const [id,item] of Object.entries(store.data.cardState?.trash||{}))if(Date.parse(item.expires_at)<=now){
    delete store.data.cardState.trash[id];changed=true;
    if(!store.data.owner&&store.data.localOriginals){
      for(const asset of item.record?.assets||[])delete store.data.localOriginals[asset.id];
    }
  }
  return changed;
}
export function localTrash(store,{now=Date.now(),limit=60,cursor=null}={}) {
  if(cleanupLocalTrash(store,now))store.save();
  limit=Number(limit);if(!Number.isInteger(limit)||limit<1||limit>100)throw fail('Choose a valid Trash page size.');
  const all=Object.entries(store.data.cardState?.trash||{}).map(([id,item])=>({...structuredClone(item.record),id,deleted_at:item.deleted_at,expires_at:item.expires_at})).sort((a,b)=>b.deleted_at.localeCompare(a.deleted_at)||b.id.localeCompare(a.id));
  let start=0;if(cursor){const index=all.findIndex(item=>item.id===cursor);if(index<0)throw fail('Refresh Trash before continuing.',409);start=index+1;}
  const records=all.slice(start,start+limit);
  return {records,total:all.length,retention_days:7,next_cursor:start+records.length<all.length?records.at(-1).id:null};
}
export function restoreLocalTrash(store,id,input,now=Date.now()) {
  if(typeof input.expected_deleted_at!=='string'||!Number.isFinite(Date.parse(input.expected_deleted_at))||typeof input.receipt!=='string'||!/^[\x21-\x7e]{1,150}$/.test(input.receipt))throw fail('Choose an exact deletion and stable restore identity.');
  const state=cardState(store);state.restoreReceipts ||= {};
  const previous=state.restoreReceipts[input.receipt],marker=state.deleted?.[id];
  if(previous){if(previous.id!==id||previous.deleted_at!==input.expected_deleted_at||marker||state.deletionCycles?.[id]!==previous.deleted_at)throw fail('This restore identity no longer matches this deletion.',409);const saved=store.data.records.find(row=>row.id===id);if(!saved)throw fail('The restored note is unavailable.',409);return {restored:true,record:structuredClone(saved)};}
  const item=state.trash?.[id];
  if(marker?.deleted_at!==input.expected_deleted_at)throw fail('This deletion changed. Refresh Trash.',409);
  if(!item||Date.parse(item.expires_at)<=now)throw fail('This note’s seven-day recovery period has ended.',410);
  const record=structuredClone(item.record);
  state.restoreReceipts[input.receipt]={id,deleted_at:input.expected_deleted_at};
  // The receipt retains identity, not another expired copy of the original.
  delete state.trash[id];delete state.deleted[id];
  store.data.records=store.data.records.filter(row=>row.id!==id);store.data.records.push(record);
  store.data.records.sort((a,b)=>String(b.createdAt).localeCompare(String(a.createdAt))||b.id.localeCompare(a.id));
  return {restored:true,record};
}
