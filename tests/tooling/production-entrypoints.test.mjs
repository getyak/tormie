import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,readFileSync} from 'node:fs';

const read = path => readFileSync(path, 'utf8');

test('client builds have a single account entry and no bundled prototype data', () => {
  for (const file of [
    'apps/web/app.js', 'design/workspace-demo.css', 'apps/ios/Tormie.swift',
    ...['bookshop.png','window.mp4','photobook-notes.txt'].map(name=>'apps/ios/Resources/'+name),
    'apps/macos-prototype/skills/quiet-planning/SKILL.md'
  ]) assert.equal(existsSync(file),false,file);

  for (const file of ['apps/web/boot.js','apps/web/index.html','apps/web/sw.js','scripts/serve.mjs']) {
    assert.doesNotMatch(read(file),/workspace-demo\.css|[/'"]app\.js\b|\?demo=1/,file);
  }
  for (const build of ['apps/ios/build.sh','apps/ios/build-device.sh']) {
    assert.match(read(build),/\bTormieReleaseApp\.swift\b/);
    assert.doesNotMatch(read(build),/\bTormie\.swift\b/);
  }
  for (const file of ['server.mjs','web/app.mjs','web/tormie-agent-ui.mjs','pi-environment.mjs']) {
    assert.doesNotMatch(read('apps/macos-prototype/'+file),
      /initialSearch|TORMIE_START_DEMO|try-record|Try a record|quietPlanning|weekend-reading-plan|reading-preferences\.md/,file);
  }
});
