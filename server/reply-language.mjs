import { Converter } from 'opencc-js/t2cn';

// Traditional-to-Simplified conversion is only used to tell Chinese scripts
// apart. Replies and stored notes are never converted.
const toSimplified = Converter({ from: 't', to: 'cn' });
const hostGuidanceMarker = 'The person’s current request (separate from source snapshots and host guidance):\n';

export function replyLanguage(text) {
  const value = typeof text === 'string' ? text : '';
  // Kana and Hangul are decisive even when the text also contains Han characters.
  if (/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(value)) return 'ja';
  if (/\p{Script=Hangul}/u.test(value)) return 'ko';
  let han = 0, latin = 0;
  for (const char of value) {
    if (/\p{Script=Han}/u.test(char)) han++;
    else if (/\p{Script=Latin}/u.test(char)) latin++;
  }
  if (!han || latin > han) return 'en';
  return toSimplified(value) === value ? 'zh-Hans' : 'zh-Hant';
}

// Mac host guidance wraps the person's request. Detect language from their
// words alone, not from the surrounding English host guidance.
export function requestLanguage(text) {
  const value = typeof text === 'string' ? text : '';
  const marker = value.lastIndexOf(hostGuidanceMarker);
  return replyLanguage(marker === -1 ? value : value.slice(marker + hostGuidanceMarker.length));
}

export function normalizeReplyLanguage(value) {
  const code = String(value ?? '').replace('_', '-').toLowerCase();
  if (code === 'zh' || code === 'zh-hans' || code === 'zh-cn' || code === 'zh-sg') return 'zh-Hans';
  if (code === 'zh-hant' || code === 'zh-tw' || code === 'zh-hk' || code === 'zh-mo') return 'zh-Hant';
  if (code === 'ja' || code === 'ja-jp') return 'ja';
  if (code === 'ko' || code === 'ko-kr') return 'ko';
  return 'en';
}

export function localized(language, messages) {
  return messages[normalizeReplyLanguage(language)] ?? messages.en;
}
