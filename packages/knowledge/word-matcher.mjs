import { readFileSync } from 'node:fs';

const encoder = new TextEncoder();
let module;

// Han phrases may overlap. Frame Latin tokens so "art" never matches "cart".
const frame = part => /^\p{Script=Han}/u.test(part) ? part : '\x02' + part + '\x03';
export function compileWords(terms) {
  const patterns = [...new Set(terms)];
  if (!patterns.length) return () => new Map();
  module ??= new WebAssembly.Module(readFileSync(new URL('./word-matcher.wasm', import.meta.url)));
  const wasm = new WebAssembly.Instance(module).exports;
  function send(value) {
    const bytes = encoder.encode(value);
    const offset = wasm.input(bytes.length);
    new Uint8Array(wasm.memory.buffer, offset, bytes.length).set(bytes);
    return () => new Uint8Array(wasm.memory.buffer, offset, bytes.length).fill(0);
  }
  send(patterns.map(frame).join('\n'));
  if (wasm.compile() !== patterns.length) throw new Error('Word matcher could not compile the dictionary.');
  return parts => {
    const clear = send(parts.map(frame).join('\n'));
    const size = wasm.scan();
    clear();
    const pairs = new Uint32Array(wasm.memory.buffer, wasm.result(), 2 * size);
    const counts = new Map();
    for (let i = 0; i < size; i++) counts.set(patterns[pairs[i]], pairs[i + size]);
    return counts;
  };
}
