// Trusted disposable helper. Guest code ONLY runs in QuickJS WebAssembly.
import { newQuickJSWASMModule, newVariant, RELEASE_SYNC } from 'quickjs-emscripten';
import { createNoteEvalSerializer } from './note-eval.mjs';

process.once('message', async ({ code, input, limits }) => {
  let runtime;
  let context;
  let interrupted = false;
  let reply = { ok: false, code: 'eval_unavailable' };
  try {
    // Fresh module and linear memory per request; no shared contexts or WASI.
    const memory = new WebAssembly.Memory({ initial: 256, maximum: 512 });
    const engine = await newQuickJSWASMModule(newVariant(RELEASE_SYNC, { wasmMemory: memory }));
    runtime = engine.newRuntime();
    runtime.setMemoryLimit(limits.memoryLimitBytes);
    runtime.setMaxStackSize(limits.maxStackBytes);
    runtime.removeModuleLoader();
    const start = process.cpuUsage();
    let interrupts = 0;
    runtime.setInterruptHandler(() => {
      const used = process.cpuUsage(start);
      interrupted ||= ++interrupts > limits.maxInterrupts || (used.user + used.system) / 1000 >= limits.cpuTimeMs;
      return interrupted;
    });
    context = runtime.newContext();
    // Capture all trusted operations before executing arbitrary guest code.
    // A Function constructed inside QuickJS has guest globals, not this closure.
    const bootstrap = context.evalCode(`(() => {
      const serialize = (${createNoteEvalSerializer.toString()})();
      const parse = JSON.parse;
      const NativeFunction = Function;
      const freeze = Object.freeze;
      const keys = Object.keys;
      const define = Object.defineProperty;
      function immutable(value) {
        if (value && typeof value === 'object') {
          const names=keys(value);
          for(let i=0;i<names.length;i++) immutable(value[names[i]]);
          freeze(value);
        }
        return value;
      }
      // No ambient time or randomness; date strings remain ordinary data.
      for (const name of ['Date','performance','crypto','WeakRef','FinalizationRegistry']) define(globalThis,name,{value:undefined,writable:false,configurable:false});
      define(Math,'random',{value:undefined,writable:false,configurable:false});
      return (code, input, maxOutput) => {
        const notes=immutable(parse(input));
        const run=new NativeFunction('notes', '"use strict";\\n' + code);
        return serialize(run(notes),maxOutput);
      };
    })()`, 'tormie-eval-bootstrap.js', { type: 'global' });
    if (bootstrap.error) { bootstrap.error.dispose(); throw interrupted ? 'eval_cpu_limit' : 'eval_unavailable'; }
    const runner = bootstrap.value;
    const args = [context.newString(code), context.newString(input), context.newNumber(limits.maxOutputBytes)];
    try {
      const evaluation = context.callFunction(runner, context.undefined, ...args);
      if (evaluation.error) {
        try {
          if (interrupted) throw 'eval_cpu_limit';
          // Inspect only primitive strings and the native error's own message;
          // never dump guest objects (which could invoke hostile serialization).
          if (context.typeof(evaluation.error) === 'string') {
            const value = context.getString(evaluation.error);
            if (value === 'eval_invalid_result' || value === 'eval_output_limit') throw value;
          }
          const message = context.getProp(evaluation.error, 'message');
          try {
            const text = context.typeof(message) === 'string' ? context.getString(message) : '';
            if (text === 'out of memory') throw 'eval_memory_limit';
            if (text === 'stack overflow') throw 'eval_stack_limit';
          } finally { message.dispose(); }
          throw 'eval_execution_failed';
        } finally { evaluation.error.dispose(); }
      }
      try {
        if (interrupted) throw 'eval_cpu_limit';
        reply = { ok: true, json: context.getString(evaluation.value) };
      } finally { evaluation.value.dispose(); }
    } finally { for (const arg of args) arg.dispose(); runner.dispose(); }
  } catch (error) {
    reply = { ok: false, code: typeof error === 'string' && error.startsWith('eval_') ? error : 'eval_execution_failed' };
  } finally {
    try { context?.dispose(); runtime?.dispose(); } catch { /* process is discarded */ }
  }
  process.send?.(reply, () => process.exit(0));
});
