import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {randomUUID} from 'node:crypto';
import {KeychainVault} from '../fixtures/cli-before-rust/keychain.mjs';
import {SessionVault} from '../../apps/macos-prototype/session-vault.mjs';
const exec=promisify(execFile);
test('native CLI vault is isolated and QA app sessions cannot overwrite the normal origin session',{skip:process.platform!=='darwin',timeout:120000},async t=>{
 const root=await mkdtemp(join(tmpdir(),'cli-vault-native-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const cli=join(root,'cli-vault'),app=join(root,'app-vault');
 for(const [source,target]of [['tests/fixtures/cli-before-rust/TormieCliVault.swift',cli],['apps/macos-prototype/SessionVault.swift',app]]){await exec('/usr/bin/swiftc',['-swift-version','5','-O','-framework','Security',resolve(source),'-o',target]);await exec('/usr/bin/codesign',['--force','--sign','-',target]);}
 const origin='https://'+randomUUID()+'.example.invalid',normal=new SessionVault(app,origin),qa=new SessionVault(app,origin,{namespace:'qa-'+randomUUID()}),profile=new KeychainVault(cli,'com.cubxxw.tormie.cli.profile.test-'+randomUUID());
 try{
  await normal.save({synthetic:'normal'});assert.equal(await qa.read(),null);await qa.save({synthetic:'qa'});assert.deepEqual(await normal.read(),{synthetic:'normal'});
  await profile.save({synthetic:'scoped CLI credential'});assert.deepEqual(await profile.read(),{synthetic:'scoped CLI credential'});
  await assert.rejects(new KeychainVault(cli,'com.cubxxw.tormie.pi-prototype.session.'+origin).read(),e=>e.code==='keychain_unavailable');
 }finally{await profile.clear();await qa.clear();await normal.clear();}
});
