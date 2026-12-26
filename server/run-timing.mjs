// Monotonic offsets from execution start. Only numbers and fixed stage names
// leave this object. Polls run on the same event loop as the worker bridge.
export class RunTiming {
  constructor(metrics) {
    this.start = performance.now();
    this.stages = metrics.stages_ms = {};
    this.checks = metrics.source_checks = {};
    this.phase = 'prepare';
  }
  mark(name) {
    this.stages[name] = Math.round(performance.now() - this.start);
  }
  first(name) {
    if (this.stages[name] === undefined) this.mark(name);
  }
  check(fn) {
    const bucket = this.checks[this.phase] ??= {count:0, ms:0};
    const began = performance.now();
    try { return fn(); }
    finally {
      bucket.count++;
      bucket.ms = Math.round((bucket.ms + performance.now() - began) * 100) / 100;
    }
  }
  during(phase, fn) {
    const previous = this.phase;
    this.phase = phase;
    try { return fn(); }
    finally { this.phase = previous; }
  }
}
