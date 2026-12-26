// Run the production delivery/sync adapters plus isolated browser and service fixtures.
import {run} from 'node:test';
import {fileURLToPath} from 'node:url';

const required = [
  'MAC-01', 'MAC-02', 'MAC-03', 'MAC-04', 'DESK-01', 'DESK-02', 'DESK-03', 'DESK-04', 'DESK-05', 'WEB-01', 'WEB-02',
  'PRODUCT-14', 'SOURCE-01', 'NAV-01', 'PERMISSION-01', 'PERMISSION-02',
];
const selected = new Map([
  ['DESK-05 shared desktop mirror reads, searches and edits one note without extra writes across Chromium, WebKit and the Mac renderer', 'DESK-05'],
  ['Mac Chat actions stay open during navigation and preserve named drafts with notes', 'NAV-01'],
  ['Saved permissions loads on demand, revokes one rule at a time and handles a lost receipt', 'PERMISSION-01'],
  ['Settings restores a saved Chat permission to Ask every time without invoking the service', 'PERMISSION-02'],
]);
const parity = new Map([
  ['actual Swift ServiceClient shares exact originals, revisions, references and reactions with Web and Mac adapters', 'PARITY-01'],
  ['Web, Mac and actual Swift clients share one voice job and native transcript correction', 'PARITY-02'],
]);
const groups = [
  {files: [
    'tests/web/desktop-reliability.test.mjs',
    'apps/macos-prototype/tests/account-sync.test.mjs',
    'apps/macos-prototype/tests/trash-sync-barrier.test.mjs',
    'tests/web/desktop-delivery.test.mjs',
    'tests/web/desktop-mirror.test.mjs',
  ]},
  {files: [
    'tests/server/proactive.test.mjs', 'tests/web/conversation-layout.test.cjs',
    'tests/web/quiet-settings.test.cjs', 'tests/web/chat-tools-integration.test.cjs',
  ], testNamePatterns: ['^SOURCE-01 ', ...selected.keys()]},
];

export function evaluate(events, {nativeParity = false} = {}) {
  const names = nativeParity ? parity : selected;
  const expected = nativeParity ? [...parity.values()] : required;
  const ids = [], failed = [], skipped = [];
  let passed = 0;
  for (const {type, data} of events) {
    if (type === 'test:fail') { failed.push(data.name); continue; }
    if (type !== 'test:pass') continue;
    if (data.skip || data.todo) { skipped.push(data.name); continue; }
    passed++;
    const id = names.get(data.name) || /^([A-Z]+-\d+)\b/.exec(data.name)?.[1];
    if (id) ids.push(id);
  }
  const missingOrDuplicate = expected.filter(id => ids.filter(value => value === id).length !== 1);
  const unexpected = ids.filter(id => !expected.includes(id));
  const complete = !missingOrDuplicate.length && !unexpected.length && !skipped.length;
  const pass = complete && !failed.length;
  return {schema:1, platform:nativeParity ? 'Swift, Mac and Web adapters' : 'desktop and capture service', synthetic:true, complete, pass,
    passed, verified:pass ? ids.sort() : [], missingOrDuplicate, unexpected, failed, skipped};
}

export async function runDesktop({nativeParity = false} = {}) {
  const events = [];
  const suites = nativeParity ? [{files:['tests/integration/native-client-parity.test.mjs']}] : groups;
  for (const group of suites) {
    for await (const event of run({...group, concurrency:2})) {
      if (event.type === 'test:fail') console.error(event.data.name, event.data.details?.error);
      if (['test:pass','test:fail'].includes(event.type)) events.push(event);
    }
  }
  return evaluate(events, {nativeParity});
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const report = await runDesktop();
  console.log(JSON.stringify(report, null, 2));
  if (!report.pass) process.exitCode = 1;
}
