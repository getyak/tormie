import {spawnSync} from 'node:child_process';
import {runDesktop} from './eval-desktop-reliability.mjs';

// Collect all reports even when a case fails. Only the full host suite
// is eligible here. A phone's storage results are a separate acceptance.
const desktop = await runDesktop();
const parity = await runDesktop({nativeParity:true});
const native = spawnSync('python3', ['apps/ios/Tests/reliability_eval.py'], {
  stdio:['ignore','pipe','inherit'], encoding:'utf8',
});
let ios;
try {
  ios = JSON.parse(native.stdout);
} catch {
  ios = {complete:false, pass:false, error:native.error?.code ?? 'missing_report'};
}
const complete = desktop.complete && parity.complete && ios?.complete === true;
const pass = complete && desktop.pass && parity.pass && native.status === 0 && ios?.pass === true;
console.log(JSON.stringify({schema:1, synthetic:true, complete, pass, desktop, parity, ios}, null, 2));
if (!pass) process.exitCode = 1;
