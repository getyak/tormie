import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
test('Mac release requires actual accepted notarization and a native Finder alias',()=>{
 const r=spawnSync('python3',['scripts/release/macos/test_release.py'],{encoding:'utf8'});
 assert.equal(r.status,0,r.stdout+r.stderr);
});
