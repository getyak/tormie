// Regenerates apps/web/retrieval-simplified.mjs from the installed
// opencc-js traditional-to-simplified dictionaries (Apache-2.0).
import TSPhrases from 'opencc-js/dict/TSPhrases';
import TSCharacters from 'opencc-js/dict/TSCharacters';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const parse = raw => raw.split('|').map(entry => {
  const space = entry.indexOf(' ');
  return space < 0 ? null : [entry.slice(0, space), entry.slice(space + 1)];
}).filter(Boolean);

const characters = parse(TSCharacters);
const phrases = parse(TSPhrases).filter(([source]) => [...source].length >= 2);
if (characters.some(([source, target]) => [...source].length !== 1 || [...target].length !== 1)) {
  throw new Error('Expected one-codepoint character mappings.');
}
if (phrases.some(([source, target]) => /[|=]/u.test(source) || /[|=]/u.test(target))) {
  throw new Error('Unexpected delimiter in phrase mappings.');
}
const escapeRegExp = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const escapeClass = value => value.split('\\').join('\\\\').split(']').join('\\]').split('^').join('\\^').split('-').join('\\-');
const canonical = new Map(characters);
for (const source of [...canonical.keys()]) {
  let target = canonical.get(source);
  let guard = 0;
  while (canonical.has(target) && canonical.get(target) !== target && guard++ < 8) target = canonical.get(target);
  canonical.set(source, target);
}
const resolvedCharacters = [...canonical];
const charData = resolvedCharacters.flatMap(pair => pair).join('');
const phraseData = phrases.map(([source, target]) => source + '=' + target).join('|');
const phrasePattern = phrases
  .map(([source]) => source)
  .sort((left, right) => [...right].length - [...left].length)
  .map(escapeRegExp)
  .join('|');
const charPattern = '[' + resolvedCharacters.map(([source]) => source).map(escapeClass).join('') + ']';
const lines = [
  '// Generated from opencc-js TSPhrases/TSCharacters dictionaries by',
  '// scripts/build-retrieval-simplified.mjs. Do not edit by hand.',
  '// Keep this module leaf: shared-domain delivery checks require no imports or DOM.',
  '',
  'const CHAR_DATA = ' + JSON.stringify(charData) + ';',
  'const PHRASE_DATA = ' + JSON.stringify(phraseData) + ';',
  'const PHRASE_PATTERN = ' + JSON.stringify(phrasePattern) + ';',
  'const CHAR_PATTERN = ' + JSON.stringify(charPattern) + ';',
  '',
  'const characters = new Map();',
  'const points = Array.from(CHAR_DATA);',
  'for (let index = 0; index < points.length; index += 2) characters.set(points[index], points[index + 1]);',
  "const phrases = new Map(PHRASE_DATA.split('|').map(entry => {",
  "  const split = entry.indexOf('=');",
  '  return [entry.slice(0, split), entry.slice(split + 1)];',
  '}));',
  "const phrasePattern = new RegExp(PHRASE_PATTERN, 'gu');",
  "const charPattern = new RegExp(CHAR_PATTERN, 'gu');",
  '',
  'export function simplifyChinese(value) {',
  "  const text = String(value ?? '');",
  "  if (!text) return '';",
  '  const withPhrases = text.replace(phrasePattern, match => phrases.get(match) ?? match);',
  '  return withPhrases.replace(charPattern, character => characters.get(character) ?? character);',
  '}',
  '',
];
writeFileSync(fileURLToPath(new URL('../apps/web/retrieval-simplified.mjs', import.meta.url)), lines.join('\n'));
console.log(JSON.stringify({ characters: characters.length, phrases: phrases.length, bytes: Buffer.byteLength(lines.join('\n')) }));
