import { z } from 'zod';

const name = z.string().trim().min(1).max(160);
const note = z.string().trim().min(1).max(600);
const entity = z.object({ type:z.string(), name, qualifier:name.optional() }).strict();
export const libraryCandidate = z.object({
  type:z.enum(['film.watch','person.observation','book.reading']), primary:entity, participants:z.array(entity).max(3).default([]),
  quote:z.string().min(1).max(600),
  evidence_kind:z.enum(['direct_experience', 'self_report', 'observation']),
  summary:note, fields:z.record(z.string(), z.unknown()), date:name.optional(), day_offset:z.number().int().safe().optional(),
}).strict();

export const LIBRARY_TEXT_LIMIT = 12000;
export const libraryNameKey = value => value.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase();

export const libraryTypes = Object.freeze([
  { key:'film.watch', version:1, primary:'film', participants:['person'], evidence:['direct_experience'],
    fields:z.object({ title:name, impression:note.optional() }).strict() },
  { key:'person.observation', version:1, primary:'person', participants:[], evidence:['self_report','observation'],
    fields:z.object({ subject:name, observation:note,event:note.optional() }).strict() },
  { key:'book.reading', version:1, primary:'book', participants:['person'], evidence:['direct_experience'],
    fields:z.object({ title:name, impression:note.optional() }).strict() },
]);

// Check the proposed identity, never scan the note to infer a person. A role
// shared by many people would otherwise become one permanent name across notes.
const anonymousLabels = [
  /^(?:[你我他她它][们們]?|自己|大家|[别別]人|有人|某人|[对對]方|人家)$/u,
  /^(?:[你我他她][们們]?的?)?(?:[一这這那某][个個位名]?)?(?:老|好|普通|新|同班)?(?:朋友|友人|同事|同[学學]|同伴|室友|[邻鄰]居|[亲親]戚|家人|熟人|路人|陌生人|[网網]友|客[户戶])[们們]?$/u,
  /^(?:i|me|we|us|you|he|she|they|them|him|her|someone|somebody|everyone)$/u,
  /^(?:(?:my|your|his|her|their|our|a|an|the|one of my) )?(?:(?:best|close|good|old|new) )?(?:friend|colleague|co-?worker|classmate|neighbou?r|roommate|relative|stranger|person|teammate|acquaintance)s?(?: of mine)?$/u,
  /^(?:私の|僕の|俺の)?(?:友達|友だち|友人|同僚|知人|誰か|あの人|彼ら|私|僕)$/u,
];
export function anonymousPerson(name) {
  const label = libraryNameKey(name).replace(/\p{Cf}/gu,'').replace(/^\p{P}+|\p{P}+$/gu,'').trim();
  return !label || anonymousLabels.some(pattern => pattern.test(label));
}
function identifiedPerson(mention, quote) {
  return quote.includes(mention.name) && !anonymousPerson(mention.name);
}

// A proposed claim can organize only one literal span of this saved version.
export function validateLibraryCandidates(output, text, types = libraryTypes) {
  if (!Array.isArray(output)) throw new Error('Invalid Library extraction results.');
  const results = [], seen = new Set();
  for (const item of output) {
    const extracted = libraryCandidate.parse(item);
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
    const keyField = definition.primary === 'person' ? 'subject' : 'title';
    const fields = definition.fields.parse({[keyField]:extracted.primary.name,...extracted.fields});
    if ((fields.title ?? fields.subject) !== extracted.primary.name)
      throw new Error('Library subject does not match its entity.');
    // Keep the person visible in the same evidence the owner can inspect.
    if (definition.primary === 'person' && !identifiedPerson(extracted.primary, quote)) continue;
    for (const value of Object.values(fields)) {
      if (typeof value === 'string' && !quote.includes(value)) {
        throw new Error('Library field does not match its exact source.');
      }
    }
    for (const mention of [extracted.primary, ...extracted.participants]) {
      if (!text.includes(mention.name) || mention.qualifier && !text.includes(mention.qualifier)) {
        throw new Error('Library entity does not match its exact source.');
      }
    }
    // Anonymous companions do not invalidate a supported book or film.
    const participants = extracted.participants.filter(person => identifiedPerson(person, quote));
    const key = [definition.key, start, end, extracted.primary.name].join(':');
    if (seen.has(key)) continue;
    seen.add(key);
    results.push({ ...extracted, participants, fields, start, end, type_version:definition.version });
  }
  return results;
}
