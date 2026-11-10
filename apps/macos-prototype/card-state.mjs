// Mac presentation preferences are separate from preserved originals and revisions.
import { recordTags } from './path-guard.mjs';

const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const active = new Set(['pending', 'queued', 'starting', 'running', 'cancel_requested', 'awaiting_approval']);
export function cardState(store) { return store.data.cardState ||= { pins: {}, deleted: {}, deleteReceipts: {} }; }
export function recordVisible(store, id) { return !store.data.cardState?.deleted?.[id]; }
export function pendingDeletion(store,id) {
  const entry=Object.entries(store.data.cardState?.deleteIntents || {}).find(([,intent])=>intent.id===id);
  return entry ? {receipt:entry[0],expectedVersion:entry[1].version} : null;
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
  if (typeof input.receipt !== 'string' || !/^[\x21-\x7e]{1,150}$/.test(input.receipt)) throw fail('Use a stable deletion identity.');
}
export function commonEditDraftRecordID(store,key,workspaceKey) {
  const owner=store.data.owner;
  if (!owner?.origin || !owner?.id || !workspaceKey) return null;
  let parts;try { parts=JSON.parse(key); } catch { return null; }
  if (!Array.isArray(parts) || parts.length!==5 || parts[0]!=='tormie-workspace-draft-v1' || parts[1]!==owner.origin || parts[2]!==owner.id.toLowerCase() || parts[4]!==workspaceKey || typeof parts[3]!=='string') return null;
  const match=parts[3].match(/^account-record-edit:([a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12})$/i);
  return match?.[1] || null;
}
export function assertDeletable(store,id,input,workspaceKey) {
  validateDeleteInput(input);
  const record=store.require('records',id);
  if (record.version !== input.expectedVersion) throw fail('This record changed. Review its current version before deleting.',409);
  if (record.pendingEdit || record.pendingOriginal !== undefined || ['pending','conflict','local-only'].includes(record.syncState) || (store.data.outbox || []).some(item=>item.recordId===id)) throw fail('Finish syncing or recovering this original before deleting it.',409);
  for (const [key,draft] of Object.entries(store.data.clientDrafts || {})) {
    if (draft?.value!==null && draft?.value!==undefined && commonEditDraftRecordID(store,key,workspaceKey)===id) throw fail('Save or discard this record’s edit draft before deleting the original.',409);
  }
  if ((store.data.runs || []).some(run=>(run.recordId===id || (run.sources || []).some(source=>source.record_id===id)) && active.has(run.status))) throw fail('Finish the active work on this record before deleting it.',409);
  return record;
}
export function deletionReceipt(store,id,input) {
  validateDeleteInput(input);
  const previous=store.data.cardState?.deleteReceipts?.[input.receipt];
  if (previous && (previous.id!==id || previous.version!==input.expectedVersion)) throw fail('This deletion identity belongs to another request.',409);
  return previous;
}
export function finishDeletion(store,id,input) {
  const state=cardState(store);state.deleted ||= {};state.deleteReceipts ||= {};
  state.deleted[id]={version:input.expectedVersion};state.deleteReceipts[input.receipt]={id,version:input.expectedVersion};
  delete state.pins?.[id];
  store.data.records=store.data.records.filter(record=>record.id!==id);
}
