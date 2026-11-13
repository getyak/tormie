import { spawn, execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, delimiter } from 'node:path';
import { homedir } from 'node:os';
import { randomUUID } from 'node:crypto';

// Loading a selected tool extension can take longer than an ordinary RPC on a
// busy Mac. Keep initialization bounded without changing command/model budgets.
export const PI_INITIALIZATION_TIMEOUT_MS = 90000;

export function findPi() {
  const candidates = [process.env.TORMIE_PI_BIN, ...String(process.env.PATH || '').split(delimiter).map(dir => join(dir, 'pi')), join(homedir(), '.local/bin/pi'), '/opt/homebrew/bin/pi'];
  return candidates.find(path => path && existsSync(path)) || null;
}

export class PiRPC {
  constructor(executable, args, options = {}) {
    this.pending = new Map(); this.closed = false; this.buffer = ''; this.listeners = new Set();
    this.child = spawn(executable, args, { ...options, stdio: ['pipe', 'pipe', 'pipe'] });
    this.child.stdout.setEncoding('utf8');
    this.child.stdout.on('data', text => {
      this.buffer += text;
      if (this.buffer.length > 16 * 1024 * 1024) { this.close(); return; }
      let line;
      while ((line = this.buffer.indexOf('\n')) >= 0) {
        const value = this.buffer.slice(0, line).replace(/\r$/, ''); this.buffer = this.buffer.slice(line + 1);
        let event; try { event = JSON.parse(value); } catch { continue; }
        if (event.type === 'response') {
          const pending = this.pending.get(event.id);
          if (pending) { clearTimeout(pending.timer); this.pending.delete(event.id); event.success ? pending.resolve(event.data) : pending.reject(new Error(event.error || 'Pi rejected this request.')); }
        }
        for (const listener of this.listeners) listener(event);
      }
    });
    // Diagnostics may contain provider or local configuration details; do not publish them.
    this.child.stderr.on('data', () => {});
    this.child.on('error', () => this.finish());
    this.child.on('exit', () => this.finish());
  }
  finish() {
    if (this.closed) return; this.closed = true;
    for (const pending of this.pending.values()) { clearTimeout(pending.timer); pending.reject(new Error('Pi stopped before confirming the request.')); }
    this.pending.clear();
    for (const listener of this.listeners) listener({ type: 'process_exit' });
  }
  on(listener) { this.listeners.add(listener); return () => this.listeners.delete(listener); }
  command(type, data = {}, timeout = 25000) {
    if (this.closed) return Promise.reject(new Error('Pi is not connected.'));
    const id = randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error('Pi did not confirm this request in time.')); }, timeout);
      this.pending.set(id, { resolve, reject, timer });
      this.child.stdin.write(JSON.stringify({ id, type, ...data }) + '\n', error => { if (error) { clearTimeout(timer); this.pending.delete(id); reject(error); } });
    });
  }
  close() {
    if (!this.closed) this.child.stdin.end();
    const timer = setTimeout(() => { if (!this.closed) this.child.kill('SIGTERM'); }, 3000); timer.unref();
  }
  async terminate() {
    if (this.closed) return;
    const exited = new Promise(resolve => { this.child.once('exit', resolve); this.child.once('error', resolve); });
    this.child.stdin.end();
    const term = setTimeout(() => { if (!this.closed) this.child.kill('SIGTERM'); }, 300);
    const kill = setTimeout(() => { if (!this.closed) this.child.kill('SIGKILL'); }, 1500);
    await exited; clearTimeout(term); clearTimeout(kill);
  }
}

export const isolatedArgs = ['--no-extensions', '--no-skills', '--no-prompt-templates', '--no-context-files', '--no-approve', '--no-themes', '--offline'];

export async function discoverPi(directory, executable = findPi()) {
  if (!executable) return { installed: false, connected: false, error: 'Pi was not found. Install Pi, then check again.' };
  let version = 'unknown';
  try { version = execFileSync(executable, ['--version'], { timeout: 10000, encoding: 'utf8' }).trim(); } catch { /* Still attempt RPC. */ }
  const rpc = new PiRPC(executable, ['--mode', 'rpc', '--no-session', '--no-tools', ...isolatedArgs], { cwd: directory, env: { ...process.env, PI_TELEMETRY: '0', PI_OFFLINE: '1' } });
  try {
    const state = await rpc.command('get_state', {}, 45000);
    const available = await rpc.command('get_available_models');
    const models = (available.models || []).map(model => ({ provider: model.provider, id: model.id, name: model.name || model.id }));
    return { installed: true, connected: true, executable, version, provider: state.model?.provider, model: state.model?.id, modelName: state.model?.name || state.model?.id, models, checkedAt: new Date().toISOString() };
  } catch {
    return { installed: true, connected: false, executable, version, error: 'Pi is installed but its connection check did not finish. Check Pi, then try again.' };
  } finally { rpc.close(); }
}
