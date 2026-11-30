import { z } from 'zod';

const name = z.string().trim().min(1).max(160);
const note = z.string().trim().min(1).max(600);
const entity = z.object({ type:z.string(), name, qualifier:name.optional() }).strict();
const candidate = z.object({
  type:z.string(), primary:entity, participants:z.array(entity).max(3).default([]),
  start:z.number().int().nonnegative(), end:z.number().int().positive(),
  evidence_kind:z.enum(['direct_experience', 'self_report', 'observation']),
  summary:note, fields:z.record(z.string(), z.unknown()), date:z.string().optional(),
}).strict();

export const LIBRARY_TEXT_LIMIT = 12000;
export const libraryNameKey = value => value.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase();

const titlePattern = '《([^》]{1,160})》';
const englishTitle = '[“"]([^”"]{1,160})[”"]|([^.!?;:]{1,160})';
const englishWhen = '(?:(Today|Tonight|Yesterday|\\d{4}-\\d{2}-\\d{2})\\s*[,]?\\s+)?';
const chineseWhen = '(?:(今天|今晚|昨天|前天|\\d{4}-\\d{2}-\\d{2})[，, ]*)?';
const qualifier = /^(.+?)\s*[（(]([^（）()]+)[）)]$/u;

function identity(type, label) {
  const text = label.trim();
  const match = text.match(qualifier);
  return match ? { type, name:match[1].trim(), qualifier:match[2].trim() } : { type, name:text };
}

function hasTitleCase(label) {
  const words = label.match(/[\p{L}\p{N}][\p{L}\p{M}\p{N}'’]*/gu) || [];
  return words.some(word => /^[\p{Lu}\p{N}]/u.test(word))
    && words.every(word => /^[\p{Lu}\p{N}]/u.test(word) || /^(?:a|an|and|at|for|in|of|on|the|to|with)$/u.test(word));
}

export function isLibraryPersonLabel(label) {
  if (/^\p{Script=Han}{2,4}(?:·\p{Script=Han}{1,4})?$/u.test(label)) {
    return !/^(?:但|我|你|他们|她们|这个|那个|很多|有人|人人|有些|大家|人们|普通人|陌生人|老朋友|朋友|同事|客人|客户|老板|老师|同学|家人|作者|文中|书中|书里|电影|据说|报道|历史|模型|助手|接口|系统|方案)/u.test(label);
  }
  return /^[\p{L}\p{M}][\p{L}\p{M} .'’-]*$/u.test(label) && !/\p{Script=Han}/u.test(label)
    && !/^(?:I|we|you|he|she|it|they|me|my|our|your|his|her|someone|people|everyone|a|an|the)\b/iu.test(label)
    && hasTitleCase(label);
}

const personPronoun = /^(?:他|她|he|she)$/iu;
const relationshipQualifier = /^(?:colleague|coworker|co-worker|neighbor|neighbour|classmate|roommate|friend|sister|brother|partner|同事|室友|邻居|同学|朋友|姐姐|妹妹|哥哥|弟弟|伴侣)$/iu;

function observationPerson(label, previousPerson, allowStandalone) {
  if (personPronoun.test(label)) return previousPerson;
  const primary = identity('person',label);
  if (!isLibraryPersonLabel(primary.name)) return null;
  if (previousPerson && libraryNameKey(primary.name) === libraryNameKey(previousPerson.name)) {
    if (!primary.qualifier) return previousPerson;
    if (libraryNameKey(primary.qualifier) === libraryNameKey(previousPerson.qualifier || '')) return previousPerson;
  }
  return allowStandalone ? primary : null;
}

function experience(segment, definition, { title, person, date }) {
  const primary = identity(definition.primary, title);
  const companion = person && identity('person', person);
  return {
    type:definition.key, primary, participants:companion && isLibraryPersonLabel(companion.name) ? [companion] : [],
    start:segment.start, end:segment.end, evidence_kind:'direct_experience',
    summary:segment.text, fields:{ title:primary.name }, ...(date ? { date } : {}),
  };
}

function matchExperience(segment, definition, englishVerb, chineseVerb) {
  if (segment.quoted) return null;
  const text = segment.text;
  const english = text.match(new RegExp(`^${englishWhen}I (?:just )?(?:${englishVerb}) (?:${englishTitle})[.!?]?$`, 'iu'));
  if (english) {
    let title = english[2] || english[3];
    const companion = title.match(/^(.+?)\s+with\s+([\p{L}\p{M} .'-]{1,70}(?:\([^)]{1,50}\))?)$/iu);
    if (!english[2] && companion) title = companion[1];
    if (/\b(?:a|the) (?:trailer|review|summary)\b|\b(?:trailer for|review of|about whether)\b/iu.test(title)) return null;
    if (!english[2] && !hasTitleCase(identity(definition.primary,title).name)) return null;
    return experience(segment, definition, { title, person:english[2] ? null : companion?.[2], date:english[1] });
  }
  const quotedCompanion = text.match(new RegExp(`^${englishWhen}I (?:just )?(?:${englishVerb}) [“"]([^”"]{1,160})[”"] with ([\\p{L}\\p{M} .'-]{1,70}(?:\\([^)]{1,50}\\))?)[.!?]?$`, 'iu'));
  if (quotedCompanion) return experience(segment, definition, { title:quotedCompanion[2], person:quotedCompanion[3].replace(/\.$/u, ''), date:quotedCompanion[1] });
  const chinese = text.match(new RegExp(`^${chineseWhen}(?:我)?(?:[跟和与]([^，。！？《；]{1,70}?)(?:一起)?)?(?:${chineseVerb})${titlePattern}(?:[。！？]|$)`, 'u'));
  if (chinese) return experience(segment, definition, { title:chinese[3], person:chinese[2], date:chinese[1] });
  return null;
}

function observation(segment, previousPerson) {
  if (segment.quoted) return null;
  const noticed = segment.text.match(new RegExp(`^${chineseWhen}(?:我)?(?:观察到|注意到)([\\p{L}\\p{M}·]{1,18}?(?:[（(][^）)]{1,50}[）)])?)((?:最近|更|很|特别|最)?(?:不喜欢|喜欢|偏爱|爱吃).+?)[。！？]?$`, 'u'));
  const noticedEnglish = segment.text.match(new RegExp(`^${englishWhen}I (?:noticed|observed) (?:that )?([\\p{L}\\p{M} .'-]{1,70}?(?:\\([^)]{1,50}\\))?) ((?:likes|dislikes|prefers|does not like|seems to like) .+?)[.!?]?$`, 'iu'));
  const explicit = noticed || noticedEnglish;
  if (explicit) {
    const { 1:date, 2:label, 3:content } = explicit;
    const primary = observationPerson(label,previousPerson,!segment.afterComma);
    if (!primary) return null;
    return {
      type:'person.observation', primary, start:segment.start, end:segment.end, participants:[],
      evidence_kind:'observation', summary:segment.text, fields:{ subject:primary.name, observation:content.trim() }, ...(date ? { date } : {}),
    };
  }
  const chinese = segment.text.match(new RegExp(`^${chineseWhen}(?:散场后|然后|后来|接着|不过|但是|但|而)?\\s*([\\p{L}\\p{M}·]{1,18}?(?:[（(][^）)]{1,50}[）)])?)(告诉我|跟我说|对我说|自己说|说|看起来|似乎|好像)(?:[，,]\\s*)?(.+?)[。！？]?$`, 'u'));
  const english = segment.text.match(new RegExp(`^${englishWhen}([\\p{L}\\p{M} .'-]{1,70}?(?:\\([^)]{1,50}\\))?) (said|told me|seems|seemed|looks|looked) (.+?)[.!?]?$`, 'iu'));
  const match = chinese || english;
  if (!match) return null;
  const { 1:date, 2:label, 3:verb, 4:content } = match;
  const spokenToOwner = /^(?:告诉我|跟我说|对我说|told me)$/iu.test(verb);
  const reported = /^(?:自己说|说|said)$/iu.test(verb);
  const qualifiedReport = reported && relationshipQualifier.test(identity('person',label).qualifier || '');
  const primary = observationPerson(label,previousPerson,spokenToOwner || !segment.afterComma && qualifiedReport);
  if (!primary) return null;
  const evidence_kind = spokenToOwner || reported ? 'self_report' : 'observation';
  return {
    type:'person.observation', primary, start:segment.start, end:segment.end, participants:[],
    evidence_kind, summary:segment.text, fields:{ subject:primary.name, observation:content.trim() }, ...(date ? { date } : {}),
  };
}

export const libraryTypes = Object.freeze([
  { key:'film.watch', version:1, primary:'film', participants:['person'], evidence:['direct_experience'],
    question:/电影|观影|看过|\b(?:watch(?:ed|ing)?|film|movie)\b/iu,
    fields:z.object({ title:name, impression:note.optional() }).strict(), match:segment => matchExperience(segment, libraryTypes[0], 'watched|saw the film|saw the movie', '看了|看完了|重看了') },
  { key:'person.observation', version:2, primary:'person', participants:[], evidence:['self_report','observation'],
    question:/偏好|口味|带点什么|爱吃|\b(?:likes?|prefer\w*|preferences?)\b/iu,
    fields:z.object({ subject:name, observation:note }).strict(), match:observation },
  { key:'book.reading', version:1, primary:'book', participants:['person'], evidence:['direct_experience'],
    question:/读书|哪本书|读过|\b(?:books?|read|reading)\b/iu,
    fields:z.object({ title:name, impression:note.optional() }).strict(), match:segment => matchExperience(segment, libraryTypes[2], 'read|finished reading|reread', '读了|读完了|重读了') },
]);

function describesExperience(text) {
  return (/^我(?:最|很|特别)?(?:喜欢|不喜欢|觉得|爱)/u.test(text)
      && /结尾|开头|镜头|情节|角色|配乐|剧情|结局|段落|章节|叙事|文字|文笔|写法|风格/u.test(text))
    || /^I (?:really |especially )?(?:liked|loved|disliked|enjoyed) the (?:ending|opening|acting|chapter|characters?|plot|soundtrack|writing|pacing)\b/iu.test(text);
}

const quotedContext = /(?:(?:引文|引用|原文|书摘|摘录|转述|转发|示例|台词|excerpt)[^：:，,\r\n]{0,16}[:：]|(?:书里|书中|小说里|剧中)(?:有一段|写道|说)|举例|例子|引自|假设|假如|\b(?:for example|as an example|hypothetically|in the (?:book|movie|novel))\b)/iu;

function directReportContinuation(text) {
  const tail = text.match(/^[，,][^。！？.!?;；\r\n]+[。！？.!?;；]?/u)?.[0];
  if (!tail) return '';
  const speakers = tail.matchAll(/[，,][\t ]*(?:不过|但是|但|然后|后来|接着|而)?([\p{L}\p{M}·]{1,18}?(?:[（(][^）)]{1,50}[）)])?)(?:告诉我|跟我说|对我说|自己说|说)/gu);
  for (const speaker of speakers) {
    if (isLibraryPersonLabel(identity('person',speaker[1]).name)) {
      return tail.slice(0,speaker.index).trimEnd();
    }
  }
  return tail.trimEnd();
}

export function extractLibraryCandidates(text, types = libraryTypes) {
  const candidates = [];
  let previousPerson = null;
  let previousEnd = 0;
  for (const match of text.matchAll(/[^。！？.!?;；，\r\n]+[。！？.!?;；]?/gu)) {
    const raw = match[0], segmentText = raw.trim();
    if (candidates.length >= 8) break;
    if (match.index < previousEnd) continue;
    if (!segmentText || segmentText.length > 600) { previousPerson = null; continue; }
    const start = match.index + raw.indexOf(segmentText);
    const gap = text.slice(previousEnd,start);
    const prefix = text.slice(0,start);
    const context = prefix.match(/[^。！？.!?;；\r\n]*(?:[:：][\t ]*\r?\n[\t ]*)?$/u)[0];
    const quoted = quotedContext.test(context)
      || [['“','”'],['「','」'],['『','』']].some(([open,close]) => context.lastIndexOf(open) > context.lastIndexOf(close));
    const segment = { text:segmentText, start, end:start + segmentText.length, afterComma:/[，,][\t ]*$/u.test(gap), quoted };
    const adjacent = !/[\r\n]/u.test(gap);
    if (!adjacent) previousPerson = null;
    const previous = candidates.at(-1);
    const followsExperience = adjacent && previous?.end === previousEnd && previous.evidence_kind === 'direct_experience';
    const continuation = /(?:告诉我|跟我说|对我说)/u.test(segment.text)
      && directReportContinuation(text.slice(segment.end));
    const reportSegment = continuation
      ? { ...segment, text:segment.text+continuation, end:segment.end+continuation.length } : segment;
    const result = types.map(definition => {
      if (definition.key !== 'person.observation') return definition.match?.(segment,previousPerson);
      return reportSegment.text.length <= 600 ? definition.match?.(reportSegment,previousPerson) : null;
    }).find(Boolean);
    previousEnd = result?.end ?? segment.end;
    if (result) candidates.push(result);
    else if (followsExperience && !previous.fields.impression && segment.end - previous.start <= 600 && describesExperience(segmentText)) {
      previous.end = segment.end;
      previous.summary = text.slice(previous.start,previous.end);
      previous.fields.impression = segmentText;
    }
    previousPerson = result?.participants[0] || (result?.primary.type === 'person' ? result.primary : null);
  }
  return candidates;
}

export function matchesGroundedPersonObservation(text, start, end, subject, evidenceKind) {
  if (typeof subject !== 'string') return false;
  return extractLibraryCandidates(text.slice(0,Math.min(end+601,LIBRARY_TEXT_LIMIT))).some(candidate => candidate.type === 'person.observation'
    && candidate.start === start && candidate.end === end && candidate.evidence_kind === evidenceKind
    && libraryNameKey(candidate.primary.name) === libraryNameKey(subject));
}

// A proposed claim can organize only one literal span of this saved version.
export function validateLibraryCandidates(output, text, types = libraryTypes) {
  if (!Array.isArray(output) || output.length > 8) throw new Error('Invalid Library extraction results.');
  const results = [], seen = new Set();
  for (const item of output) {
    const extracted = candidate.parse(item);
    const definition = types.find(type => type.key === extracted.type);
    const quote = text.slice(extracted.start, extracted.end);
    if (!definition || extracted.primary.type !== definition.primary || !definition.evidence.includes(extracted.evidence_kind)
      || extracted.participants.some(value => !definition.participants.includes(value.type))
      || extracted.end > text.length || !quote.trim() || quote.length > 600 || !quote.includes(extracted.summary)
      || extracted.date && !quote.includes(extracted.date)) {
      throw new Error('Library extraction does not match its exact source.');
    }
    const fields = definition.fields.parse(extracted.fields);
    // A companion resolved from a preceding, literal name in this same source
    // is admissible. Every other field must occur inside the supporting span.
    for (const [key, value] of Object.entries(fields)) {
      if (typeof value === 'string' && !(key === 'subject' ? text : quote).includes(value)) {
        throw new Error('Library field does not match its exact source.');
      }
    }
    for (const mention of [extracted.primary, ...extracted.participants]) {
      if (!text.includes(mention.name) || mention.qualifier && !text.includes(mention.qualifier)) {
        throw new Error('Library entity does not match its exact source.');
      }
    }
    const key = [definition.key, extracted.start, extracted.end, extracted.primary.name].join(':');
    if (seen.has(key)) continue;
    seen.add(key);
    results.push({ ...extracted, fields, quote, type_version:definition.version });
  }
  return results;
}
