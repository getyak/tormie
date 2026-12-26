import { readdir, readFile, access } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
async function syntax(directory) {
  for (const entry of await readdir(resolve(root, directory), { withFileTypes: true })) {
    const path = directory + '/' + entry.name;
    if (entry.isDirectory()) await syntax(path);
    else if (/\.(?:js|mjs|cjs)$/.test(entry.name)) execFileSync(process.execPath, ['--check', resolve(root, path)], { stdio: 'pipe' });
    else if (entry.name.endsWith('.json')) JSON.parse(await readFile(resolve(root, path), 'utf8'));
  }
}
for (const directory of ['apps/web', 'server', 'packages', 'scripts', 'tests', 'contracts']) await syntax(directory);
const html = await readFile(resolve(root, 'apps/web/index.html'), 'utf8');
for (const match of html.matchAll(/(?:href|src)="([^"#?]+)"/g)) {
  if (/^(?:data:|https?:)/.test(match[1])) continue;
  const resource = match[1].replace(/^\//, '');
  await access(resolve(root, resource.startsWith('design/') ? resource : 'apps/web/' + resource));
}
for (const file of ['README.md', 'AGENTS.md', 'CLAUDE.md', 'DESIGN.md', 'docs/migration.md']) await access(resolve(root, file));
async function documentLinks(directory) {
  for (const entry of await readdir(resolve(root, directory), { withFileTypes: true })) {
    const path = directory ? directory + '/' + entry.name : entry.name;
    if (entry.isDirectory()) {
      if (['docs', 'apps', 'contracts'].includes(entry.name) || directory) await documentLinks(path);
    } else if (entry.name.endsWith('.md')) {
      const content = await readFile(resolve(root, path), 'utf8');
      for (const match of content.matchAll(/\[[^\]]+\]\(([^)\s]+)\)/g)) {
        if (/^(?:[a-z]+:|#)/i.test(match[1])) continue;
        const link = decodeURIComponent(match[1].split('#')[0]);
        await access(resolve(root, directory, link));
      }
    }
  }
}
// Limit traversal to maintained source documents; dependencies and local outputs are excluded.
await documentLinks('docs');
execFileSync(process.execPath, [resolve(root,"scripts/i18n-codegen.mjs"),"--check"]);
await documentLinks('contracts');
await documentLinks('skills');
for (const directory of ['apps/web', 'apps/ios']) {
  const text = await readFile(resolve(root, directory, 'README.md'), 'utf8');
  for (const match of text.matchAll(/\[[^\]]+\]\(([^)\s]+)\)/g)) {
    if (!/^(?:[a-z]+:|#)/i.test(match[1])) await access(resolve(root, directory, match[1].split('#')[0]));
  }
}
console.log('JavaScript syntax, JSON, local entry resources, document links and required guidance: passed.');
