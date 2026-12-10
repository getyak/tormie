import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { createLinkImport } from '../../server/link-import.mjs';
import { SkillLibrary } from '../../server/skill-library.mjs';
import { Store } from '../../server/store.mjs';

const commit = 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4';
const skillText = '---\nname: pdf\ndescription: Synthetic skill\n---\n\nRead references/guide.md and run scripts/build.sh.\n';
const hash = value => createHash('sha256').update(value).digest('hex');
// The blob id the contents API reports for a file.
const blob = value => createHash('sha1').update(Buffer.concat([Buffer.from('blob ' + Buffer.byteLength(value) + '\0'), Buffer.from(value)])).digest('hex');

function fixture(t, { raw = skillText, advertise = true, rawBlocked = false, contentsBlocked = false, contentsEnvelope = '' } = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'tormie-link-import-'));
  const store = new Store(directory);
  const skills = new SkillLibrary(store);
  const user = store.createUser('link-import@example.test', 'password').id;
  const seen = [];
  const fetchImpl = async (url, init) => {
    const href = String(url);
    seen.push(href);
    if (href.includes('/info/refs')) return advertise ? new Response('001e# service=git-upload-pack\n0000' + commit + ' refs/heads/main\n', { status: 200 }) : new Response('missing', { status: 404 });
    if (href.includes('/contents/')) {
      if (contentsBlocked) throw new Error('connect ECONNRESET');
      // A host that cannot decode the file at all answers with an envelope that carries no bytes.
      if (contentsEnvelope === 'unreadable') return Response.json({ content: '', encoding: 'none' });
      const encoded = Buffer.from(raw).toString('base64');
      // A payload that arrived cut short still decodes, into a shorter file.
      if (contentsEnvelope === 'truncated') return Response.json({ content: encoded.slice(0, -4), encoding: 'base64', size: Buffer.byteLength(raw), sha: blob(raw) });
      // The real endpoint answers with a base64 envelope unless the raw media type is asked for.
      if (contentsEnvelope === 'always' || init?.headers?.get?.('accept') !== 'application/vnd.github.raw') return Response.json({ content: encoded, encoding: 'base64', size: Buffer.byteLength(raw), sha: blob(raw) });
      return new Response(raw, { status: 200 });
    }
    if (href.startsWith('https://api.github.com/')) return Response.json([{ sha: commit }]);
    if (href.startsWith('https://raw.githubusercontent.com/')) { if (rawBlocked) throw new Error('connect ECONNRESET'); return new Response(raw, { status: 200 }); }
    return new Response('missing', { status: 404 });
  };
  const link = createLinkImport({ config: { connections: { test_network: { allow_loopback: true } } }, fetchImpl, skills, previewMCP: async url => ({ url, tools: [{ name: 'read_wiki_structure', inputSchema: { type: 'object' } }] }) });
  t.after(() => { store.close(); rmSync(directory, { recursive: true, force: true }); });
  return { link, skills, user, seen };
}
const skillURL = 'https://github.com/anthropics/skills/blob/main/skills/pdf/SKILL.md';

test('a host that cannot reach the raw file reads the same pinned bytes from the contents API', async t => {
  const f = fixture(t, { rawBlocked: true });
  const preview = await f.link.preview({ url: skillURL });
  assert.equal(preview.kind, 'skill');
  assert.equal(preview.source.commit, commit);
  assert.equal(preview.source.content_hash, hash(skillText));
  assert.equal(preview.text, skillText);
  assert.ok(f.seen.some(href => href.includes('/contents/')), 'the pinned file was read from the contents API');
  // The recorded source is the address the bytes actually came from.
  assert.ok(preview.source.url.includes('/contents/'), preview.source.url);
  const imported = await f.link.importSkill(f.user, { url: preview.url, commit: preview.source.commit, content_hash: preview.source.content_hash }, 'import-fallback');
  assert.equal(imported.provenance.content_hash, hash(skillText));
  assert.ok(imported.provenance.url.includes('/contents/'), imported.provenance.url);
});

test('a public Skill path is encoded once for the pinned contents lookup', async t => {
  const f = fixture(t, { rawBlocked: true });
  const preview = await f.link.preview({ url: 'https://github.com/anthropics/skills/blob/main/field%20notes/SKILL.md' });
  assert.equal(preview.source.path, 'field notes/SKILL.md');
  assert.match(preview.source.url, /\/contents\/field%20notes\/SKILL\.md\?ref=/);
  assert.equal(preview.text, skillText);
  const reference = await f.link.preview({ url: 'https://example.com/literal-%' });
  assert.equal(reference.label, 'example.com');
});
test('a host that ignores the raw media type yields the file itself, not its envelope', async t => {
  const f = fixture(t, { rawBlocked: true, contentsEnvelope: 'always' });
  const preview = await f.link.preview({ url: skillURL });
  assert.equal(preview.text, skillText);
  assert.equal(preview.source.content_hash, hash(skillText));
  const imported = await f.link.importSkill(f.user, { url: preview.url, commit: preview.source.commit, content_hash: preview.source.content_hash }, 'import-envelope');
  assert.equal(imported.instructions, skillText);
  assert.equal(imported.provenance.content_hash, hash(skillText));
});

test('an envelope this service cannot read is refused rather than imported', async t => {
  const f = fixture(t, { rawBlocked: true, contentsEnvelope: 'unreadable' });
  await assert.rejects(f.link.preview({ url: skillURL }), { status: 502, code: 'link_import_unavailable' });
  await assert.rejects(f.link.importSkill(f.user, { url: skillURL, commit, content_hash: hash(skillText) }, 'import-unreadable'), { status: 502, code: 'link_import_unavailable' });
  assert.deepEqual(f.skills.list(f.user), []);
});

test('an envelope whose payload arrived cut short is refused rather than imported', async t => {
  const f = fixture(t, { rawBlocked: true, contentsEnvelope: 'truncated' });
  await assert.rejects(f.link.preview({ url: skillURL }), { status: 502, code: 'link_import_unavailable' });
  await assert.rejects(f.link.importSkill(f.user, { url: skillURL, commit, content_hash: hash(skillText) }, 'import-truncated'), { status: 502, code: 'link_import_unavailable' });
  assert.deepEqual(f.skills.list(f.user), []);
});

test('a file that is JSON with an encoding field is read as the file itself', async t => {
  const raw = '{"encoding":"utf-8","content":"not an envelope"}\n';
  const f = fixture(t, { raw, rawBlocked: true });
  const preview = await f.link.preview({ url: skillURL });
  assert.equal(preview.kind, 'skill');
  assert.equal(preview.text, raw);
  assert.equal(preview.source.content_hash, hash(raw));
});

test('a source that cannot be reached at all says why instead of failing internally', async t => {
  const f = fixture(t, { rawBlocked: true, contentsBlocked: true });
  await assert.rejects(f.link.preview({ url: skillURL }), { status: 502, code: 'link_import_unavailable' });
});

test('a page previews as a reference and nothing is stored', async t => {
  const f = fixture(t);
  const preview = await f.link.preview({ url: 'https://example.com/docs/page' });
  assert.deepEqual(preview, { kind: 'reference', url: 'https://example.com/docs/page', label: 'page', host: 'example.com' });
  assert.deepEqual(f.skills.list(f.user), []);
});

test('a public SKILL.md previews its commit, content hash, body and missing dependencies', async t => {
  const f = fixture(t);
  const preview = await f.link.preview({ url: skillURL });
  assert.equal(preview.kind, 'skill');
  assert.equal(preview.name, 'pdf');
  assert.equal(preview.description, 'Synthetic skill');
  assert.equal(preview.source.commit, commit);
  assert.equal(preview.source.content_hash, hash(skillText));
  assert.equal(preview.source.url, 'https://raw.githubusercontent.com/anthropics/skills/' + commit + '/skills/pdf/SKILL.md');
  assert.equal(preview.text, skillText);
  assert.deepEqual(preview.issues, []);
  assert.deepEqual(preview.missing, [{ path: 'references/guide.md', reason: 'not_included' }, { path: 'scripts/build.sh', reason: 'runner_unavailable' }]);
  assert.deepEqual(f.skills.list(f.user), []);
});

test('a multi-line YAML description previews as its text, not as its indicator', async t => {
  const folded = '---\nname: pdf\ndescription: >\n  Reads a PDF and\n  reports its pages.\n---\n\nRead references/guide.md.\n';
  const preview = await fixture(t, { raw: folded }).link.preview({ url: skillURL });
  assert.equal(preview.description, 'Reads a PDF and reports its pages.');
  assert.deepEqual(preview.issues, []);
  assert.deepEqual(preview.missing, [{ path: 'references/guide.md', reason: 'not_included' }]);
  const literal = '---\nname: pdf\ndescription: |-\n  First line.\n  Second line.\n---\n\nNothing else.\n';
  const second = await fixture(t, { raw: literal }).link.preview({ url: skillURL });
  assert.equal(second.description, 'First line.\nSecond line.');
  const empty = '---\nname: pdf\ndescription: >\n---\n\nNothing else.\n';
  const third = await fixture(t, { raw: empty }).link.preview({ url: skillURL });
  assert.equal(third.description, '');
  assert.deepEqual(third.issues, ['The front matter has no description.']);
});

test('an unlisted ref still resolves through the commits API', async t => {
  const f = fixture(t, { advertise: false });
  const preview = await f.link.preview({ url: skillURL });
  assert.equal(preview.source.commit, commit);
  assert.ok(f.seen.some(href => href.startsWith('https://api.github.com/repos/anthropics/skills/commits')));
});

test('import saves exactly the previewed text with its source and repeats idempotently', async t => {
  const f = fixture(t);
  const preview = await f.link.preview({ url: skillURL });
  const first = await f.link.importSkill(f.user, { url: preview.url, commit: preview.source.commit, content_hash: preview.source.content_hash }, 'import-1');
  assert.equal(first.version, 1);
  assert.equal(first.instructions, skillText);
  assert.deepEqual(first.provenance, { url: preview.source.url, commit, content_hash: preview.source.content_hash });
  const again = await f.link.importSkill(f.user, { url: preview.url, commit: preview.source.commit, content_hash: preview.source.content_hash }, 'import-1');
  assert.equal(again.id, first.id);
  assert.equal(f.skills.list(f.user).length, 1);
});

test('a source that changed since the preview cannot be imported', async t => {
  const f = fixture(t);
  const preview = await f.link.preview({ url: skillURL });
  await assert.rejects(f.link.importSkill(f.user, { url: preview.url, commit, content_hash: '0'.repeat(64) }, 'import-2'), { code: 'skill_source_changed' });
});

test('credential-like text is refused before it can be saved', async t => {
  const f = fixture(t, { raw: '---\nname: leak\ndescription: Synthetic\n---\n\napi_key: sk-abcdefghijklmnopqrstuvwx\n' });
  const preview = await f.link.preview({ url: skillURL });
  assert.ok(preview.issues.some(issue => issue.includes('credential')));
  await assert.rejects(f.link.importSkill(f.user, { url: preview.url, commit, content_hash: preview.source.content_hash }, 'import-3'), { code: 'invalid_skill_source' });
  assert.deepEqual(f.skills.list(f.user), []);
});

test('only a SKILL.md file is an importable Skill', async t => {
  const f = fixture(t);
  assert.equal((await f.link.preview({ url: 'https://github.com/anthropics/skills/blob/main/README.md' })).kind, 'reference');
  await assert.rejects(f.link.preview({ url: 'https://github.com/anthropics/skills/blob/main/README.md', kind: 'skill' }), { code: 'invalid_skill_source' });
});

test('an MCP address previews the tools the service exposes', async t => {
  const f = fixture(t);
  const preview = await f.link.preview({ url: 'https://mcp.example.com/mcp' });
  assert.equal(preview.kind, 'mcp');
  assert.deepEqual(preview.tools.map(tool => tool.name), ['read_wiki_structure']);
});

test('a hand-edited Skill version carries no source', async t => {
  const f = fixture(t);
  const preview = await f.link.preview({ url: skillURL });
  const imported = await f.link.importSkill(f.user, { url: preview.url, commit, content_hash: preview.source.content_hash }, 'import-4');
  const edited = f.skills.update(f.user, imported.id, { name: 'pdf', description: 'Synthetic skill', instructions: 'Edited by hand.', requires: [], resources: [], expected_version: 1 });
  assert.equal(edited.version, 2);
  assert.equal(edited.provenance, undefined);
  assert.equal(f.skills.get(f.user, imported.id, 1).provenance.commit, commit);
});
