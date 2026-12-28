#!/usr/bin/env node
import manifest from './package.json' with {type: 'json'};
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const target = `${process.platform}-${process.arch}`;
const filename = process.platform === 'win32' ? 'tormie.exe' : 'tormie';
const binary = fileURLToPath(new URL(`./bin/${target}/${filename}`, import.meta.url));
const mcp = fileURLToPath(new URL('./mcp.mjs', import.meta.url));
const entry = fileURLToPath(import.meta.url);
const args = process.argv.slice(2);
const token = process.env.TORMIE_TOKEN !== undefined || args.includes('--token-stdin');
const inherited = process.env.TORMIE_API_URL;
const deliberateOrigin = args.some((arg, index) =>
  arg === '--base-url' && Boolean(args[index + 1]) || arg.startsWith('--base-url='));
const command = args[0] === '--json' ? args[1] : args[0];
const offline = command === undefined
  || ['help', 'schema', 'version', 'update', 'doctor', 'mcp', 'setup', '--version', '-V', '--help', '-h'].includes(command);
const passwordLogin = args.includes('auth') && args.includes('login')
  && args.some(arg => arg === '--email' || arg.startsWith('--email='));
if (passwordLogin && !deliberateOrigin && !offline) {
  process.stderr.write(`${JSON.stringify({error: {
    code: 'origin_required',
    next_action: 'Pass --base-url with the service that should receive the password.',
  }})}\n`);
  process.exit(2);
}
if (!offline && token && inherited !== undefined && inherited !== 'https://api.tormie.com' && !deliberateOrigin) {
  process.stderr.write(`${JSON.stringify({error: {
    code: 'unsupported_origin',
    next_action: 'Clear TORMIE_API_URL for production, or pass --base-url explicitly for the intended private service.',
  }})}\n`);
  process.exit(2);
}
const official = inherited === undefined && token && !deliberateOrigin;
const child = spawn(binary, args, {
  env: { ...process.env, ...(official ? { TORMIE_API_URL: 'https://api.tormie.com' } : {}),
    TORMIE_PACKAGED_VERSION: manifest.version, TORMIE_PACKAGED_MCP: mcp, TORMIE_PACKAGED_NODE: process.execPath, TORMIE_PACKAGED_ENTRY: entry },
  stdio: 'inherit',
});
child.once('error', () => {
  process.stderr.write(`${JSON.stringify({ error: {
    code: 'native_binary_unavailable',
    next_action: `Install a Tormie package containing the Rust executable for ${target}.`,
  } })}\n`);
  process.exitCode = 1;
});
child.once('exit', (code, signal) => {
  if (signal && process.platform !== 'win32') process.kill(process.pid, signal);
  else process.exitCode = code ?? 1;
});
