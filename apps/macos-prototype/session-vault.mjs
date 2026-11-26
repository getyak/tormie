import {createHash} from 'node:crypto';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';

export class SessionVault {
  constructor(executable, origin, {namespace} = {}) { if(namespace!==undefined&&!/^[a-zA-Z0-9_-]{1,80}$/.test(namespace))throw new Error('Use a bounded session namespace.');this.executable = executable; this.service = 'com.cubxxw.tormie.pi-prototype.session.' + origin + (namespace?'.profile.'+createHash('sha256').update(namespace).digest('hex'):''); }
  operation(action, value) {
    if (!this.executable || !existsSync(this.executable)) return Promise.reject(new Error('The secure session helper is unavailable. Open the rebuilt Mac app.'));
    return new Promise((resolve, reject) => {
      const child = spawn(this.executable, [], { stdio: ['pipe', 'pipe', 'pipe'] }); let output = ''; let ended = false;
      // System consent can require time to read and enter a Mac login password.
      const timer = setTimeout(() => { ended = true; child.kill('SIGTERM'); reject(new Error('The system Keychain did not respond. Retry when you are ready.')); }, 120000);
      child.stdout.setEncoding('utf8'); child.stdout.on('data', chunk => { output += chunk; if (output.length > 128 * 1024) child.kill('SIGTERM'); });
      child.stderr.on('data', () => {});
      child.stdin.on('error', () => {});
      child.on('error', () => { clearTimeout(timer); ended = true; reject(new Error('The secure session helper could not start.')); });
      // The helper can exit before Node has read the complete stdout reply.
      child.on('close', code => {
        clearTimeout(timer); if (ended) return;
        if (code !== 0) { reject(new Error('The session could not be saved in the system Keychain.')); return; }
        try { const result = JSON.parse(output); result.ok ? resolve(result.value ?? null) : reject(new Error('The system Keychain could not complete this request.')); } catch { reject(new Error('The system Keychain returned an unreadable result.')); }
      });
      child.stdin.end(JSON.stringify({ action, service: this.service, value }));
    });
  }
  read() { return this.operation('read'); }
  save(session) { return this.operation('save', session); }
  clear() { return this.operation('clear'); }
}
