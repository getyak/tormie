import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const MAX_ACTIVE_EVALUATIONS = 2;
let activeEvaluations = 0;

// Hard ceilings. A caller may reduce these budgets, never enlarge them.
export const NOTE_EVAL_LIMITS = Object.freeze({
  maxCodeBytes: 16 * 1024,
  maxInputBytes: 1024 * 1024,
  maxNotes: 1000,
  maxOutputBytes: 64 * 1024,
  cpuTimeMs: 250,
  timeoutMs: 2000,
  memoryLimitBytes: 16 * 1024 * 1024,
  maxStackBytes: 256 * 1024,
  maxInterrupts: 10000,
});

const messages = Object.freeze({
  eval_invalid_input: 'Evaluation requires JSON note snapshots and a nonempty code body.',
  eval_invalid_limits: 'Evaluation limits must be positive integers within the service ceilings.',
  eval_input_limit: 'The supplied note batch exceeds the evaluation input budget.',
  eval_code_limit: 'The code exceeds the evaluation source budget.',
  eval_output_limit: 'The derived result exceeds the evaluation output budget.',
  eval_cpu_limit: 'The calculation exceeded its CPU or instruction budget.',
  eval_timeout: 'The calculation exceeded its total wall time budget.',
  eval_memory_limit: 'The calculation exceeded its engine memory budget.',
  eval_stack_limit: 'The calculation exceeded its engine stack budget.',
  eval_invalid_result: 'Return synchronous JSON data without unsupported values, accessors or cycles.',
  eval_execution_failed: 'The calculation failed in the contained engine.',
  eval_cancelled: 'The calculation was cancelled.',
  eval_unavailable: 'The contained calculation runtime could not complete the request.',
  eval_busy: 'Two calculations are already active. Try again after one finishes.',
});

function failure(code) {
  return Object.assign(new Error(messages[code]), { code, status: code === 'eval_cancelled' ? 499 : code === 'eval_busy' ? 429 : 400 });
}

/**
 * Also instantiated INSIDE QuickJS, before guest code runs. It captures primordials,
 * inspects data descriptors and builds bounded JSON without invoking user toJSON/getters.
 * No guest object or guest-defined function crosses the engine/host boundary.
 */
export function createNoteEvalSerializer() {
  const ownKeys = Reflect.ownKeys;
  const descriptor = Object.getOwnPropertyDescriptor;
  const create = Object.create;
  const hasOwn = Object.hasOwn;
  const prototype = Object.getPrototypeOf;
  const objectPrototype = Object.prototype;
  const arrayPrototype = Array.prototype;
  const isArray = Array.isArray;
  const finite = Number.isFinite;
  const stringify = JSON.stringify;
  const asString = String;
  const join = Function.prototype.call.bind(Array.prototype.join);
  const sort = Function.prototype.call.bind(Array.prototype.sort);
  const charCode = Function.prototype.call.bind(String.prototype.charCodeAt);
  const setHas = Function.prototype.call.bind(Set.prototype.has);
  const setAdd = Function.prototype.call.bind(Set.prototype.add);
  const setDelete = Function.prototype.call.bind(Set.prototype.delete);
  const NativeSet = Set;
  return function serialize(root, maxBytes, maxDepth = 32, maxNodes = 20000) {
    const active = new NativeSet();
    const pieces = create(null);
    pieces.length = 0;
    let bytes = 0;
    let nodes = 0;
    const invalid = () => { throw 'eval_invalid_result'; };
    function append(text) {
      for (let i = 0; i < text.length; i++) {
        const c = charCode(text, i);
        if (c < 128) bytes++;
        else if (c < 2048) bytes += 2;
        else if (c >= 0xd800 && c <= 0xdbff && i + 1 < text.length && charCode(text, i + 1) >= 0xdc00 && charCode(text, i + 1) <= 0xdfff) { bytes += 4; i++; }
        else bytes += 3;
        if (bytes > maxBytes) throw 'eval_output_limit';
      }
      pieces[pieces.length++] = text;
    }
    function visit(value, depth) {
      if (++nodes > maxNodes || depth > maxDepth) invalid();
      if (value === null) { append('null'); return; }
      if (typeof value === 'string') { append(stringify(value)); return; }
      if (typeof value === 'boolean') { append(value ? 'true' : 'false'); return; }
      if (typeof value === 'number') { if (!finite(value)) invalid(); append(asString(value)); return; }
      if (typeof value !== 'object' || setHas(active, value)) invalid();
      const array = isArray(value);
      const proto = prototype(value);
      if (array ? proto !== arrayPrototype : proto !== objectPrototype && proto !== null) invalid();
      setAdd(active, value);
      const keys = ownKeys(value);
      if (array) {
        const length = descriptor(value, 'length').value;
        if (keys.length !== length + 1 || length > maxNodes) invalid();
        append('[');
        for (let i = 0; i < length; i++) {
          const item = descriptor(value, asString(i));
          if (!item || !hasOwn(item, 'value') || !item.enumerable) invalid();
          if (i) append(',');
          visit(item.value, depth + 1);
        }
        append(']');
      } else {
        // Sorting also rejects symbols before a comparator could coerce them.
        for (let i = 0; i < keys.length; i++) if (typeof keys[i] !== 'string') invalid();
        sort(keys);
        append('{');
        for (let i = 0; i < keys.length; i++) {
          const item = descriptor(value, keys[i]);
          if (!item || !hasOwn(item, 'value') || !item.enumerable) invalid();
          if (i) append(',');
          append(stringify(keys[i])); append(':');
          visit(item.value, depth + 1);
        }
        append('}');
      }
      setDelete(active, value);
    }
    visit(root, 0);
    return join(pieces, '');
  };
}

const serializeInput = createNoteEvalSerializer();

/**
 * Run a synchronous JavaScript FUNCTION BODY (`return ...`) in fresh QuickJS WASM
 * in a disposable helper process. `notes` is an immutable JSON snapshot batch.
 * Coverage counts supplied snapshots only; no claim is made that code read each
 * snapshot, or that the batch covers the library. Authority belongs to CardTools.
 */
export async function evaluateNotes({ code, notes, signal, ...overrides } = {}) {
  if (signal?.aborted) throw failure('eval_cancelled');
  if (typeof code !== 'string' || !code.trim() || !Array.isArray(notes)) throw failure('eval_invalid_input');
  const limits = { ...NOTE_EVAL_LIMITS };
  for (const key of Object.keys(limits)) {
    if (overrides[key] === undefined) continue;
    const value = overrides[key];
    if (!Number.isSafeInteger(value) || value < 1 || value > limits[key]) throw failure('eval_invalid_limits');
    limits[key] = value;
  }
  if (limits.memoryLimitBytes < 1024 * 1024 || limits.maxStackBytes < 32 * 1024) throw failure('eval_invalid_limits');
  if (Buffer.byteLength(code, 'utf8') > limits.maxCodeBytes) throw failure('eval_code_limit');
  if (notes.length > limits.maxNotes) throw failure('eval_input_limit');
  let input;
  try { input = serializeInput(notes, limits.maxInputBytes); }
  catch (error) { throw failure(error === 'eval_output_limit' ? 'eval_input_limit' : 'eval_invalid_input'); }
  const count = notes.length;
  // One admission counter for this service process; no waiting queue.
  if (activeEvaluations >= MAX_ACTIVE_EVALUATIONS) throw failure('eval_busy');
  activeEvaluations++;
  let exited = null;

  // No inherited secrets, NODE_OPTIONS, preload hooks or service credentials.
  // The helper has no host callbacks registered in QuickJS. Only bounded JSON
  // strings enter the guest; only bounded serialized JSON leaves it via IPC.
  try { return await new Promise((resolve, reject) => {
    let child;
    try { child = fork(fileURLToPath(new URL('./note-eval-runtime.mjs', import.meta.url)), [], {
      env: {},
      execArgv: ['--max-old-space-size=64', '--disable-proto=throw'],
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
      serialization: 'json',
      cwd: fileURLToPath(new URL('../', import.meta.url)),
    }); } catch { reject(failure('eval_unavailable')); return; }
    exited = new Promise(done => {
      child.once('exit', done);
      child.once('error', () => { if (!child.pid) done(); });
    });
    let settled = false;
    const timer = setTimeout(() => finish('eval_timeout'), limits.timeoutMs);
    const abort = () => finish('eval_cancelled');
    function finish(errorCode, result) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      // Always dispose the process, including after successful execution.
      child.kill('SIGKILL');
      if (errorCode) reject(failure(errorCode));
      else resolve({ result, coverage: { scope: 'supplied_snapshot', input: count, processed: count, excluded: 0, complete: true, reads_tracked: false }, limits });
    }
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) { abort(); return; }
    child.once('error', () => finish('eval_unavailable'));
    child.once('exit', () => finish('eval_unavailable'));
    child.once('message', message => {
      if (signal?.aborted) { abort(); return; }
      if (!message || message.ok !== true) { finish(Object.hasOwn(messages, message?.code) ? message.code : 'eval_unavailable'); return; }
      if (typeof message.json !== 'string' || Buffer.byteLength(message.json, 'utf8') > limits.maxOutputBytes) { finish('eval_output_limit'); return; }
      try { finish(null, JSON.parse(message.json)); } catch { finish('eval_invalid_result'); }
    });
    child.send({ code, input, limits }, error => { if (error) finish('eval_unavailable'); });
  }); } finally {
    // Keep the slot until the helper has actually exited after SIGKILL. Rapid
    // abort/retry calls cannot admit replacements while old helpers still live.
    if (exited) await exited;
    activeEvaluations--;
  }
}
