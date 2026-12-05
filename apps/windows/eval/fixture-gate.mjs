import { appendFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// The fixture ledger is the machine-readable receipt channel. It lives under
// the private data root: an append-only event log plus a counters file.
export function createLedger({ root }) {
  const eventsPath = join(root, 'events.jsonl');
  const countersPath = join(root, 'counters.json');
  const counters = {};
  const events = [];
  let sequence = 0;

  const realm = name => {
    counters[name] ||= { model_admissions: 0, model_receipts: 0, asr_admissions: 0, asr_receipts: 0, blocked_external_calls: 0 };
    return counters[name];
  };

  function writeCounters() {
    writeFileSync(countersPath, JSON.stringify({ updated_at: new Date().toISOString(), realms: counters }, null, 2) + '\n', { mode: 0o600 });
  }

  function append(event) {
    const entry = { seq: ++sequence, at: new Date().toISOString(), ...event };
    events.push(entry);
    if (events.length > 2000) events.splice(0, 1000);
    appendFileSync(eventsPath, JSON.stringify(entry) + '\n', { mode: 0o600 });
    return entry;
  }

  function count(name, key, detail = {}) {
    const target = realm(name);
    target[key] = (target[key] || 0) + 1;
    writeCounters();
    append({ type: 'provider_' + key, realm: name, ...detail });
    return target[key];
  }

  function reset() {
    for (const name of Object.keys(counters)) {
      counters[name] = { model_admissions: 0, model_receipts: 0, asr_admissions: 0, asr_receipts: 0, blocked_external_calls: 0 };
    }
    writeCounters();
    append({ type: 'counters_reset' });
  }

  realm('primary');
  writeCounters();
  return { counters, eventsPath, countersPath, append, count, reset, realm, since: (from = 0, limit = 200) => events.filter(entry => entry.seq > from).slice(0, limit) };
}

// A model hold keeps the provider call pending after the service admitted it.
// The service has already created the run, so a harness can cancel that run, or
// kill the client, while the model is still answering. Nothing about the
// service changes: the call is simply not answered until it is released.
export function createModelGate({ ledger, realm }) {
  let armed = 0;
  const waiting = [];

  return {
    arm(count = 1) {
      armed += Math.max(1, Number(count) || 1);
      ledger.append({ type: 'model_hold_armed', realm, armed });
      return { armed };
    },
    async wait() {
      if (armed <= 0) return false;
      armed -= 1;
      const entry = { id: 'model-' + (waiting.length + 1) + '-' + Date.now(), held_at: new Date().toISOString(), resolve: null };
      waiting.push(entry);
      ledger.append({ type: 'model_call_held', realm, id: entry.id });
      await new Promise(resolve => { entry.resolve = resolve; });
      ledger.append({ type: 'model_call_released', realm, id: entry.id });
      return true;
    },
    release() {
      const pending = waiting.filter(entry => typeof entry.resolve === 'function');
      for (const entry of pending) {
        const resolve = entry.resolve;
        entry.resolve = null;
        resolve();
      }
      ledger.append({ type: 'control_model_release', realm, released: pending.map(entry => entry.id) });
      return pending.map(entry => entry.id);
    },
    state() {
      return {
        armed,
        waiting: waiting.filter(entry => typeof entry.resolve === 'function').map(entry => ({ id: entry.id, held_at: entry.held_at })),
      };
    },
  };
}

// Rules select the requests a harness wants to hold or to lose. A rule is
// consumed once it matches, so each fault variant needs one explicit arm.
function matches(rule, method, path) {
  if (rule.method && rule.method.toUpperCase() !== method.toUpperCase()) return false;
  if (rule.path && rule.path !== path) return false;
  if (rule.path_prefix && !path.startsWith(rule.path_prefix)) return false;
  if (!rule.path && !rule.path_prefix) return false;
  return true;
}

// The gate wraps the real application handler. It never changes what the
// service does: a held request is simply not dispatched yet, and a dropped
// response is discarded only after the service produced it.
export function createGate({ application = null, ledger }) {
  let target = application;
  const held = [];
  const holdRules = [];
  const dropRules = [];
  let cut = false;

  function takeRule(rules, method, path) {
    const index = rules.findIndex(rule => rule.remaining > 0 && matches(rule, method, path));
    if (index < 0) return false;
    rules[index].remaining -= 1;
    return true;
  }

  function arm(list, rule) {
    const entry = {
      id: 'rule-' + (list.length + 1) + '-' + Date.now(),
      method: rule.method ? String(rule.method).toUpperCase() : null,
      path: rule.path || null,
      path_prefix: rule.path_prefix || null,
      count: Math.max(1, Number(rule.count) || 1),
      remaining: Math.max(1, Number(rule.count) || 1),
      armed_at: new Date().toISOString(),
    };
    list.push(entry);
    ledger.append({ type: 'control_armed', kind: list === holdRules ? 'hold' : 'drop', rule: entry });
    return entry;
  }

  function dropResponse(request, response) {
    const originalEnd = response.end;
    const originalWriteHead = response.writeHead;
    let status = 200;
    let bytes = 0;
    response.writeHead = function (code) {
      status = code;
      return response;
    };
    response.end = function (chunk) {
      bytes = typeof chunk === 'string' ? Buffer.byteLength(chunk) : chunk?.length || 0;
      response.end = originalEnd;
      response.writeHead = originalWriteHead;
      // The service finished its durable work and produced this response. The
      // response is discarded here, so the client sees a lost acknowledgement.
      const path = (request.url || '').split('?')[0];
      ledger.append({ type: 'response_dropped', method: request.method, path, url: request.url, status, response_bytes: bytes, committed: true });
      request.socket.on('error', () => {});
      response.on('error', () => {});
      request.socket.destroy();
      return response;
    };
  }

  function dispatch(request, response) {
    const path = (request.url || '').split('?')[0];
    ledger.append({ type: 'request_accepted', method: request.method, path, url: request.url });
    if (dropRules.length && takeRule(dropRules, request.method, path)) dropResponse(request, response);
    const originalEnd = response.end;
    const originalWriteHead = response.writeHead;
    let status = 200;
    response.writeHead = function (code) {
      status = code;
      return originalWriteHead.call(response, code, ...Array.prototype.slice.call(arguments, 1));
    };
    response.end = function (chunk, encoding, callback) {
      const size = typeof chunk === 'string' ? Buffer.byteLength(chunk) : chunk?.length || 0;
      ledger.append({ type: 'response_committed', method: request.method, path, url: request.url, status, response_bytes: size });
      response.end = originalEnd;
      response.writeHead = originalWriteHead;
      return originalEnd.call(response, chunk, encoding, callback);
    };
    return target.handle(request, response);
  }

  async function handle(request, response) {
    const path = (request.url || '').split('?')[0];
    if (cut) {
      ledger.append({ type: 'connection_refused', method: request.method, path });
      request.socket.on('error', () => {});
      request.socket.destroy();
      return;
    }
    if (holdRules.length && takeRule(holdRules, request.method, path)) {
      const entry = { id: 'hold-' + (held.length + 1) + '-' + Date.now(), method: request.method, path, held_at: new Date().toISOString(), released: false };
      held.push(entry);
      ledger.append({ type: 'request_held', ...entry });
      entry.wait = new Promise(resolve => { entry.resolve = resolve; });
      await entry.wait;
      entry.released = true;
      ledger.append({ type: 'request_released', id: entry.id, method: entry.method, path: entry.path });
      return dispatch(request, response);
    }
    return dispatch(request, response);
  }

  function release(id) {
    const pending = held.filter(entry => !entry.released && (!id || entry.id === id));
    for (const entry of pending) {
      entry.released = true;
      entry.resolve?.();
    }
    ledger.append({ type: 'control_release', id: id || null, released: pending.map(entry => entry.id) });
    return pending.map(entry => entry.id);
  }

  function setCut(value) {
    cut = Boolean(value);
    ledger.append({ type: value ? 'connection_cut' : 'connection_restored' });
    return cut;
  }

  return {
    handle,
    setApplication: application => { target = application; },
    armHold: rule => arm(holdRules, rule),
    armDrop: rule => arm(dropRules, rule),
    release,
    setCut,
    isCut: () => cut,
    held: () => held.map(entry => ({ id: entry.id, method: entry.method, path: entry.path, held_at: entry.held_at, released: entry.released })),
    rules: () => ({ hold: holdRules, drop: dropRules }),
    resetRules() {
      holdRules.length = 0;
      dropRules.length = 0;
    },
  };
}
