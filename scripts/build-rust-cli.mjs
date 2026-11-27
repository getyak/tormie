import { execFile } from 'node:child_process';
import { access, readFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const root = fileURLToPath(new URL('../', import.meta.url));
const exec = promisify(execFile);
const manifest = join(root, 'packages/cli-rs/Cargo.toml');

export async function verifyRustCli(binary) {
  if (!isAbsolute(binary)) throw Error('TORMIE_RUST_CLI_BIN must be absolute.');
  await access(binary, constants.X_OK);
  const version = (await readFile(manifest, 'utf8')).match(/^version = "([^"]+)"\r?$/m)?.[1];
  const options = {timeout: 5000, maxBuffer: 16 * 1024, env: {}};
  const {stdout} = await exec(binary, ['--version'], options);
  const {stdout:diagnostics} = await exec(binary, ['doctor', '--json'], options);
  const {engine, version:built} = JSON.parse(diagnostics);
  if (!version || stdout.trim() !== `tormie ${version}` || engine !== 'rust' || built !== version) {
    throw Error('The CLI executable does not match the Rust candidate version.');
  }
  return binary;
}

export async function buildRustCli() {
  const configured = process.env.TORMIE_RUST_CLI_BIN;
  if (configured) {
    return verifyRustCli(configured);
  }
  const target = resolve(process.env.CARGO_TARGET_DIR ?? join(root, 'packages/cli-rs/target'));
  await exec(process.env.CARGO ?? 'cargo', [
    'build', '--locked', '--release', '--manifest-path', manifest,
    '--target-dir', target,
  ], { cwd: root, timeout: 600_000, maxBuffer: 1024 * 1024 });
  return verifyRustCli(join(target, 'release', process.platform === 'win32' ? 'tormie-native.exe' : 'tormie-native'));
}
