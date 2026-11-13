import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {AccountSync} from '../account-sync.mjs';
test('a locked Keychain after app replacement preserves the saved-account selection for retry',async()=>{
 const root=mkdtempSync(join(tmpdir(),'tormie-keychain-restore-'));
 try{
  writeFileSync(join(root,'account-state.json'),JSON.stringify({mode:'account',requiresSignIn:false}));
  const account=new AccountSync({directory:root,origin:'https://example.test',activate:async()=>{},changed:()=>{},vault:{read:async()=>{throw new Error('Fixture Keychain is locked');}},request:async()=>({auth:{providers:{email:true}}})});
  await account.start();account.close();
  const kept=JSON.parse(readFileSync(join(root,'account-state.json'),'utf8'));
  assert.equal(kept.mode,'account');assert.equal(kept.requiresSignIn,false);assert.equal(account.public().restoreBlocked,true);assert.equal(account.public().userId,null);
 }finally{rmSync(root,{recursive:true,force:true});}
});
