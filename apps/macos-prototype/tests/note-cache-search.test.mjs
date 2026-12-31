import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync, copyFileSync, chmodSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { LocalStore } from '../local-store.mjs';

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

test('Mac cached keyword search follows displayed automatic speech and keeps raw text', { timeout: 30000 }, async t => {
  const directory = mkdtempSync(join(tmpdir(), 'tormie-note-cache-search-'));
  const data = join(directory, 'data');
  const raw = '去 北 京 看 展 览。';
  const derived = {
    id: randomUUID(), version: 1, versions: [], synthetic: true, kind: 'audio', text: raw,
    createdAt: '2026-12-20T01:00:00Z',
    meta: { source: 'web', text_layer: 'derived_transcript', transcript: { derived: true, provider: 'doubao', text: raw } },
  };
  const edited = {
    id: randomUUID(), version: 1, versions: [], synthetic: true, kind: 'audio', text: raw,
    createdAt: '2026-12-20T01:01:00Z',
    meta: { source: 'web', text_layer: 'derived_transcript', transcript: { derived: true, provider: 'user-edited', edited: true, text: raw } },
  };
  const corrected = {
    id: randomUUID(), version: 1, versions: [], synthetic: true, kind: 'audio', text: '去北京看展览。',
    createdAt: '2026-12-20T01:02:00Z',
    meta: { source: 'web', text_layer: 'derived_transcript', transcript: { derived: true, provider: 'user-edited', edited: true, text: '去北京看展览。' } },
  };
  const attached = {
    id: randomUUID(), version: 1, versions: [], synthetic: true, kind: 'audio', text: '手写原文 保留 空格',
    createdAt: '2026-12-20T01:03:00Z',
    meta: { source: 'web', text_layer: 'original_text', transcript: { derived: true, provider: 'doubao', text: '这里 有 一段， 里面有 New York 和 42 个例子。' } },
  };
  const photo = { id: randomUUID(), version: 1, versions: [], synthetic: true, kind: 'image', text: '周末散步', createdAt: '2026-12-20T01:04:00Z', meta: { source: 'web' }, assets: [{ id: randomUUID(), filename: 'beach.jpg', mime_type: 'image/jpeg', size_bytes: 10 }] };
  const file = { id: randomUUID(), version: 1, versions: [], synthetic: true, kind: 'file', text: '材料', createdAt: '2026-12-20T01:05:00Z', meta: { source: 'web' }, assets: [{ id: randomUUID(), filename: 'report.pdf', mime_type: 'application/pdf', size_bytes: 10 }] };
  const budget = { id: randomUUID(), version: 1, versions: [], synthetic: true, kind: 'text', text: '整理房租、预算和押金清单。', createdAt: '2026-12-20T01:06:00Z', meta: { source: 'web' } };
  const budgetAudio = { id: randomUUID(), version: 1, versions: [], synthetic: true, kind: 'audio', text: '随手记', createdAt: '2026-12-20T01:06:30Z',
    meta: { source: 'web', text_layer: 'original_text', transcript: { text: '季度预算复盘', derived: true, provider: 'doubao' } } };
  const place = { id: randomUUID(), version: 1, versions: [], synthetic: true, kind: 'text', text: '傍晚风很大', createdAt: '2026-12-20T01:07:00Z',
    meta: { source: 'web', capture_context: { selected_place: { id: 'osm:node/7', label: '云栖公园', detail: '湖畔步道', category: 'park', aliases: ['云栖绿地'] } } } };
  const city = { id: randomUUID(), version: 1, versions: [], synthetic: true, kind: 'text', text: '出差记录', createdAt: '2026-12-20T01:08:00Z',
    meta: { source: 'web', capture_context: { place: { city: '杭州', district: '西湖区' } } } };
  const recentClueAt = new Date(Date.now() - 3600_000).toISOString();
  const oldClueAt = new Date(Date.now() - 12 * 86400000).toISOString();
  const recentClue = { id: randomUUID(), version: 1, versions: [], synthetic: true, kind: 'text', text: '海边散步', tags: ['#trip'], createdAt: recentClueAt, captured_at: recentClueAt, meta: { source: 'web' } };
  const oldClue = { id: randomUUID(), version: 1, versions: [], synthetic: true, kind: 'text', text: '海边散步', tags: ['#trip'], createdAt: oldClueAt, captured_at: oldClueAt, meta: { source: 'web' } };
  const memoryTrad = { id: randomUUID(), version: 1, versions: [], synthetic: true, kind: 'text', text: '整理記憶卡備份。', tags: ['#memory'], createdAt: '2026-12-20T01:09:00Z', meta: { source: 'web' } };
  const memorySimp = { id: randomUUID(), version: 1, versions: [], synthetic: true, kind: 'text', text: '整理记忆卡备份。', tags: ['#memory'], createdAt: '2026-12-20T01:10:00Z', meta: { source: 'web' } };
  const archive = new LocalStore(data);
  archive.data.records = [derived, edited, corrected, attached, photo, file, budget, budgetAudio, place, city, recentClue, oldClue, memoryTrad, memorySimp];
  archive.save();
  writeFileSync(join(data, 'account-state.json'), JSON.stringify({ mode: 'local_archive', requiresSignIn: false }));

  const remote = createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ auth: { providers: { email: true } }, capabilities: {} }));
  });
  remote.listen(0, '127.0.0.1');
  await once(remote, 'listening');
  const fake = join(directory, 'pi'), vault = join(directory, 'vault');
  copyFileSync(new URL('./fake-pi.mjs', import.meta.url), fake);
  copyFileSync(new URL('./fixture-vault.mjs', import.meta.url), vault);
  chmodSync(fake, 0o700); chmodSync(vault, 0o700);
  const child = spawn(process.execPath, ['apps/macos-prototype/server.mjs'], {
    env: { ...process.env, PORT: '0', TORMIE_PROTO_DATA: data, TORMIE_PI_BIN: fake,
      TORMIE_KEYCHAIN_HELPER: vault, TORMIE_FIXTURE_VAULT: join(directory, 'vault.json'),
      TORMIE_SERVICE_URL: 'http://127.0.0.1:' + remote.address().port },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  t.after(async () => {
    child.kill('SIGTERM');
    await Promise.race([once(child, 'exit'), pause(4000)]);
    remote.closeAllConnections();
    await new Promise(resolve => remote.close(resolve));
    rmSync(directory, { recursive: true, force: true });
  });
  const ready = await new Promise((resolve, reject) => {
    let output = '', error = '';
    child.stdout.on('data', bytes => {
      output += bytes;
      for (const line of output.split('\n')) {
        try { const value = JSON.parse(line); if (value.ready) resolve(value); } catch {}
      }
    });
    child.stderr.on('data', bytes => { error += bytes; });
    child.once('error', reject);
    child.once('exit', code => reject(new Error('Mac fixture exited before readiness: ' + code + ' ' + error)));
  });
  const cookie = (await fetch(ready.url)).headers.get('set-cookie').split(';')[0];
  let account;
  for (let attempt = 0; attempt < 80; attempt++) {
    account = (await (await fetch(ready.url + '/api/account/status', { headers: { cookie } })).json()).account;
    if (account.status === 'local_archive') break;
    await pause(25);
  }
  assert.equal(account.status, 'local_archive');
  const headers = {
    cookie, Origin: ready.url, 'X-Tormie-Prototype': '1',
    'X-Tormie-Workspace': account.workspaceKey, 'X-Tormie-Epoch': String(account.generation),
  };
  const page = async (params) => {
    const url = ready.url + '/api/records/page?' + new URLSearchParams(params);
    const response = await fetch(url, { headers });
    assert.equal(response.status, 200);
    return response.json();
  };
  const ids = async (query, extra = {}) =>
    (await page({ q: query, match: 'keywords', ...extra })).records.map(record => record.id);

  assert.deepEqual((await ids('北京')).sort(), [corrected.id, derived.id].sort());
  assert.deepEqual((await ids('北 京')).sort(), [corrected.id, derived.id, edited.id].sort());
  assert.deepEqual((await ids('北')).sort(), [corrected.id, derived.id, edited.id].sort());
  assert.deepEqual(await ids('这里有一'), [attached.id]);
  assert.deepEqual(await ids('New York'), [attached.id]);
  assert.deepEqual(await ids('一段'), [attached.id]);
  assert.deepEqual(await ids('保留空格'), []);
  assert.deepEqual((await page({ q: '北京' })).records.map(record => record.id), [corrected.id]);
  assert.deepEqual((await page({ q: '这里有一' })).records.map(record => record.id), []);
  assert.deepEqual((await ids('语音')).sort(), [derived.id, edited.id, corrected.id, attached.id, budgetAudio.id].sort());
  assert.deepEqual(await ids('照片'), [photo.id]);
  assert.deepEqual((await ids('附件')).sort(), [file.id, photo.id].sort());
  assert.deepEqual(await ids('report'), [file.id]);
  assert.deepEqual(await ids('report.pdf'), [file.id]);
  assert.deepEqual(await ids('语音 咖啡'), []);
  assert.deepEqual((await ids('语音 北京')).sort(), [corrected.id, derived.id].sort());
  assert.deepEqual(await ids('budgeting'), [budget.id, budgetAudio.id]);
  assert.deepEqual(await ids('spending plan'), [budget.id, budgetAudio.id]);
  assert.deepEqual(await ids('语音 budgeting'), [budgetAudio.id]);
  assert.deepEqual(await ids('budgeting coffee'), []);
  assert.deepEqual(await ids('云栖公园'), [place.id]);
  assert.deepEqual(await ids('云栖绿地 傍晚'), [place.id]);
  assert.deepEqual(await ids('湖畔步道'), [place.id]);
  assert.deepEqual(await ids('杭州 出差'), [city.id]);
  assert.deepEqual(await ids('西湖区'), [city.id]);
  assert.deepEqual(await ids('海边 贝壳'), []);
  assert.deepEqual(await ids('最近7天 海边', { timezone: 'UTC' }), [recentClue.id]);
  assert.deepEqual(await ids('最近7天', { timezone: 'UTC' }), [recentClue.id]);
  const timedPage = await page({ q: '最近7天 海边', match: 'keywords', timezone: 'UTC' });
  assert.deepEqual(timedPage.records.map(record => record.id), [recentClue.id]);
  assert.ok(timedPage.capture_scope?.from && timedPage.capture_scope?.before);
  assert.deepEqual((await page({ q: '最近7天 海边' })).records.map(record => record.id), []);
  const badTimezone = await fetch(ready.url + '/api/records/page?' + new URLSearchParams({ q: '最近7天', match: 'keywords', timezone: 'Mars/Olympus' }), { headers });
  assert.equal(badTimezone.status, 400);
  assert.deepEqual((await ids('记忆卡')).sort(), [memorySimp.id, memoryTrad.id].sort());
  assert.deepEqual((await ids('記憶卡')).sort(), [memorySimp.id, memoryTrad.id].sort());
  assert.deepEqual((await page({ q: '记忆卡' })).records.map(record => record.id), [memorySimp.id]);
  const tagPage = async (tag, query, match = 'keywords') => {
    const params = new URLSearchParams({ tag, q: query, timezone: 'UTC' });
    if (match) params.set('match', match);
    return (await fetch(ready.url + '/api/records/tag-page?' + params, { headers })).json();
  };
  assert.deepEqual((await tagPage('#trip', '最近7天 海边')).records.map(record => record.id), [recentClue.id]);
  assert.deepEqual((await tagPage('#trip', '最近7天 海边', '')).records, []);
  assert.deepEqual((await tagPage('#memory', '记忆卡')).records.map(record => record.id).sort(), [memorySimp.id, memoryTrad.id].sort());
  const badTagTimezone = await fetch(ready.url + '/api/records/tag-page?' + new URLSearchParams({ tag: '#trip', q: '最近7天', match: 'keywords', timezone: 'Mars/Olympus' }), { headers });
  assert.equal(badTagTimezone.status, 400);
  assert.deepEqual((await page({ q: '云栖公园' })).records.map(record => record.id), []);
  assert.deepEqual((await page({ q: '语音' })).records.map(record => record.id), []);
  const overlay = await (await fetch(ready.url + '/api/records/search?' + new URLSearchParams({ q: 'budgeting' }), { headers })).json();
  assert.deepEqual(overlay.records.map(record => record.id).sort(), [budget.id, budgetAudio.id].sort());
  const overlayFile = await (await fetch(ready.url + '/api/records/search?' + new URLSearchParams({ q: 'report' }), { headers })).json();
  assert.deepEqual(overlayFile.records.map(record => record.id), [file.id]);
  const overlayPlace = await (await fetch(ready.url + '/api/records/search?' + new URLSearchParams({ q: '云栖绿地 傍晚' }), { headers })).json();
  assert.deepEqual(overlayPlace.records.map(record => record.id), [place.id]);
  const overlayTimed = await (await fetch(ready.url + '/api/records/search?' + new URLSearchParams({ q: '最近7天 海边', timezone: 'UTC' }), { headers })).json();
  assert.deepEqual(overlayTimed.records.map(record => record.id), [recentClue.id]);
  const badOverlayTimezone = await fetch(ready.url + '/api/records/search?' + new URLSearchParams({ q: '最近7天', timezone: 'Mars/Olympus' }), { headers });
  assert.equal(badOverlayTimezone.status, 400);
  const direct = await (await fetch(ready.url + '/api/records/search?' + new URLSearchParams({ q: '语音' }), { headers })).json();
  assert.deepEqual(direct.records.map(record => record.id).sort(), [derived.id, edited.id, corrected.id, attached.id, budgetAudio.id].sort());
  const ocrText = '合成截圖文字 藍莓酸奶';
  const ocrResponse = await fetch(ready.url + '/api/account/assets/' + photo.assets[0].id + '/derived-text', {
    method: 'PUT', headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ provider: 'macos-vision', text: ocrText }),
  });
  assert.equal(ocrResponse.status, 200);
  assert.deepEqual(await ids('蓝莓酸奶'), [photo.id]);
  const badOcrProvider = await fetch(ready.url + '/api/account/assets/' + photo.assets[0].id + '/derived-text', {
    method: 'PUT', headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ provider: 'bad provider!', text: '合成文字' }),
  });
  assert.equal(badOcrProvider.status, 400);
  const state = await (await fetch(ready.url + '/api/state', { headers })).json();
  assert.equal(state.records.find(record => record.id === photo.id).assets[0].derived_text, ocrText);
  assert.equal(state.records.find(record => record.id === derived.id).text, raw);
  assert.equal(state.records.find(record => record.id === derived.id).meta.transcript.text, raw);
});
