import { mkdirSync, readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { fail } from './store.mjs';

// One run scheduler per local data directory. A second process must not reset
// the first process's active leases before discovering its port is occupied.
export function acquireInstance(directory) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const file = join(directory, '.service-lock'); const cleaner = file + '.recovery';
  const owner = { pid: process.pid, nonce: randomUUID() };
  const occupied = () => fail(503, 'service_already_running', 'Another Tormie service owns this data directory.');
  const write = () => writeFileSync(file, JSON.stringify(owner), { flag: 'wx', mode: 0o600 });
  const alive = value => {
    if (!Number.isInteger(value.pid) || value.pid < 1 || typeof value.nonce !== 'string') occupied();
    try { process.kill(value.pid, 0); return true; } catch (error) { if (error.code !== 'ESRCH') return true; return false; }
  };
  try { write(); } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    let previous; try { previous = JSON.parse(readFileSync(file, 'utf8')); } catch { occupied(); }
    if (alive(previous)) occupied();
    try { writeFileSync(cleaner, owner.nonce, { flag: 'wx', mode: 0o600 }); } catch { occupied(); }
    try {
      const latest = JSON.parse(readFileSync(file, 'utf8'));
      if (alive(latest)) occupied();
      unlinkSync(file);
      try { write(); } catch (error) { if (error.code === 'EEXIST') occupied(); throw error; }
    } finally { try { if (readFileSync(cleaner, 'utf8') === owner.nonce) unlinkSync(cleaner); } catch {} }
  }
  return () => { try { if (JSON.parse(readFileSync(file, 'utf8')).nonce === owner.nonce) unlinkSync(file); } catch {} };
}
