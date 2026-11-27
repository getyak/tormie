#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { buildRustCli } from './build-rust-cli.mjs';

try {
  const binary = await buildRustCli();
  const child = spawn(binary, process.argv.slice(2), { stdio: 'inherit' });
  child.once('error', () => {
    process.stderr.write('Unable to start the Rust Tormie CLI.\n');
    process.exitCode = 1;
  });
  child.once('exit', (code, signal) => {
    if (signal && process.platform !== 'win32') process.kill(process.pid, signal);
    else process.exitCode = code ?? 1;
  });
} catch {
  process.stderr.write('Build the Rust Tormie CLI with Cargo or set TORMIE_RUST_CLI_BIN to a built executable.\n');
  process.exitCode = 1;
}
