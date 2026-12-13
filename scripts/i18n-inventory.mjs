// Read-only inventory of candidate user-visible literals across every client and
// the service. It is a triage aid for the interface i18n design, not a gate:
// the counts are heuristic estimates that include prompts, fixtures and
// identifiers, so a human still decides what is interface copy.
//
// Usage: node scripts/i18n-inventory.mjs [--json] [--top N]
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const args = process.argv.slice(2);
const asJSON = args.includes('--json');
const topIndex = args.indexOf('--top');
const top = topIndex >= 0 ? Math.max(1, Number(args[topIndex + 1]) || 10) : 10;

const testPath = /(?:^|\/)(?:tests?|Tests|Tormie\.Windows\.Tests)(?:\/|$)|\.(?:test|spec)\.[a-z]+$|Tests\.swift$/;
const surfaces = [
  { name: 'web', directory: 'apps/web', extensions: ['.mjs', '.js', '.html', '.ts', '.tsx'] },
  { name: 'mac', directory: 'apps/macos-prototype', extensions: ['.mjs', '.html', '.swift'] },
  { name: 'ios', directory: 'apps/ios', extensions: ['.swift'] },
  { name: 'watch', directory: 'apps/watch', extensions: ['.swift'] },
  { name: 'windows', directory: 'apps/windows/src', extensions: ['.cs', '.xaml'] },
  { name: 'website', directory: 'apps/website', extensions: ['.js', '.mjs', '.html'] },
  { name: 'service', directory: 'server', extensions: ['.mjs'] },
  { name: 'packages', directory: 'packages', extensions: ['.mjs', '.rs'] },
];

const tests = [
  { name: 'tests', directory: 'tests', extensions: ['.mjs', '.cjs'] },
  { name: 'mac-tests', directory: 'apps/macos-prototype/tests', extensions: ['.mjs', '.swift'] },
  { name: 'ios-tests', directory: 'apps/ios/Tests', extensions: ['.swift'] },
  { name: 'watch-tests', directory: 'apps/watch/Tests', extensions: ['.swift'] },
  { name: 'website-tests', directory: 'apps/website/tests', extensions: ['.js', '.mjs'] },
  { name: 'windows-tests', directory: 'apps/windows/src/Tormie.Windows.Tests', extensions: ['.cs'] },
];

const literal = /'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\.)*`/g;
const cjk = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/u;
const sentence = /[A-Za-z]{2,}[ \t]+[A-Za-z]{2,}/;
const shortLabel = /^[A-Z][A-Za-z0-9]*(?:[ \t][A-Z][A-Za-z0-9]*){0,3}[.!?…]?$/;
const codeish = /^(?:https?:\/\/|\/|\.{1,2}\/|#|[a-z0-9_.-]+\/|[a-z0-9_]+(?:\.[a-z0-9_]+)+$)/i;
const importish = /^\s*(?:import|export)\b.*\bfrom\b|^\s*(?:const|let|var)\s+\w+\s*=\s*require\(/;

function trackedFiles(directory) {
  return execFileSync('git', ['ls-files', '-z', '--', directory], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    .split('\0').filter(Boolean);
}

function classify(body) {
  if ((!cjk.test(body) && body.length < 2) || body.length > 400) return null;
  if (codeish.test(body)) return null;
  if (cjk.test(body)) return 'cjk';
  if (sentence.test(body)) return 'sentence';
  if (shortLabel.test(body)) return 'label';
  return null;
}

function scan(surface) {
  const files = trackedFiles(surface.directory)
    .filter(file => surface.extensions.some(extension => file.endsWith(extension)))
    .filter(file => surface.name.endsWith('tests') || !testPath.test(file));
  const rows = [];
  let lines = 0;
  for (const file of files) {
    const text = readFileSync(resolve(root, file), 'utf8');
    const fileLines = text.split('\n');
    lines += fileLines.length;
    const counts = { cjk: 0, sentence: 0, label: 0 };
    for (const line of fileLines) {
      if (importish.test(line)) continue;
      for (const match of line.match(literal) || []) {
        const kind = classify(match.slice(1, -1).replace(/\$\{[^}]*\}/g, ' ').trim());
        if (kind) counts[kind]++;
      }
    }
    const total = counts.cjk + counts.sentence + counts.label;
    if (total) rows.push({ file, ...counts, total });
  }
  rows.sort((a, b) => b.total - a.total);
  const sum = rows.reduce((accumulator, row) => ({
    cjk: accumulator.cjk + row.cjk,
    sentence: accumulator.sentence + row.sentence,
    label: accumulator.label + row.label,
    total: accumulator.total + row.total,
  }), { cjk: 0, sentence: 0, label: 0, total: 0 });
  return { name: surface.name, directory: surface.directory, files: files.length, lines, ...sum, top: rows.slice(0, top) };
}

function serviceErrorCodes() {
  const files = trackedFiles('server').filter(file => file.endsWith('.mjs'));
  const codes = new Set();
  let sites = 0;
  for (const file of files) {
    const text = readFileSync(resolve(root, file), 'utf8');
    for (const match of text.matchAll(/fail\(\s*\d+\s*,\s*'([a-z0-9_]+)'/g)) { codes.add(match[1]); sites++; }
  }
  return { codes: codes.size, sites };
}

const product = surfaces.map(scan);
const suites = tests.map(scan);
const errors = serviceErrorCodes();
const report = { product, suites, serviceErrorCodes: errors };

if (asJSON) {
  console.log(JSON.stringify(report, null, 2));
} else {
  const pad = (value, width) => String(value).padStart(width);
  console.log('Candidate user-visible literals (heuristic estimate; triage required)\n');
  console.log('surface'.padEnd(16), pad('files', 6), pad('lines', 8), pad('cjk', 7), pad('sentence', 9), pad('label', 7), pad('total', 8));
  for (const row of [...product, ...suites]) {
    console.log(row.name.padEnd(16), pad(row.files, 6), pad(row.lines, 8), pad(row.cjk, 7), pad(row.sentence, 9), pad(row.label, 7), pad(row.total, 8));
  }
  console.log('\nStatic fail() matches: ' + errors.codes + ' distinct codes across ' + errors.sites + ' matches.');
  for (const row of product) {
    if (!row.top.length) continue;
    console.log('\n' + row.name + ' — largest files');
    for (const file of row.top) console.log('  ' + pad(file.total, 6) + '  ' + file.file);
  }
}
