import { fail } from './store.mjs';

// Unicode RGI sequences include flags, skin tones, keycaps and ZWJ families.
// Store the actual symbol, never turn a presumed meaning into authorization.
export function reactionEmoji(value) {
  if (value === null) return null;
  if (typeof value !== 'string' || Buffer.byteLength(value) > 64 || !/^\p{RGI_Emoji}$/v.test(value)) {
    fail(400, 'invalid_reaction', 'Choose one emoji, or remove the current reaction.');
  }
  return value;
}
