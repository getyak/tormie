import test from 'node:test';import assert from 'node:assert/strict';import {mkdtempSync,writeFileSync,chmodSync,rmSync} from 'node:fs';import {tmpdir} from 'node:os';import {join} from 'node:path';import {SessionVault} from '../session-vault.mjs';
test('a person can complete a system Keychain prompt after the former fifteen-second cutoff',{timeout:22000},async()=>{
 const root=mkdtempSync(join(tmpdir(),'tormie-keychain-wait-')),helper=join(root,'vault');try{writeFileSync(helper,'#!/usr/bin/env node\nprocess.stdin.resume();process.stdin.on("end",()=>setTimeout(()=>process.stdout.write(JSON.stringify({ok:true,value:{synthetic:true}})),16000));');chmodSync(helper,0o700);const v=await new SessionVault(helper,'synthetic.wait').read();assert.deepEqual(v,{synthetic:true});}finally{rmSync(root,{recursive:true,force:true});}
});

test('reads the full vault reply before parsing it', async () => {
  const root = mkdtempSync(join(tmpdir(), 'tormie-keychain-output-'));
  const helper = join(root, 'vault.cjs');
  try {
    writeFileSync(helper, `#!/usr/bin/env node
const { spawn } = require('node:child_process');
const { writeSync } = require('node:fs');

process.stdin.resume();
process.stdin.on('end', () => {
  writeSync(1, '{"ok":true,');
  spawn(process.execPath, ['-e', 'process.stdout.write(JSON.stringify({ value: "complete" }).slice(1))'], {
    stdio: ['ignore', 'inherit', 'inherit'],
  }).unref();
  process.exit(0);
});
`);
    chmodSync(helper, 0o700);
    assert.equal(await new SessionVault(helper, 'synthetic.output').read(), 'complete');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
