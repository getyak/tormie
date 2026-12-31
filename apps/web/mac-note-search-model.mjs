export {foldCardText,noteFilterTerms,mediaQueryKind,matchesMedia,mixedMediaQuery} from './note-filter-terms.mjs';
import {foldCardText,mediaQueryKind,matchesMedia,mixedMediaQuery} from './note-filter-terms.mjs';
import {derivedRecordBody} from './record-text-layer.mjs';
import {extractTags,normalizeTag} from './record-tags.mjs';
import {conceptQuery,conceptTextMatches,aliasPattern} from './retrieval-concepts.mjs';
export {conceptQuery,conceptTextMatches};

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
const searchFieldTexts = record => [record.text, attachedTranscript(record), ...tagsFor(record), ...recordAssetTexts(record)];
const conceptHighlightPatterns = concept => concept ? [
  ...concept.groups.flat().map(alias => [alias, aliasPattern(alias, 'iu')]),
  ...concept.primary.map(term => [term, searchPattern(term)]),
].sort((left, right) => right[0].length - left[0].length).map(([, pattern]) => pattern) : [];
const queryPatterns = query => {
  const mixed = query ? mixedMediaQuery(query) : null;
  const direct = [query, ...(mixed ? [mixed.terms.join(' ')] : [])]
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

export function searchRecords(records,{query='',kind='',tag='',cutoff=null,from='',before=''},{serverScoped=false}={}) {
  const pattern = query && searchPattern(query);
  const mediaKind = query ? mediaQueryKind(query) : null;
  const mixed = query ? mixedMediaQuery(query) : null;
  const mixedPattern = mixed ? searchPattern(mixed.terms.join(' ')) : null;
  const eligible = records.filter(record=>{
    if (kind && noteKind(record) !== kind &&
        !record.assets?.some(asset=>mediaTypes[kind] && assetType(asset).startsWith(mediaTypes[kind]))) return false;
    const captured=Date.parse(recordDate(record));
    if (cutoff !== null && !(captured >= cutoff)) return false;
    if (from && !(captured>=Date.parse(from)) || before && !(captured<Date.parse(before))) return false;
    if (tag && !serverScoped) {
      const tags = tagsFor(record);
      if (![...tags,...extractTags(record.text,tags)].map(normalizeTag).some(path=>path===tag || path?.startsWith(tag+'/'))) return false;
    }
    return true;
  });
  if (serverScoped || !pattern) return eligible;
  const direct = eligible.filter(record=>{
    const searchable=searchFieldTexts(record);
    if (searchable.some(text=>pattern.test(text || ''))) return true;
    if (mediaKind && matchesMedia(record.kind, record.assets || [], mediaKind)) return true;
    return Boolean(mixedPattern && matchesMedia(record.kind, record.assets || [], mixed.mediaKind) && searchable.some(text=>mixedPattern.test(text || '')));
  });
  if (direct.length) return direct;
  const concept = conceptQuery(mixed ? mixed.terms.join(' ') : query);
  if (!concept) return [];
  return eligible.filter(record=>
    (!mixed || matchesMedia(record.kind, record.assets || [], mixed.mediaKind)) &&
    conceptTextMatches(searchFieldTexts(record).join('\n'), [], concept));
}

export function searchHit(record,query) {
  const firstLine = (record.text || '').slice(0,512).split(/\r?\n/u).find(line=>line.trim());
  const fallback = {text:'Note',photo:'Photo',audio:'Voice',video:'Video',file:'Attachment'};
  const title = firstLine?.trim().slice(0,100) || record.assets?.[0]?.filename || fallback[noteKind(record)];
  if (!query) return {title};
  const patterns=queryPatterns(query);
  const transcript = attachedTranscript(record);
  const assetFields = recordAssetTexts(record).map(value => [value, false]);
  for (const pattern of patterns) for (const [text,isTranscript] of [[record.text,transcriptBody(record)],[transcript,true],...assetFields]) {
    pattern.lastIndex=0;
    const match = pattern.exec(text || '');
    if (!match) continue;
    if (!isTranscript && pattern.test(title.slice(0,36))) return {title};
    const start = Math.max(0,match.index-25), end = match.index+match[0].length+62;
    const excerpt = (start?'…':'')+text.slice(start,end).replace(/\s+/gu,' ')+(end<text.length?'…':'');
    return {title,excerpt,transcript:isTranscript};
  }
  return {title,excerpt:tagsFor(record).find(tag=>patterns.some(pattern=>pattern.test(tag)))};
}

export function highlightedParts(text,query) {
  for(const pattern of query ? queryPatterns(query) : []){
    const match=pattern.exec(text);
    if(match) return {before:text.slice(0,match.index),match:match[0],after:text.slice(match.index+match[0].length)};
  }
  return {before:text,match:'',after:''};
}
