import { z } from 'zod';

const name = z.string().trim().min(1).max(160);
const note = z.string().trim().min(1).max(600);
const entity = z.object({ type:z.string(), name, qualifier:name.optional() }).strict();
const candidate = z.object({
  type:z.string(), primary:entity, participants:z.array(entity).max(3).default([]),
  quote:z.string().min(1).max(600),
  evidence_kind:z.enum(['direct_experience', 'self_report', 'observation']),
  summary:note, fields:z.record(z.string(), z.unknown()), date:z.string().optional(),
}).strict();

export const LIBRARY_TEXT_LIMIT = 12000;
export const libraryNameKey = value => value.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase();

export const libraryTypes = Object.freeze([
  { key:'film.watch', version:1, primary:'film', participants:['person'], evidence:['direct_experience'],
    question:/电影|观影|看过|\b(?:watch(?:ed|ing)?|film|movie)\b/iu,
    fields:z.object({ title:name, impression:note.optional() }).strict() },
  { key:'person.observation', version:1, primary:'person', participants:[], evidence:['self_report','observation'],
    question:/偏好|口味|带点什么|爱吃|\b(?:likes?|prefer\w*|preferences?)\b/iu,
    fields:z.object({ subject:name, observation:note }).strict() },
  { key:'book.reading', version:1, primary:'book', participants:['person'], evidence:['direct_experience'],
    question:/读书|哪本书|读过|\b(?:books?|read|reading)\b/iu,
    fields:z.object({ title:name, impression:note.optional() }).strict() },
]);

// A proposed claim can organize only one literal span of this saved version.
export function validateLibraryCandidates(output, text, types = libraryTypes) {
  if (!Array.isArray(output) || output.length > 8) throw new Error('Invalid Library extraction results.');
  const results = [], seen = new Set();
  for (const item of output) {
    const extracted = candidate.parse(item);
    const definition = types.find(type => type.key === extracted.type);
    const quote = extracted.quote;
    const start = text.indexOf(quote);
    const end = start + quote.length;
    if (!definition || extracted.primary.type !== definition.primary || !definition.evidence.includes(extracted.evidence_kind)
      || extracted.participants.some(value => !definition.participants.includes(value.type))
      || start < 0 || text.indexOf(quote,start+1) !== -1 || !quote.trim() || !quote.includes(extracted.summary)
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
    const key = [definition.key, start, end, extracted.primary.name].join(':');
    if (seen.has(key)) continue;
    seen.add(key);
    results.push({ ...extracted, fields, start, end, type_version:definition.version });
  }
  return results;
}
