import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Store, sha } from '../../server/store.mjs';

function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'tormie-store-'));
  const store = new Store(directory);
  t.after(() => { store.close(); rmSync(directory, { recursive: true, force: true }); });
  const user = store.createUser('synthetic@example.invalid', 'synthetic-password-123');
  return { store, user, directory };
}

test('I-04 I-09 I-10 preserve pasted bytes and enforce inclusive text and distinct label bounds', t => {
  const { store, user } = fixture(t);
  const intro = '  1. 城市日记  \r\n\r\n2. https://example.invalid/a#b \n👨‍👩‍👧‍👦 e\u0301　繁體字\n';
  for (const fill of ['x', '文']) {
    const rest = 1024 * 1024 - Buffer.byteLength(intro);
    const legal = intro + fill.repeat(Math.floor(rest / Buffer.byteLength(fill))) + ' '.repeat(rest % Buffer.byteLength(fill));
    const id = store.createRecord(user.id, { text: legal }, 'new-' + fill).id;
    assert.ok(store.getRecord(user.id, id).record.text === legal);
    assert.throws(() => store.createRecord(user.id, { text: legal + '文' }, 'large-' + fill), { code: 'record_too_large' });
    assert.throws(() => store.updateRecord(user.id, id, { expected_version: 1, text: legal + 'x' }, 'edit-' + fill),
      { code: 'record_too_large' });
    assert.ok(store.getRecord(user.id, id).record.text === legal);
  }
  const tags = Array.from({ length: 201 }, (_, i) => '#topic' + i);
  const first = store.createRecord(user.id, { text: tags.slice(0, 199).join(' ') }, 'first');
  const second = store.updateRecord(user.id, first.id, { expected_version: 1, text: [...tags.slice(0, 200), tags[0]].join(' ') }, 'second');
  assert.equal(second.tags.length, 200);
  // Older clients can send more inline labels than are indexed. Original
  // text stays intact. The phone checks the distinct count before queuing.
  const legacy = store.createRecord(user.id, { text: tags.join(' ') }, 'legacy');
  assert.equal(legacy.text, tags.join(' '));
  assert.equal(legacy.tags.length, 200);
  const atLimit = tags.slice(0, 200).join(' ');
  assert.throws(() => store.createRecord(user.id, { text: atLimit, tags: ['extra'] }, 'overflow'), { code: 'invalid_tags' });
  const separate = store.createRecord(user.id, { text: 'Independent', tags: ['extra'] }, 'separate');
  assert.throws(() => store.updateRecord(user.id, separate.id, { expected_version: 1, text: atLimit }, 'overflow-edit'),
    { code: 'invalid_tags' });
  assert.equal(store.getRecord(user.id, separate.id).record.version, 1);
});

test('six-character passwords work for registration, sign-in and updates without changing identity', t => {
  const { store } = fixture(t);
  assert.throws(() => store.createUser('six-character-synthetic@example.invalid', 'abc12'), /between 6/);
  const user = store.createUser('six-character-synthetic@example.invalid', 'abc123');
  assert.equal(store.login(user.email, 'abc123').id, user.id);
  assert.throws(() => store.setPassword(user.id, 'def45'), /between 6/);
  assert.equal(store.login(user.email, 'abc123').id, user.id);
  assert.equal(store.setPassword(user.id, 'def456').id, user.id);
  assert.equal(store.login(user.email, 'def456').id, user.id);
  assert.throws(() => store.login(user.email, 'abc123'), /incorrect/);
});

test('originals, revisions and idempotency survive reopening the actual store', t => {
  const { store, user, directory } = fixture(t);
  const input = { text: '\n  Synthetic original.  \n', meta: { source: 'cli' } };
  const one = store.createRecord(user.id, input, 'capture-1');
  assert.equal(one.text, input.text);
  assert.equal(store.createRecord(user.id, input, 'capture-1').id, one.id);
  assert.throws(() => store.createRecord(user.id, { ...input, text: 'Different.' }, 'capture-1'), /idempotency/i);
  store.updateRecord(user.id, one.id, { text: 'Edited.', expected_version: 1 }, 'edit-1');
  assert.equal(store.getRecord(user.id, one.id).versions[0].text, input.text);
  const second = new Store(directory);
  assert.equal(second.getRecord(user.id, one.id).record.version, 2);
  second.close();
});

test('history version pages contain only identifiers, with a stable exclusive cursor', t => {
  const { store, user } = fixture(t);
  const created = store.createRecord(user.id, { text: 'Original historical words.' }, 'history');
  for (let version = 2; version <= 106; version++) {
    store.updateRecord(user.id, created.id, { expected_version: version - 1, text: `Revision ${version}.` }, `revision-${version}`);
  }
  const first = store.getRecordVersionPage(user.id, created.id);
  assert.equal(first.record.version, 106);
  assert.deepEqual(first.versions, Array.from({ length: 100 }, (_, index) => 106 - index));
  assert.equal(first.next_before_version, 7);
  store.updateRecord(user.id, created.id, { expected_version: 106, text: 'A concurrent new version.' }, 'revision-107');
  const last = store.getRecordVersionPage(user.id, created.id, first.next_before_version);
  assert.deepEqual(last, { current_version: 107, versions: [6, 5, 4, 3, 2, 1], next_before_version: null });
  assert.equal(store.getRecordVersion(user.id, created.id, 1).record.text, created.text);
});

test('exact version preview reads only current text metadata and preserves legacy values', t => {
  const { store, user } = fixture(t);
  let nested = { synthetic: true };
  for (let depth = 0; depth < 1100; depth++) nested = { child: nested };
  const original = store.createRecord(user.id, { kind: 'audio', text: 'Exact first version.', meta: {
    source: 9007199254740992, text_layer: 'derived_transcript\u0000suffix', transcript: { derived: true }, nested,
  } }, 'exact-preview');
  store.updateRecord(user.id, original.id, { text: 'A larger current note.', expected_version: 1 }, 'newer-preview');
  const full = store.getRecordVersion(user.id, original.id, 1);
  const preview = store.getRecordVersion(user.id, original.id, 1, { currentTextMetadataOnly: true });
  assert.equal(preview.record.text, original.text);
  assert.equal(preview.current.version, 2);
  assert.equal(preview.current.kind, 'audio');
  assert.equal(JSON.stringify(preview.current.meta), JSON.stringify(full.current.meta));
  assert.equal(Object.hasOwn(preview.current, 'text'), false);
  assert.equal(Object.hasOwn(preview.current, 'assets'), false);
});

test('restoring historical wording creates one new version from the exact owned snapshot', t => {
  const { store, user } = fixture(t);
  const peer = store.createUser('historical-peer@synthetic.invalid', 'synthetic-password');
  const original = store.createRecord(user.id, { text: '  Earlier #decision.\n', tags: ['pinned'], meta: { text_restoration: { from_version: 9, to_version: 1 } } }, 'original');
  const edited = store.updateRecord(user.id, original.id, { expected_version: 1, text: 'Later #review.' }, 'edit');
  const restore = { expected_version: edited.version, restore_text_from_version: original.version };
  assert.throws(() => store.updateRecord(peer.id, original.id, restore, 'peer-restore'), { code: 'not_found' });
  assert.throws(() => store.updateRecord(user.id, original.id, { ...restore, expected_version: 1 }, 'stale'), { code: 'version_conflict' });
  assert.throws(() => store.updateRecord(user.id, original.id, { ...restore, text: 'Injected text.' }, 'mixed'), { code: 'invalid_restoration' });
  assert.throws(() => store.updateRecord(user.id, original.id, { ...restore, restore_text_from_version: 2 }, 'current'), { code: 'invalid_restoration' });

  const restored = store.updateRecord(user.id, original.id, restore, 'restore');
  assert.equal(restored.version, 3);
  assert.equal(restored.text, original.text);
  assert.equal(restored.meta.text_sha256, sha(original.text));
  assert.equal(restored.meta.source_hash, original.meta.source_hash);
  assert.equal(restored.meta.parent_version, 2);
  assert.deepEqual(restored.meta.text_restoration, { from_version: 1, to_version: 3 });
  assert.equal(original.meta.text_restoration, undefined);
  assert.deepEqual([...restored.tags].sort(), [...original.tags].sort());
  assert.deepEqual(store.updateRecord(user.id, original.id, restore, 'restore'), restored);
  assert.throws(() => store.updateRecord(user.id, original.id, { ...restore, expected_version: 3 }, 'restore'), { code: 'idempotency_mismatch' });
  const next = store.updateRecord(user.id, original.id, { expected_version: 3, text: 'A new edit.' }, 'next');
  assert.equal(next.meta.text_restoration, undefined);
  assert.deepEqual(store.getRecord(user.id, original.id).versions.map(version => version.text), [original.text, edited.text, restored.text, next.text]);
  assert.deepEqual(store.getRecordVersion(user.id, original.id, 3).record.meta.text_restoration, { from_version: 1, to_version: 3 });

  const transcript = store.createRecord(user.id, { kind: 'audio', text: 'Derived words.', meta: { source: 'ios', transcript: { derived: true } } }, 'audio');
  store.updateRecord(user.id, transcript.id, { expected_version: 1, text: 'Corrected derived words.' }, 'audio-edit');
  assert.throws(() => store.updateRecord(user.id, transcript.id, restore, 'audio-restore'), { code: 'source_coordinate_missing' });

  const image = store.createRecord(user.id, { kind: 'image', text: 'Written caption.', meta: { source: 'ios', transcript: { derived: true, text: 'Separate words.' } } }, 'image');
  store.updateRecord(user.id, image.id, { expected_version: 1, text: 'Later caption.' }, 'image-edit');
  const corrected = store.updateRecord(user.id, image.id, { expected_version: 2, transcript_text: 'Current separate words.' }, 'transcript-edit');
  // Legacy image edits may have previously changed transcript metadata. This
  // restoration uses the source layer and retains the current separate data.
  const restoredImage = store.updateRecord(user.id, image.id, { ...restore, expected_version: 3 }, 'image-restore');
  assert.equal(restoredImage.text, 'Written caption.');
  assert.deepEqual(restoredImage.meta.transcript, corrected.meta.transcript);
});

test('account ownership and failed writes never produce sync events', t => {
  const { store, user } = fixture(t);
  const other = store.createUser('other@example.invalid', 'synthetic-password-456');
  const record = store.createRecord(user.id, { text: 'Account A.' }, 'a');
  assert.throws(() => store.getRecord(other.id, record.id), /not found/i);
  assert.equal(store.listRecords(other.id).total, 0);
  assert.equal(store.sync(other.id, '0').changes.length, 0);
  const before = store.sync(user.id, '0').changes.length;
  assert.throws(() => store.updateRecord(user.id, record.id, { text: 'Conflict.', expected_version: 99 }, 'bad'), /version/i);
  assert.equal(store.sync(user.id, '0').changes.length, before);
});

test('retry identity ignores object-key order but preserves arrays and changed content', t => {
  const { store, user } = fixture(t);
  const input = { text: 'Synthetic order proof.', meta: { source: 'ios', timezone: 'UTC' }, tags: ['one', 'two'] };
  const first = store.createRecord(user.id, input, 'reordered');
  const reordered = { tags: ['one', 'two'], meta: { timezone: 'UTC', source: 'ios' }, text: input.text };
  assert.equal(store.createRecord(user.id, reordered, 'reordered').id, first.id);
  assert.throws(() => store.createRecord(user.id, { ...reordered, tags: ['two', 'one'] }, 'reordered'), /idempotency/i);
  assert.throws(() => store.createRecord(user.id, { ...reordered, text: input.text + ' changed' }, 'reordered'), /idempotency/i);
  assert.equal(store.listRecords(user.id).total, 1);
});

test('existing exact-payload receipt hashes remain replayable after canonical hashing', t => {
  const { store, user } = fixture(t);
  const input = { text: 'Synthetic legacy receipt.', meta: { timezone: 'UTC', source: 'ios' } };
  const first = store.createRecord(user.id, input, 'legacy-receipt');
  store.db.prepare('UPDATE receipts SET payload_hash=? WHERE user_id=? AND key=?').run(sha(JSON.stringify(input)), user.id, 'legacy-receipt');
  assert.equal(store.createRecord(user.id, input, 'legacy-receipt').id, first.id);
  assert.throws(() => store.createRecord(user.id, { ...input, text: 'changed' }, 'legacy-receipt'), /idempotency/i);
});

test('stable source IDs retain repeated content and make a whole import repeatable', t => {
  const { store, user } = fixture(t);
  const records = ['source-a', 'source-b'].map(source_id => ({ text: 'Repeated synthetic words.', meta: { source: 'flomo', source_id } }));
  assert.equal(store.importRecords(user.id, records, 'batch').imported, 2);
  assert.equal(store.importRecords(user.id, records, 'batch').imported, 2);
  const repeat = store.importRecords(user.id, records, 'second-batch');
  assert.equal(repeat.imported, 0);
  assert.equal(repeat.duplicates, 2);
  assert.equal(store.listRecords(user.id).total, 2);
});

test('references open immutable versions and cannot quote another owner', t => {
  const { store, user } = fixture(t);
  const record = store.createRecord(user.id, { text: 'First synthetic version.' }, 'one');
  store.updateRecord(user.id, record.id, { text: 'Second version.', expected_version: 1 }, 'edit');
  const message = store.createMessage(user.id, { text: 'Reference this.', sources: [{ record_id: record.id, version: 1, quote: 'First synthetic version.' }] }, 'message');
  assert.equal(message.sources[0].quote, 'First synthetic version.');
  assert.throws(() => store.createMessage(user.id, { text: 'Bad quote.', sources: [{ record_id: record.id, version: 1, quote: 'Invented quote.' }] }, 'badquote'), /source|quote/i);
});

test('editing and sending exact references avoid a full record history read', t => {
  const { store, user } = fixture(t);
  const record = store.createRecord(user.id, { text: 'First synthetic version.' }, 'one');
  const original = store.getRecord(user.id, record.id).versions[0];
  const prepare = store.db.prepare.bind(store.db);
  const historyReads = [];
  t.mock.method(store.db, 'prepare', sql => {
    if (/SELECT snapshot FROM revisions .*ORDER BY version/i.test(sql)) historyReads.push(sql);
    return prepare(sql);
  });

  store.updateRecord(user.id, record.id, { text: 'Second synthetic version.', expected_version: 1 }, 'edit');
  const message = store.createMessage(user.id, {
    text: 'Compare the two decisions.',
    sources: [{ record_id: record.id, version: 1 }, { record_id: record.id }],
  }, 'message');

  assert.deepEqual(message.sources.map(({ version, quote }) => [version, quote]), [
    [1, 'First synthetic version.'], [2, 'Second synthetic version.'],
  ]);
  assert.equal(message.sources[0].source_hash, sha(JSON.stringify(original)));
  assert.equal(historyReads.length, 0);
  assert.deepEqual(store.getRecord(user.id, record.id).versions.map(version => version.version), [1, 2]);
  assert.equal(historyReads.length, 1);
});

test('same-email provider linking preserves one account after email normalization', t => {
  const { store, user } = fixture(t);
  const linked = store.resolveIdentity({ provider: 'google', subject: randomUUID(), email: user.email, email_verified: true }, user.id);
  assert.equal(linked.id, user.id);
  assert.deepEqual(store.publicUser(user.id).providers.sort(), ['email', 'google']);
  assert.throws(() => store.resolveIdentity({ provider: 'apple', subject: randomUUID(), email: user.email, email_verified: true }), /link|verified/i);
  const apple = store.resolveIdentity({ provider: 'apple', subject: 'same-email-apple-subject', email: '  SYNTHETIC@EXAMPLE.INVALID  ', email_verified: true }, user.id);
  assert.equal(apple.id, user.id);
  assert.equal(store.resolveIdentity({ provider: 'apple', subject: 'same-email-apple-subject', email: 'SYNTHETIC@EXAMPLE.INVALID', email_verified: true }).id, user.id);
  assert.equal(store.db.prepare('SELECT email FROM identities WHERE provider=?').get('apple').email, 'synthetic@example.invalid');
});

test('different verified provider emails cannot link and keep independent account ownership', t => {
  const { store, user } = fixture(t);
  const other = store.createUser('other-identity@example.invalid', 'synthetic-password-456', true);
  const record = store.createRecord(user.id, { text: 'Synthetic account A original.' }, 'identity-a');
  for (const [email, target] of [[other.email, user.id], [user.email, other.id], ['relay@example.invalid', user.id]]) {
    assert.throws(() => store.resolveIdentity({ provider: 'apple', subject: randomUUID(), email, email_verified: true }, target), { status: 409, code: 'identity_email_mismatch' });
  }
  assert.equal(store.db.prepare('SELECT count(*) AS n FROM identities').get().n, 0);
  assert.equal(store.db.prepare('SELECT count(*) AS n FROM users').get().n, 2);
  assert.deepEqual(store.publicUser(user.id).providers, ['email']);
  assert.deepEqual(store.publicUser(other.id).providers, ['email']);
  const relay = store.resolveIdentity({ provider: 'apple', subject: 'independent-relay-subject', email: 'relay@example.invalid', email_verified: true });
  assert.notEqual(relay.id, user.id);
  assert.notEqual(relay.id, other.id);
  assert.throws(() => store.getRecord(relay.id, record.id), { status: 404 });
  assert.equal(store.listRecords(relay.id).total, 0);
});

test('existing mismatched provider subjects fail closed without changing ownership', t => {
  const { store, user } = fixture(t);
  const identity = { provider: 'google', subject: 'synthetic-legacy-mismatch', email: 'other-identity@example.invalid', email_verified: true };
  store.db.prepare('INSERT INTO identities VALUES(?,?,?,?,?)').run('google', identity.subject, 'google', user.id, identity.email);
  const before = store.db.prepare('SELECT * FROM identities').get();
  for (const linkUser of [null, user.id]) {
    assert.throws(() => store.resolveIdentity(identity, linkUser), { status: 409, code: 'identity_email_mismatch' });
    assert.throws(() => store.resolveIdentity({ ...identity, email: user.email }, linkUser), { status: 409, code: 'identity_email_mismatch' });
  }
  assert.deepEqual(store.db.prepare('SELECT * FROM identities').get(), before);
  assert.equal(store.db.prepare('SELECT count(*) AS n FROM users').get().n, 1);
});

test('an existing subject cannot change email or move to another account', t => {
  const { store, user } = fixture(t);
  const identity = { provider: 'google', subject: 'synthetic-stable-subject', email: user.email, email_verified: true };
  store.resolveIdentity(identity, user.id);
  const other = store.createUser('other-stable-subject@example.invalid', 'synthetic-password-456');
  assert.throws(() => store.resolveIdentity({ ...identity, email: other.email }), { status: 409, code: 'identity_email_mismatch' });
  assert.throws(() => store.resolveIdentity({ ...identity, email: other.email }, other.id), { status: 409, code: 'identity_in_use' });
  assert.equal(store.resolveIdentity(identity).id, user.id);
});

test('a verified email never silently merges a new provider identity', t => {
  const { store } = fixture(t);
  const google = store.resolveIdentity({ provider: 'google', subject: 'synthetic-google', email: 'verified@example.invalid', email_verified: true });
  assert.throws(() => store.resolveIdentity({ provider: 'apple', subject: 'synthetic-apple', email: 'verified@example.invalid', email_verified: true }), /link/i);
  assert.equal(store.resolveIdentity({ provider: 'apple', subject: 'synthetic-apple', email: 'verified@example.invalid', email_verified: true }, google.id).id, google.id);
});

test('typed source words stay distinct from an attached derived transcript', t => {
  const { store, user } = fixture(t);
  const typed = store.createRecord(user.id, { text: 'My original caption.', kind: 'audio', meta: { source: 'web', transcript: { text: 'Derived words.', derived: true } } }, 'typed');
  const derived = store.createRecord(user.id, { text: 'Derived words.', kind: 'audio', meta: { source: 'ios', text_layer: 'derived_transcript', transcript: { derived: true } } }, 'derived');
  assert.equal(store.validateSources(user.id, [{ record_id: typed.id }])[0].coordinate, 'original_text');
  assert.equal(store.validateSources(user.id, [{ record_id: derived.id }])[0].coordinate, 'derived_transcript');
});

test('attachment sources expose only the cited revision’s owned media and ignore supplied metadata', t => {
 const {store,user}=fixture(t);const asset=randomUUID();
 store.db.prepare('INSERT INTO assets VALUES(?,?,?,?,?,?,?,?)').run(asset,user.id,'a'.repeat(64),'Synthetic photo.png','image/png',42,'/unused/synthetic',new Date().toISOString());
 const record=store.createRecord(user.id,{text:'',kind:'image',assets:[{id:asset}]},'photo');
 const source=store.validateSources(user.id,[{record_id:record.id,version:1,purpose:'attachment',assets:[{id:'invented'}]}])[0];
 assert.equal(source.purpose,'attachment');assert.equal(source.kind,'image');assert.equal(source.assets[0].id,asset);assert.equal(source.assets[0].path,undefined);
 const other=store.createUser('other-media@example.invalid','synthetic-password');
 assert.throws(()=>store.validateSources(other.id,[{record_id:record.id,purpose:'attachment'}]),/not found/i);
 const text=store.createRecord(user.id,{text:'Synthetic text'},'text-no-media');
 assert.throws(()=>store.validateSources(user.id,[{record_id:text.id,purpose:'attachment'}]),/attachment/i);
 assert.throws(()=>store.validateSources(user.id,[{record_id:record.id,purpose:'execute'}]),/purpose/i);
});


test('capture-date bounds intersect literal text and tag filters before pagination',t=>{
 const {store,user}=fixture(t);
 const make=(captured_at,text='Synthetic literal date',tags=['#Trips/China'])=>store.createRecord(user.id,{captured_at,text,tags},crypto.randomUUID());
 make('2026-10-29T15:59:59Z');const first=make('2026-10-29T16:00:00Z');
 const last=make('2026-10-30T08:00:00Z');make('2026-10-30T16:00:00Z');
 make('2026-10-30T09:00:00Z','Other synthetic text');make('2026-10-30T10:00:00Z','Synthetic literal date',['#Work']);
 const other=store.createUser('other-date@example.invalid','synthetic-password');
 store.createRecord(other.id,{captured_at:'2026-10-30T11:00:00Z',text:'Synthetic literal date',tags:['#Trips/China']},crypto.randomUUID());
 const range={captured_from:'2026-10-30T00:00:00+08:00',captured_before:'2026-10-31T00:00:00+08:00',q:'Synthetic literal',tag:'#Trips',limit:1};
 const one=store.listRecords(user.id,range),two=store.listRecords(user.id,{...range,cursor:one.next_cursor});
 assert.equal(one.total,2);assert.deepEqual(one.records.map(note=>note.id),[last.id]);
 assert.deepEqual(two.records.map(note=>note.id),[first.id]);assert.equal(two.next_cursor,null);
 assert.deepEqual(one.capture_scope,{from:'2026-10-29T16:00:00.000Z',before:'2026-10-30T16:00:00.000Z'});
 assert.equal(store.listRecords(user.id).capture_scope,undefined);
 assert.equal(store.listRecords(user.id,{captured_before:range.captured_before}).total,5);
 assert.equal(store.listRecords(user.id,{captured_from:range.captured_from}).total,5);
});

test('capture-date bounds reject ambiguous, invalid and non-positive intervals',t=>{
 const {store,user}=fixture(t);
 for(const range of [{captured_from:'2026-02-30T00:00:00Z'},{captured_before:'2026-04-31T00:00:00+08:00'},{captured_from:'not-a-date'},{captured_before:'2026-10-30'},{captured_from:''},{captured_from:'2026-10-30T00:00:00'},{captured_from:'2026-10-31T00:00:00Z',captured_before:'2026-10-30T00:00:00Z'}])
  assert.throws(()=>store.listRecords(user.id,range),error=>error.status===400&&error.code==='invalid_record_date');
});

test('keyword, tag and date intersection paginates in both directions with tied captures', t => {
 const {store,user}=fixture(t);
 const records=Array.from({length:73},(_,i)=>store.createRecord(user.id,{
  text:i%2?'Synthetic review original':'Synthetic coast original',
  tags:i%2?['#order/child','#coast']:['#order/child'],
  meta:i%2?{}:{transcript:{text:'review'}},
  captured_at:`2026-10-${String(1+Math.floor(i/4)).padStart(2,'0')}T00:00:00Z`,
 },'ordered-'+i));
 const add=(extra,key)=>store.createRecord(user.id,{text:'Synthetic coast original',tags:['#order/child'],meta:{transcript:{text:'review'}},captured_at:'2026-10-10T00:00:00Z',...extra},key);
 add({meta:{}},'missing-review');
 add({tags:['#different']},'different-tag');
 add({captured_at:'2026-09-30T23:59:59Z'},'before-range');
 add({captured_at:'2026-11-01T00:00:00Z'},'exclusive-end');
 const other=store.createUser('synthetic-order-other@example.invalid','synthetic-password-123');
 store.createRecord(other.id,{text:'Synthetic coast review',tags:['#order/child'],captured_at:'2026-10-10T00:00:00Z'},'other-owner');
 const scope={limit:7,q:'coast review',match:'keywords',tag:'#order',captured_from:'2026-10-01T00:00:00Z',captured_before:'2026-11-01T00:00:00Z'};
 // A literal phrase cannot match these originals: terms intentionally span fields.
 assert.equal(store.listRecords(user.id,{...scope,match:''}).total,0);
 const asc=[...records].sort((a,b)=>a.captured_at.localeCompare(b.captured_at)||(a.id<b.id?-1:1));
 for(const sort of ['oldest','newest']){
  const found=[];let cursor=null;
  do{const page=store.listRecords(user.id,{...scope,sort,cursor});assert.equal(page.sort_scope,sort);assert.equal(page.total,73);found.push(...page.records.map(r=>r.id));cursor=page.next_cursor;}while(cursor);
  assert.deepEqual(found,(sort==='oldest'?asc:[...asc].reverse()).map(r=>r.id));
 }
 const newest=store.listRecords(user.id,scope),oldest=store.listRecords(user.id,{...scope,sort:'oldest'});
 assert.equal(JSON.parse(Buffer.from(newest.next_cursor,'base64url')).length,2);
 assert.throws(()=>store.listRecords(user.id,{...scope,sort:'oldest',cursor:newest.next_cursor}),/cursor/i);
 assert.throws(()=>store.listRecords(user.id,{...scope,cursor:oldest.next_cursor}),/cursor/i);
 assert.throws(()=>store.listRecords(user.id,{sort:'sideways'}),/order/i);
});

test('sync pages bound UTF-8 bytes and resume at the last returned event', t => {
  const { store, user } = fixture(t);
  const text = '文'.repeat(200000);
  const emit = text => store.event(user.id, 'message', randomUUID(), { role: 'assistant', text });
  const seq = Array.from({ length: 7 }, () => emit(text));
  let cursor = '0';
  for (const expected of [seq.slice(0, 3), seq.slice(3, 6), seq.slice(6)]) {
    const page = store.sync(user.id, cursor, 100);
    assert.deepEqual(page.changes.map(change => change.seq), expected);
    assert.ok(page.changes.every(change => change.data.text === text));
    assert.equal(page.cursor, String(expected.at(-1)));
    assert.equal(page.has_more, expected.at(-1) !== seq.at(-1));
    cursor = page.cursor;
  }
  const large = '\u0001'.repeat(400000); // JSON escaping exceeds one page.
  const one = emit(large);
  const two = emit('next');
  const single = store.sync(user.id, cursor);
  assert.deepEqual(single.changes.map(change => change.seq), [one]);
  assert.ok(single.changes[0].data.text === large);
  assert.equal(single.has_more, true);
  const last = store.sync(user.id, single.cursor, 1);
  assert.equal(last.cursor, String(two));
  assert.equal(last.has_more, false);
  const empty = store.sync(user.id, last.cursor);
  assert.deepEqual(empty.changes, []);
  assert.equal(empty.cursor, last.cursor);
  assert.equal(empty.has_more, false);
});
