export {foldCardText,noteFilterTerms,mediaQueryKind,matchesMedia,mixedMediaQuery} from './note-filter-terms.mjs';
import {foldCardText,noteFilterTerms,mediaQueryKind,matchesMedia,mixedMediaQuery} from './note-filter-terms.mjs';
import {derivedRecordBody} from './record-text-layer.mjs';
import {extractTags,normalizeTag} from './record-tags.mjs';
import {conceptQuery,conceptTextMatches,aliasPattern} from './retrieval-concepts.mjs';
export {conceptQuery,conceptTextMatches};
import {parseRelativeTimeQuery,validTimeZone,localTimeZone} from './retrieval-time.mjs';
export {parseRelativeTimeQuery,validTimeZone,localTimeZone};

export const recordDate = record => record.captured_at || record.capturedAt || record.createdAt || record.created_at;
export const assetType = asset => String(asset.mime_type || asset.mimeType || '').toLowerCase();
export const transcriptBody = record => derivedRecordBody(record);
export const attachedTranscript = record => transcriptBody(record) ? '' : record.meta?.transcript?.text || '';
export const searchQuery = value => value.trim().slice(0,500).replace(/[\uD800-\uDBFF]$/u,'');
const searchPattern = query => new RegExp(query.replace(/[.*+?^{}()|[\]\\$]/g,'\\$&'),'iu');
const tagsFor = record => record.tags || [];
const mediaTypes = {photo:'image/',audio:'audio/',video:'video/'};
export const recordAssetTexts = record => (Array.isArray(record.assets) ? record.assets : []).flatMap(asset =>
  asset && typeof asset === 'object'
    ? [asset.filename, asset.derived_text, asset.derivedText, asset.text].filter(value => typeof value === 'string' && value)
    : []);
export const recordPlaceTexts = record => {
  const pending = record?.pendingEdit;
  const context = pending && typeof pending === 'object' && Object.hasOwn(pending, 'capturePlace')
    ? pending.capturePlace : record?.meta?.capture_context;
  if (!context || typeof context !== 'object') return [];
  const selected = context.selected_place && typeof context.selected_place === 'object' ? context.selected_place : {};
  return [...new Set([context.place_text, selected.label, selected.detail, selected.category,
    ...(Array.isArray(selected.aliases) ? selected.aliases : []), context.place?.city, context.place?.district]
    .filter(value => typeof value === 'string' && value))];
};
const searchFieldTexts = record => [record.text, attachedTranscript(record), ...tagsFor(record), ...recordAssetTexts(record), ...recordPlaceTexts(record)];
const conceptHighlightPatterns = concept => concept ? [
  ...concept.groups.flat().map(alias => [alias, aliasPattern(alias, 'iu')]),
  ...concept.primary.map(term => [term, searchPattern(term)]),
].sort((left, right) => right[0].length - left[0].length).map(([, pattern]) => pattern) : [];
const queryPatterns = query => {
  const mixed = query ? mixedMediaQuery(query) : null;
  const terms = query ? [...noteFilterTerms(query)].sort((left, right) => right.length - left.length) : [];
  const direct = [query, ...(mixed ? [mixed.terms.join(' ')] : []), ...terms]
    .filter((value, index, list) => value && list.indexOf(value) === index).map(searchPattern);
  const concept = query ? conceptQuery(mixed ? mixed.terms.join(' ') : query) : null;
  return [...direct, ...conceptHighlightPatterns(concept)];
};

export function noteKind(record) {
  for (const kind of ['audio','video','photo']) {
    const mime = mediaTypes[kind];
    if (record.kind === kind || record.kind === mime.slice(0,-1) || record.assets?.some(asset=>assetType(asset).startsWith(mime))) return kind;
  }
  return !record.assets?.length && (!record.kind || record.kind === 'text') ? 'text' : 'file';
}

export function dateCutoff(days, now = new Date()) {
  return days ? new Date(now.getFullYear(),now.getMonth(),now.getDate() + 1 - days).valueOf() : null;
}

function timeClueFor(query, timeZone, now) {
  if (!query) return null;
  try {
    return parseRelativeTimeQuery(query, { acceptedAt: now, timeZone: validTimeZone(timeZone) ? timeZone : localTimeZone() });
  } catch { return null; }
}

export function searchRecords(records,{query='',kind='',tag='',cutoff=null,from='',before='',timeZone=localTimeZone(),now=Date.now()}={},{serverScoped=false,ignoreTimeClue=false}={}) {
  const timeClue = !ignoreTimeClue && query && !from && !before && cutoff === null ? timeClueFor(query, timeZone, now) : null;
  const contentFallback = results => !results.length && !serverScoped && timeClue?.explicit
    ? searchRecords(records,{query,kind,tag,cutoff,from,before,timeZone,now},{serverScoped:false,ignoreTimeClue:true})
    : results;
  const effectiveFrom = timeClue ? timeClue.gte : from;
  const effectiveBefore = timeClue ? timeClue.lt : before;
  const contentQuery = timeClue ? timeClue.query : query;
  const pattern = contentQuery && searchPattern(contentQuery);
  const mediaKind = contentQuery ? mediaQueryKind(contentQuery) : null;
  const mixed = contentQuery ? mixedMediaQuery(contentQuery) : null;
  const terms = contentQuery ? noteFilterTerms(contentQuery) : [];
  const eligible = records.filter(record=>{
    if (kind && noteKind(record) !== kind &&
        !record.assets?.some(asset=>mediaTypes[kind] && assetType(asset).startsWith(mediaTypes[kind]))) return false;
    const captured=Date.parse(recordDate(record));
    if (cutoff !== null && !(captured >= cutoff)) return false;
    if (effectiveFrom && !(captured>=Date.parse(effectiveFrom)) || effectiveBefore && !(captured<Date.parse(effectiveBefore))) return false;
    if (tag && !serverScoped) {
      const tags = tagsFor(record);
      if (![...tags,...extractTags(record.text,tags)].map(normalizeTag).some(path=>path===tag || path?.startsWith(tag+'/'))) return false;
    }
    return true;
  });
  if (serverScoped || !pattern) return eligible;
  const direct = eligible.filter(record=>{
    const searchable=searchFieldTexts(record);
    const folded=searchable.map(text=>foldCardText(text || ''));
    if (searchable.some(text=>pattern.test(text || ''))) return true;
    if (!mixed && terms.length && terms.every(term=>folded.some(field=>field.includes(term)))) return true;
    if (mediaKind && matchesMedia(record.kind, record.assets || [], mediaKind)) return true;
    return Boolean(mixed && matchesMedia(record.kind, record.assets || [], mixed.mediaKind) && mixed.terms.every(term=>folded.some(field=>field.includes(term))));
  });
  if (direct.length) return direct;
  const concept = conceptQuery(mixed ? mixed.terms.join(' ') : contentQuery);
  if (!concept) return contentFallback([]);
  return contentFallback(eligible.filter(record=>
    (!mixed || matchesMedia(record.kind, record.assets || [], mixed.mediaKind)) &&
    conceptTextMatches(searchFieldTexts(record).join('\n'), [], concept)));
}

const foldedCandidates = contentQuery => {
  const normalized = String(contentQuery || '');
  if (!normalized) return [];
  const concept = conceptQuery(normalized);
  return [...new Set([normalized, ...noteFilterTerms(normalized), ...(concept ? [...concept.groups.flat(), ...concept.primary] : [])]
    .map(value => foldCardText(value)).filter(Boolean))];
};
const foldedSpan = (text, candidate) => {
  const source = String(text ?? ''), folded = foldCardText(source);
  if (!candidate || !folded) return null;
  const index = folded.indexOf(candidate);
  if (index < 0) return null;
  const sourceChars = Array.from(source), foldedChars = Array.from(folded);
  if (sourceChars.length !== foldedChars.length) return null;
  const start = Array.from(folded.slice(0, index)).length;
  const length = Array.from(folded.slice(index, index + candidate.length)).length;
  if (!length) return null;
  return { start, end: start + length, match: sourceChars.slice(start, start + length).join('') };
};

export function searchHit(record,query,{timeZone=localTimeZone(),now=Date.now()}={}) {
  const firstLine = (record.text || '').slice(0,512).split(/\r?\n/u).find(line=>line.trim());
  const fallback = {text:'Note',photo:'Photo',audio:'Voice',video:'Video',file:'Attachment'};
  const title = firstLine?.trim().slice(0,100) || record.assets?.[0]?.filename || fallback[noteKind(record)];
  if (!query) return {title};
  const clue = timeClueFor(query, timeZone, now);
  const contentQuery = clue ? clue.query : query;
  if (!contentQuery) return {title};
  const patterns=queryPatterns(contentQuery);
  const transcript = attachedTranscript(record);
  const assetFields = recordAssetTexts(record).map(value => [value, false]);
  const placeFields = recordPlaceTexts(record).map(value => [value, false]);
  const fields = [[record.text,transcriptBody(record)],[transcript,true],...assetFields,...placeFields];
  for (const pattern of patterns) for (const [text,isTranscript] of fields) {
    pattern.lastIndex=0;
    const match = pattern.exec(text || '');
    if (!match) continue;
    if (!isTranscript && pattern.test(title.slice(0,36))) return {title};
    const start = Math.max(0,match.index-25), end = match.index+match[0].length+62;
    const excerpt = (start?'…':'')+text.slice(start,end).replace(/\s+/gu,' ')+(end<text.length?'…':'');
    return {title,excerpt,transcript:isTranscript};
  }
  const candidates = foldedCandidates(contentQuery);
  for (const candidate of candidates) for (const [text,isTranscript] of fields) {
    const found = foldedSpan(text, candidate);
    if (!found) continue;
    if (!isTranscript && foldCardText(title).includes(candidate)) return {title};
    const chars = Array.from(text || '');
    const start = Math.max(0, found.start - 25), end = Math.min(chars.length, found.end + 62);
    const excerpt = (start ? '…' : '') + chars.slice(start, end).join('').replace(/\s+/gu, ' ') + (end < chars.length ? '…' : '');
    return {title,excerpt,transcript:isTranscript};
  }
  return {title,excerpt:tagsFor(record).find(tag=>patterns.some(pattern=>pattern.test(tag)))};
}

export function highlightedParts(text,query,{timeZone=localTimeZone(),now=Date.now()}={}) {
  const clue = timeClueFor(query, timeZone, now);
  const contentQuery = clue ? clue.query : query;
  for(const pattern of contentQuery ? queryPatterns(contentQuery) : []){
    const match=pattern.exec(text);
    if(match) return {before:text.slice(0,match.index),match:match[0],after:text.slice(match.index+match[0].length)};
  }
  for (const candidate of foldedCandidates(contentQuery)) {
    const found = foldedSpan(text, candidate);
    if (!found) continue;
    const chars = Array.from(text);
    return { before: chars.slice(0, found.start).join(''), match: found.match, after: chars.slice(found.end).join('') };
  }
  return {before:text,match:'',after:''};
}
