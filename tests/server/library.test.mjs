import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { Store } from '../../server/store.mjs';
import { Library } from '../../server/library.mjs';
import { extractLibraryCandidates } from '../../server/library-types.mjs';
import { AccountPrivacy } from '../../server/privacy.mjs';
import { configuration } from '../../server/config.mjs';

const viewing = '今晚和小林看了《夜王》，散场后他说更喜欢开心果冰淇淋。';
const reading = 'I finished reading The Silent Garden.';
const juliet = 'Juliet (colleague) said she prefers mint.';
const localDate = '2026-11-18T18:00:00Z';

function fixture(t, options = {}) {
  const directory = mkdtempSync(join(tmpdir(),'tormie-library-'));
  let store;
  const open = () => {
    store?.close();
    store = new Store(directory, { clock:options.clock });
    const library = new Library(store,options);
    store.library = library;
    return library;
  };
  const library = open();
  const user = store.createUser('library@example.invalid','synthetic-password').id;
  const peer = store.createUser('library-peer@example.invalid','synthetic-password').id;
  t.after(() => { store.close(); rmSync(directory,{ recursive:true, force:true }); });
  return { library,user,peer,open };
}

async function organize(library, user, text, key = text) {
  const { record } = library.capture(user,{ text },key);
  assert.equal(await library.processNext(),true);
  return library.organization(user,record.id).organization;
}

test('captures atomically and relates one experience and an attributed self-report to exact source spans', async t => {
  const { library, user, peer } = fixture(t);
  const input = { text:viewing, captured_at:localDate, meta:{timezone:'Asia/Shanghai'} };
  const result = library.capture(user,input,'viewing');
  const { id,version } = result.record;
  assert.deepEqual(result.organization,{status:'queued'});
  assert.equal(library.store.getRecord(user,id).record.text,viewing);
  assert.deepEqual(library.capture(user,input,'viewing'),result);
  assert.throws(() => library.capture(user,{text:reading},'viewing'),{code:'idempotency_mismatch'});
  assert.throws(() => library.organization(peer,id),{status:404});
  await library.processNext();
  assert.equal(await library.processNext(),false);

  const { organization } = library.organization(user,id);
  assert.equal(organization.status,'ready');
  assert.deepEqual(library.decorate(user,result.record).library_organization,{status:'ready',entry_count:2});
  const watch = organization.entries.find(entry => entry.type === 'film.watch');
  const observation = organization.entries.find(entry => entry.type === 'person.observation');
  assert.equal(observation.evidence_kind,'self_report');
  assert.equal(watch.fields.occurred_on,'2026-11-19');
  assert.equal(watch.entities.find(entity => entity.role === 'participant').id,observation.entities[0].id);
  for (const entry of organization.entries) {
    const { quote, source_hash, span:{ start,end } } = entry.source;
    assert.equal(quote,viewing.slice(start,end));
    const [ resolved ] = library.store.validateSources(user,[{record_id:id,version,quote}]);
    assert.equal(source_hash,resolved.source_hash);
  }
  const recalled = library.recall(user,{question:'小林喜欢什么口味？'});
  assert.deepEqual(recalled.evidence.map(item => item.entry_id),[observation.id]);
  assert.equal(library.validateEvidence(user,recalled.evidence),true);
  assert.equal(library.validateEvidence(peer,recalled.evidence),false);
});

test('keeps ordinary writes and disabled captures outside the queue, and admits typed reading on new explicit captures', async t => {
  const { library,user } = fixture(t);
  const { id } = library.store.createRecord(user,{text:viewing},'ordinary');
  assert.equal(library.organization(user,id).organization.status,'not_requested');
  library.setSettings(user,{enabled:false});
  const disabled = library.capture(user,{text:reading},'disabled');
  assert.equal(disabled.organization.status,'not_requested');
  assert.equal(await library.processNext(),false);
  library.setSettings(user,{enabled:true});
  assert.equal(await library.processNext(),false);
  const book = await organize(library,user,reading);
  assert.equal(book.entries[0].type,'book.reading');
  assert.equal(book.entities[0].type,'book');
  const review = await organize(library,user,'I watched a trailer for The Quiet Harbour. I watched the sun set. 我研究了《夜王》，还没有看。','research');
  assert.equal(review.status,'ready');
  assert.deepEqual(review.entries,[]);
  const raw = library.recall(user,{question:'Did I watch The Quiet Harbour?'});
  assert.equal(raw.evidence.some(item => item.entry_type === 'film.watch'),false);
  assert.equal(raw.evidence[0].evidence_kind,'original_note');
  assert.equal(library.recall(user,{question:'What does the trailer mention?'}).evidence[0].evidence_kind,'original_note');
});

test('migrates existing Library settings with built-in Agent reads off and preserves either setting on partial updates', async t => {
  const { library,user,peer,open } = fixture(t);
  library.db.exec('DROP TABLE library_settings; CREATE TABLE library_settings(user_id TEXT PRIMARY KEY, enabled INTEGER NOT NULL)');
  library.db.prepare('INSERT INTO library_settings VALUES(?,0)').run(user);
  const upgraded = open();
  assert.deepEqual(upgraded.settings(peer),{enabled:true,agent_read_enabled:false});
  assert.deepEqual(upgraded.settings(user),{enabled:false,agent_read_enabled:false});
  assert.deepEqual(upgraded.setSettings(user,{agent_read_enabled:true}),{enabled:false,agent_read_enabled:true});
  assert.deepEqual(upgraded.setSettings(user,{enabled:true}),{enabled:true,agent_read_enabled:true});
  const capture = upgraded.capture(user,{text:reading},'pending');
  assert.equal(capture.organization.status,'queued');
  assert.deepEqual(upgraded.setSettings(user,{agent_read_enabled:false}),{enabled:true,agent_read_enabled:false});
  assert.equal(upgraded.organization(user,capture.record.id).organization.status,'queued');
  assert.deepEqual(open().settings(user),{enabled:true,agent_read_enabled:false});
});

test('Library-only recalls retain exact organized evidence and skip unorganized originals', async t => {
  const { library,user } = fixture(t);
  const organized = await organize(library,user,'I watched The Quiet Harbour.','watched');
  const ordinary = library.store.createRecord(user,{text:'I looked at a poster for The Quiet Harbour.'},'ordinary');
  const input = {question:'Did I watch The Quiet Harbour?'};
  const unrestricted = library.recall(user,input);
  assert.equal(unrestricted.evidence.find(item => item.evidence_kind === 'original_note').source.record_id,ordinary.id);
  const restricted = library.recall(user,input,{includeOriginals:false});
  assert.deepEqual(restricted.evidence.map(item => item.source),[organized.entries[0].source]);
  assert.equal(restricted.coverage.original_notes,0);
});

test('reclaims durable leases after a restart and ignores abandoned worker results', async t => {
  let instant = Date.parse(localDate);
  const { library, user, open } = fixture(t,{clock:() => new Date(instant)});
  const capture = library.capture(user,{text:reading},'restart');
  const abandoned = library.claim();
  assert.ok(abandoned.lease);
  const restarted = open();
  assert.equal(await restarted.processNext(),false);
  instant += 31_000;
  assert.equal(await restarted.processNext(),true);
  const organization = restarted.organization(user,capture.record.id).organization;
  assert.equal(organization.status,'ready');
  assert.equal(organization.entries.length,1);
  restarted.updateJob(abandoned,'failed');
  assert.equal(restarted.organization(user,capture.record.id).organization.status,'ready');
});

test('blocks an in-flight stale version and organizes only the edited version', async t => {
  let unblock, entered;
  const began = new Promise(resolve => { entered = resolve; });
  const { library,user } = fixture(t,{extract:async ({text}) => {
    if (text === viewing) { entered(); await new Promise(resolve => { unblock = resolve; }); }
    return extractLibraryCandidates(text);
  }});
  const { record } = library.capture(user,{text:viewing},'edit');
  const running = library.processNext();
  await began;
  const edited = library.store.updateRecord(user,record.id,{text:reading,expected_version:1},'edit-original');
  assert.equal(edited.version,2);
  assert.equal(library.organization(user,record.id).organization.status,'queued');
  unblock();
  await running;
  await library.processNext();
  const { organization } = library.organization(user,record.id);
  assert.deepEqual(organization.entries.map(entry => [entry.source.version,entry.type]),[[2,'book.reading']]);
});

test('leaves same-name subjects unresolved until a live owner confirms an exact relink', async t => {
  const { library,user,peer } = fixture(t);
  const first = await organize(library,user,juliet,'juliet-work');
  const second = await organize(library,user,'Juliet (neighbor) said she prefers mango.','juliet-neighbor');
  const unclear = await organize(library,user,'Juliet told me she prefers tea.','juliet-unqualified');
  assert.equal(unclear.status,'needs_review');
  const review = unclear.review[0];
  assert.equal(review.entry_id,unclear.entries[0].id);
  assert.equal(review.candidates.length,2);
  assert.equal(library.recall(user,{question:'What does Juliet prefer?'}).ambiguous[0].candidates.length,2);
  assert.deepEqual(library.recall(user,{question:'What does Juliet (neighbor) prefer?'}).evidence.map(item => item.entry_id),[second.entries[0].id]);
  const entry = unclear.entries[0], entity = first.entities[0];
  assert.notEqual(entity.id,second.entities[0].id);
  const input = {operation:'relink',target_id:entry.id,expected_revision:entry.revision,entity_id:entity.id};
  const proposal = library.propose(user,input,'proposal','synthetic-token-hash');
  assert.equal(proposal.status,'pending');
  assert.equal(proposal.entity.id,entity.id);
  assert.throws(() => library.confirm(peer,proposal.id,'cross-owner'),{status:404});
  assert.throws(() => library.confirm(user,proposal.id,'confirm',() => false),{code:'scope_denied'});
  const result = library.confirm(user,proposal.id,'confirm',hash => hash === 'synthetic-token-hash');
  assert.equal(result.status,'applied');
  assert.equal(result.entry.revision,2);
  assert.equal(result.entry.entities[0].id,entity.id);
  assert.deepEqual(library.confirm(user,proposal.id,'confirm'),result);
  assert.equal(library.organization(user,entry.source.record_id).organization.status,'ready');
  assert.equal(library.entity(user,entity.id).entries.length,2);
});

test('does not equate an unqualified name with one existing person across captures', async t => {
  const { library,user } = fixture(t);
  const original = await organize(library,user,viewing,'viewing');
  const followup = await organize(library,user,'小林告诉我最近少吃甜食。今天我看了《同一张票》。','followup');
  const unresolved = followup.entries.find(entry => entry.type === 'person.observation');
  const person = original.entities.find(entity => entity.type === 'person');
  assert.equal(followup.status,'needs_review');
  assert.deepEqual(followup.review[0].candidates.map(candidate => candidate.id),[person.id]);
  assert.deepEqual(unresolved.entities,[]);
  assert.equal(library.entity(user,person.id).entries.length,2);
  assert.ok(library.recall(user,{question:'小林喜欢什么？'}).evidence.some(item =>
    item.evidence_kind === 'original_note' && item.source.record_id === unresolved.source.record_id));
  assert.ok(library.recall(user,{question:'偏好',entity_ids:[person.id]}).evidence.every(item =>
    item.source.record_id !== unresolved.source.record_id));
});

test('keeps unattributed speech, hedges, and generic companions out of People', async t => {
  const { library,user } = fixture(t);
  const fragments = await organize(library,user,
    '设计已经讨论过了，接口看起来有些问题。\n这只是一个例子，客人说我应该明天去。\n林舟说每个人都有不同的选择。\n有人告诉我这个办法更快。\n引用：\n季宁告诉我她喜欢花茶。',
    'ungrounded-people');
  assert.deepEqual(fragments.entries,[]);
  const watch = await organize(library,user,'我和老朋友看了《海风》。','generic-companion');
  assert.deepEqual(watch.entities.map(entity => entity.type),['film']);
  assert.deepEqual(library.search(user,{entity_type:'person'}).entries,[]);
  assert.equal(library.recall(user,{question:'接口'}).evidence[0].evidence_kind,'original_note');
});

test('keeps a first-hand report and its exact quote across Chinese commas', async t => {
  const { library,user } = fixture(t);
  const text = '读完小说以后，但小林跟我说，他以前喜欢咖啡，但现在戒了。';
  const observation = (await organize(library,user,text,'first-hand-report')).entries[0];
  assert.equal(observation.evidence_kind,'self_report');
  assert.equal(observation.fields.subject,'小林');
  assert.equal(observation.source.quote,'但小林跟我说，他以前喜欢咖啡，但现在戒了。');
  assert.equal(observation.source.quote,text.slice(observation.source.span.start,observation.source.span.end));
});

test('starts a separate report when a later clause names a different speaker', async t => {
  const { library,user } = fixture(t);
  const text = '小林告诉我，她以前喜欢咖啡，但现在戒了，张华跟我说，他喜欢喝茶。';
  const result = await organize(library,user,text,'two-speakers');
  const quotes = result.entries.sort((a,b) => a.source.span.start - b.source.span.start)
    .map(entry => [entry.fields.subject,entry.source.quote]);
  assert.deepEqual(quotes,[
    ['小林','小林告诉我，她以前喜欢咖啡，但现在戒了'],
    ['张华','张华跟我说，他喜欢喝茶。'],
  ]);
});

test('filters ungrounded legacy observations and honors explicit owner associations', async t => {
  const text = '接口看起来有问题。';
  const { library,user,open } = fixture(t,{ extract:({text:source}) => source !== text ? extractLibraryCandidates(source) : [{
    type:'person.observation',primary:{type:'person',name:'接口'},participants:[],
    start:0,end:text.length,evidence_kind:'observation',summary:text,fields:{subject:'接口',observation:'有问题。'},
  }] });
  const { record } = library.capture(user,{text},'legacy');
  await library.processNext();
  const old = library.db.prepare("SELECT e.id entry_id, l.entity_id FROM library_entries e JOIN library_links l ON l.entry_id=e.id WHERE e.record_id=?").get(record.id);
  const correct = library.propose(user,{operation:'correct',target_id:old.entry_id,expected_revision:1,summary:'A synthetic issue was observed.'},'legacy-correct');
  library.confirm(user,correct.id,'confirm-correct');
  const person = (await organize(library,user,'小林告诉我她喜欢咖啡。','named-person')).entities[0];
  const relink = library.propose(user,{operation:'relink',target_id:old.entry_id,expected_revision:2,entity_id:person.id},'legacy-relink');
  library.confirm(user,relink.id,'confirm-relink');
  library.db.prepare('UPDATE library_entries SET type_version=1 WHERE id=?').run(old.entry_id);
  const upgraded = open();
  assert.ok(upgraded.entity(user,person.id).entries.some(entry => entry.id === old.entry_id));
  assert.equal(upgraded.store.getRecord(user,record.id).record.text,text);
  const unsupported = (await organize(upgraded,user,text,'unsupported-legacy')).entries[0];
  const summaryOnly = upgraded.propose(user,{operation:'correct',target_id:unsupported.id,expected_revision:1,summary:'A second synthetic issue.'},'summary-only');
  upgraded.confirm(user,summaryOnly.id,'confirm-summary-only');
  upgraded.db.prepare('UPDATE library_entries SET type_version=1 WHERE id=?').run(unsupported.id);
  const hiddenID = unsupported.source.record_id;
  assert.throws(() => upgraded.entity(user,unsupported.entities[0].id),{status:404});
  assert.deepEqual(upgraded.organization(user,hiddenID).organization.entries,[]);
  const hiddenRecord = upgraded.store.getRecord(user,hiddenID).record;
  assert.equal(upgraded.decorate(user,hiddenRecord).library_organization.entry_count,0);
  assert.equal(hiddenRecord.text,text);
  assert.ok(upgraded.recall(user,{question:'接口'}).evidence.some(item => item.evidence_kind === 'original_note' && item.source.record_id === hiddenID));
});

test('keeps a legacy film entry while omitting its generic person association', async t => {
  const { library,user } = fixture(t);
  const note = await organize(library,user,'我和小林看了《海风》。','legacy-film');
  const old = note.entities.find(entity => entity.type === 'person');
  library.db.prepare('UPDATE library_entities SET name=?,name_key=? WHERE id=?').run('老朋友','老朋友',old.id);
  const correction = library.propose(user,{operation:'correct',target_id:note.entries[0].id,expected_revision:1,summary:'A synthetic viewing.'},'film-edit');
  library.confirm(user,correction.id,'confirm-film-edit');
  assert.deepEqual(library.search(user,{entity_type:'person'}).entities,[]);
  assert.throws(() => library.entity(user,old.id),{status:404});
  assert.deepEqual(library.search(user,{entity_type:'film'}).entries[0].entities.map(entity => entity.type),['film']);
});

test('distinguishes an explicit Chinese observation and preserves an adjacent impression as an exact span', async t => {
  const { library,user } = fixture(t);
  const personal = '今天观察到小林喜欢吃冰淇淋。';
  const observation = (await organize(library,user,personal,'observed')).entries[0];
  assert.equal(observation.type,'person.observation');
  assert.equal(observation.evidence_kind,'observation');
  assert.equal(observation.fields.subject,'小林');
  assert.equal(observation.source.quote,personal);
  const original = '昨天我看了《夜王》。我最喜欢结尾。';
  const watch = (await organize(library,user,original,'impression')).entries[0];
  assert.equal(watch.type,'film.watch');
  assert.equal(watch.fields.impression,'我最喜欢结尾。');
  assert.equal(watch.source.quote,original);
});

test('isolates search cursors and invalidates read evidence on correction, exclusion, and Trash', async t => {
  const { library,user,peer } = fixture(t);
  const book = await organize(library,user,reading,'book');
  await organize(library,user,viewing,'viewing');
  const page = library.search(user,{limit:1});
  assert.ok(page.next_cursor);
  assert.equal(library.search(user,{cursor:page.next_cursor,limit:1}).entries.length,1);
  assert.throws(() => library.search(peer,{cursor:page.next_cursor,limit:1}),{code:'invalid_cursor'});
  assert.throws(() => library.search(user,{query:'other',cursor:page.next_cursor}),{code:'invalid_cursor'});

  const bookEntry = book.entries[0];
  const evidence = library.recall(user,{question:'What did I read?',entry_types:['book.reading']}).evidence;
  const payload = {operation:'correct',target_id:bookEntry.id,expected_revision:1,summary:'Corrected synthetic summary.'};
  const correction = library.propose(user,payload,'correct');
  const otherCorrection = library.propose(user,{...payload,summary:'Alternative synthetic summary.'},'correct-2');
  const firstConfirmation = library.confirm(user,correction.id,'confirm-correct');
  assert.equal(firstConfirmation.entry.summary,payload.summary);
  assert.throws(() => library.confirm(user,otherCorrection.id,'confirm-other'),{code:'version_conflict'});
  const nextCorrection = library.propose(user,{...payload,expected_revision:2,summary:'New current summary.'},'correct-next');
  library.confirm(user,nextCorrection.id,'confirm-next');
  assert.deepEqual(library.confirm(user,correction.id,'confirm-correct'),firstConfirmation);
  assert.throws(() => library.search(user,{cursor:page.next_cursor,limit:1}),{code:'cursor_expired'});
  assert.equal(library.validateEvidence(user,evidence),false);
  const updatedEvidence = library.recall(user,{question:'What did I read?'}).evidence;
  assert.equal(library.validateEvidence(user,updatedEvidence),true);

  const recordID = bookEntry.source.record_id;
  const exclusion = library.propose(user,{operation:'exclude_source',target_id:recordID,expected_revision:1},'exclude');
  assert.equal(library.confirm(user,exclusion.id,'confirm-exclusion').status,'applied');
  assert.throws(() => library.capture(user,{text:reading},'book',{ownerView:false}),{status:404});
  assert.throws(() => library.change(user,exclusion.id,{ownerView:false}),{status:404});
  assert.equal(library.organization(user,recordID).organization.excluded,true);
  assert.equal(library.store.getRecord(user,recordID).record.text,reading);
  assert.equal(library.validateEvidence(user,updatedEvidence),false);
  assert.deepEqual(library.search(user,{entry_type:'book.reading'}).entries,[]);

  const watch = library.search(user,{entry_type:'film.watch'}).entries[0];
  library.store.deleteRecord(user,watch.source.record_id,{expected_version:1},'trash-viewing');
  assert.deepEqual(library.search(user,{}).entries,[]);
  assert.equal(library.validateEvidence(user,[watch]),false);
});

test('enforces the recall byte budget for multibyte exact quotes', async t => {
  const { library,user } = fixture(t);
  await organize(library,user,viewing,'viewing');
  const recall = library.recall(user,{question:'小林喜欢什么口味？',byte_budget:512});
  assert.ok(Buffer.byteLength(JSON.stringify(recall)) <= 512);
  assert.equal(recall.coverage.truncated,true);
});

test('does not call an external extraction hook without consent and discards results after revocation', async t => {
  let release, entered, calls = 0;
  const started = new Promise(resolve => { entered = resolve; });
  const consent = { ai_processing:false, disclosure:{ version:'synthetic-disclosure' }, updated_at:null };
  const { library,user } = fixture(t,{
    externalExtraction:true,
    privacy:{ read:() => ({ ...consent }) },
    extract:async ({text}) => {
      calls++;
      entered();
      await new Promise(resolve => { release = resolve; });
      return extractLibraryCandidates(text);
    },
  });
  const local = await organize(library,user,reading,'local-only');
  assert.equal(local.status,'ready');
  assert.equal(calls,0);
  consent.ai_processing = true;
  const { record } = library.capture(user,{text:viewing},'retired-consent');
  const active = library.processNext();
  await started;
  consent.ai_processing = false;
  release();
  await active;
  assert.equal(calls,1);
  assert.equal(library.organization(user,record.id).organization.status,'not_requested');
  assert.equal(library.store.getRecord(user,record.id).record.text,viewing);
});

test('uses the saved version time for historical evidence and does not substitute an old edit', async t => {
  const { library,user } = fixture(t);
  const { record } = library.capture(user,{text:'I watched The Quiet Harbour.',captured_at:localDate},'historical');
  await library.processNext();
  const known_before = new Date(Date.parse(record.created_at) + 1).toISOString();
  assert.equal(library.recall(user,{question:'Did I watch a film?',known_before}).evidence.length,1);
  await setTimeout(3);
  library.store.updateRecord(user,record.id,{ text:reading,expected_version:1 },'later-edit');
  await library.processNext();
  assert.equal(library.recall(user,{question:'What did I read?',known_before}).evidence.length,0);
  assert.equal(library.recall(user,{question:'What did I read?'}).evidence.length,1);
});

test('purges derived data with expired originals and removes all remaining account Library data on erasure', async t => {
  let instant = Date.parse(localDate);
  const { library,user,peer } = fixture(t,{clock:() => new Date(instant)});
  const organized = await organize(library,user,reading,'purge');
  await organize(library,peer,reading,'peer-retained');
  const entry = organized.entries[0], recordID = entry.source.record_id;
  const proposal = library.propose(user,{operation:'correct',target_id:entry.id,expected_revision:1,summary:'Private synthetic proposal.'},'pending');
  library.store.deleteRecord(user,recordID,{expected_version:1},'trash');
  instant += 8 * 86_400_000;
  library.store.recordTrash.purgeExpired();
  assert.throws(() => library.change(user,proposal.id),{status:404});
  assert.throws(() => library.entity(user,organized.entities[0].id),{status:404});
  assert.throws(() => library.capture(user,{text:reading},'purge'),{status:410});
  const retained = await organize(library,user,viewing,'erase');
  assert.equal(retained.status,'ready');
  const privacy = new AccountPrivacy({ store:library.store, config:configuration({ TORMIE_DATA_DIR:library.store.directory }) });
  assert.deepEqual(privacy.erase(user),{deleted:true,backup_retention_days:30});
  assert.equal(library.search(user,{}).entries.length,0);
  assert.equal(library.search(peer,{}).entries.length,1);
});
