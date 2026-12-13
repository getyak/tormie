import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Store} from '../../server/store.mjs';

test('same-millisecond messages keep acceptance order across pagination and replay', t=>{
  const dir=mkdtempSync(join(tmpdir(),'tormie-order-'));
  const store=new Store(dir);
  t.after(()=>{store.close();rmSync(dir,{recursive:true,force:true});});
  const user=store.createUser('order@example.invalid','synthetic-password').id;
  t.mock.timers.enable({apis:['Date'],now:Date.now()});
  const send=n=>store.createMessage(user,{id:n+'0000000-0000-4000-8000-000000000000',text:'Synthetic '+n},'order-'+n);
  const first=send(3),second=send(2),third=send(1);
  assert.equal(send(3).created_at,first.created_at);
  const latest=store.listMessages(user,{limit:2});
  assert.deepEqual(latest.messages.map(m=>m.id),[second.id,third.id]);
  assert.deepEqual(store.listMessages(user,{limit:2,cursor:latest.next_cursor}).messages.map(m=>m.id),[first.id]);
});
