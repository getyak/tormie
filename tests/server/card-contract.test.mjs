import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {attachCardRows, cardReceipt, defineCardTable, deleteCardRow, isCardId, readCardRow, readCardRows, readRecentCardRows, writeCardRow} from '../../server/card-contract.mjs';

function database(){
  const db=new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE users(id TEXT PRIMARY KEY);
    CREATE TABLE messages(id TEXT PRIMARY KEY,user_id TEXT NOT NULL,conversation_id TEXT NOT NULL,role TEXT NOT NULL);`);
  defineCardTable(db,'example_cards','example_card_message');
  db.prepare('INSERT INTO users VALUES(?)').run('owner');
  db.prepare('INSERT INTO users VALUES(?)').run('other');
  db.prepare('INSERT INTO messages VALUES(?,?,?,?)').run('message-a','owner','conversation-a','assistant');
  db.prepare('INSERT INTO messages VALUES(?,?,?,?)').run('message-b','owner','conversation-a','assistant');
  db.prepare('INSERT INTO messages VALUES(?,?,?,?)').run('message-other','other','conversation-a','assistant');
  return db;
}

test('card contract stores owner and message scoped rows and reads the latest per conversation',()=>{
  const db=database(),first='10000000-0000-4000-8000-000000000001',second='10000000-0000-4000-8000-000000000002';
  attachCardRows(db,'example_cards','owner','message-a',[{id:first,state:'pending',value:'First'}]);
  attachCardRows(db,'example_cards','owner','message-b',[{id:second,state:'saved',value:'Second'}]);
  attachCardRows(db,'example_cards','other','message-other',[{id:'10000000-0000-4000-8000-000000000003',state:'pending'}]);
  assert.deepEqual(readCardRows(db,'example_cards','owner','message-a'),[{id:first,state:'pending',value:'First'}]);
  assert.deepEqual(readCardRows(db,'example_cards','other','message-a'),[]);
  assert.deepEqual(readRecentCardRows(db,'example_cards','owner','conversation-a',1).map(card=>card.id),[second]);
  assert.deepEqual(readRecentCardRows(db,'example_cards','owner','conversation-a',3).map(card=>card.id),[second,first]);
  assert.deepEqual(readRecentCardRows(db,'example_cards','other','conversation-a',3).map(card=>card.id),['10000000-0000-4000-8000-000000000003']);
  assert.equal(readCardRow(db,'example_cards','owner',first).card.value,'First');
  assert.equal(readCardRow(db,'example_cards','other',first),null);
  writeCardRow(db,'example_cards','owner',first,{id:first,state:'saved',value:'Edited'});
  assert.deepEqual(readCardRow(db,'example_cards','owner',first).card,{id:first,state:'saved',value:'Edited'});
  deleteCardRow(db,'example_cards','owner',first);
  assert.deepEqual(readCardRows(db,'example_cards','owner','message-a'),[]);
});

test('card contract validates identifiers, exposes the shared UUID rule and keeps receipt scopes',()=>{
  const db=database();
  assert.throws(()=>defineCardTable(db,'bad-name','example_index'),/Invalid card table name/);
  assert.throws(()=>defineCardTable(db,'example_cards','bad-index'),/Invalid card table name/);
  assert.equal(isCardId('10000000-0000-4000-8000-000000000001'),true);
  assert.equal(isCardId('not-a-card'),false);
  assert.equal(isCardId(null),false);
  const calls=[],store={receipt:(user,scope,key,input,run)=>{calls.push({user,scope,key,input});return run();}};
  const result=cardReceipt(store,'owner','collection-card','save','key-1',{card_id:'x'},()=>42);
  assert.equal(result,42);
  assert.deepEqual(calls,[{user:'owner',scope:'collection-card:save',key:'key-1',input:{card_id:'x'}}]);
});
