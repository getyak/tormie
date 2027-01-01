import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { Store } from '../../server/store.mjs';
import { RunFailure } from '../../server/run-failure.mjs';
import { Library } from '../../server/library.mjs';
import { AccountPrivacy } from '../../server/privacy.mjs';
import { configuration } from '../../server/config.mjs';
import { libraryAgentResult, viewing, reading, juliet } from '../fixtures/library-agent.mjs';

const localDate = '2026-11-18T18:00:00Z';

function enableOrganization(library, user) {
  const disclosure_version = library.privacy.disclosure().version;
  library.setSettings(user,{ enabled:true, disclosure_version });
}

function fixture(t, { clock, organize = libraryAgentResult, enroll = true } = {}) {
  const directory = mkdtempSync(join(tmpdir(),'tormie-library-'));
  const config = configuration({
    TORMIE_DATA_DIR:directory, TORMIE_AI_PROVIDER:'deepseek',
    DEEPSEEK_API_KEY:'synthetic-key', DEEPSEEK_BASE_URL:'https://model.example.invalid'
  });
  let store;
  const open = () => {
    store?.close();
    store = new Store(directory, { clock });
    const privacy = new AccountPrivacy({ store, config });
    const library = new Library(store,{ clock, organize, privacy });
    store.library = library;
    return library;
  };
  const library = open();
  const user = store.createUser('library@example.invalid','synthetic-password').id;
  const peer = store.createUser('library-peer@example.invalid','synthetic-password').id;
  if (enroll) {
    const disclosure_version = library.privacy.disclosure().version;
    for (const owner of [user, peer]) {
      library.privacy.update(owner,{ ai_processing:true, voice_transcription:false, disclosure_version });
      enableOrganization(library,owner);
    }
  }
  t.after(() => { store.close(); rmSync(directory,{ recursive:true, force:true }); });
  return { library,user,peer,open };
}

test('A-07 imported words skip all automatic capture hooks while handwritten text keeps its settings', async t => {
  const { library, user } = fixture(t);
  const calls = [];
  library.store.taskInbox = { capture() { calls.push('task'); } };
  library.store.proactive = { paused: () => false, capture() { calls.push('reply'); } };
  library.store.panels = { enqueue() { calls.push('panel'); } };
  const input = { text:viewing, meta:{ source:'ios', text_layer:'original_text', capture_mode:'save_only' }, task_capture:'digest' };
  const saved = library.capture(user, input, 'detached-import');
  assert.equal(saved.record.text, viewing);
  assert.equal(saved.organization.status, 'not_requested');
  assert.equal(await library.processNext(), false);
  assert.deepEqual(calls, []);
  const ordinary = library.capture(user, { text:viewing }, 'handwritten');
  assert.equal(ordinary.organization.status, 'queued');
  assert.deepEqual(calls, ['task','reply','panel']);
});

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
  const people = (owner, actor, title) => library.collections.browse(owner, {category:'person',title}, library.collections.types(owner), actor).items;
  const [card] = people(user,'owner');
  assert.deepEqual(card.source,observation.source);
  assert.equal(card.evidence_kind,'self_report');
  assert.deepEqual(people(user,'owner',card.title)[0].source,observation.source);
  assert.equal(people(user,'agent')[0].source.quote,undefined);
  assert.deepEqual(people(peer,'owner'),[]);
  assert.equal(watch.fields.occurred_on,'2026-11-19');
  assert.equal(watch.entities.find(entity => entity.role === 'participant').id,observation.entities[0].id);
  for (const entry of organization.entries) {
    const { quote, source_hash, span:{ start,end } } = entry.source;
    assert.equal(quote,viewing.slice(start,end));
    const [ resolved ] = library.store.validateSources(user,[{record_id:id,version,quote}]);
    assert.equal(source_hash,resolved.source_hash);
  }
  // A name can point to several kinds of evidence. Only the caller narrows the type.
  assert.equal(library.recall(user,{question:'小林喜欢什么口味？'}).evidence.length,2);
  assert.equal(library.recall(user,{question:'What films have I watched?'}).evidence.length,0);
  const recalled = library.recall(user,{question:'小林喜欢什么口味？',entry_types:['person.observation']});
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
  enableOrganization(library,user);
  assert.equal(await library.processNext(),false);
  const book = await organize(library,user,reading);
  assert.equal(book.entries[0].type,'book.reading');
  assert.equal(book.entities[0].type,'book');
  const review = await organize(library,user,'I watched a trailer for The Quiet Harbour. I watched the sun set. 我研究了《夜王》，还没有看。','research');
  assert.equal(review.status,'ready');
  assert.deepEqual(review.entries,[]);
  const raw = library.recall(user,{question:'Did I watch The Quiet Harbour?',terms:['The Quiet Harbour']});
  assert.equal(raw.evidence.some(item => item.entry_type === 'film.watch'),false);
  assert.equal(raw.evidence[0].evidence_kind,'original_note');
  assert.equal(library.recall(user,{question:'What does the trailer mention?',terms:['trailer']}).evidence[0].evidence_kind,'original_note');
});

test('retires legacy queued work and requires new enrollment while preserving existing entries', async t => {
  const { library,user,peer,open } = fixture(t);
  const existing = await organize(library,user,'I watched The Quiet Harbour.','legacy-finished');
  const legacyCapture = library.capture(user,{text:reading},'legacy-pending');
  library.db.exec('DROP TABLE library_settings; CREATE TABLE library_settings(user_id TEXT PRIMARY KEY, enabled INTEGER NOT NULL)');
  library.db.prepare('INSERT INTO library_settings VALUES(?,1)').run(user);
  library.db.exec('ALTER TABLE library_jobs DROP COLUMN agent_disclosure');
  const upgraded = open();
  assert.deepEqual(upgraded.settings(peer),{enabled:false,agent_read_enabled:false});
  assert.deepEqual(upgraded.settings(user),{enabled:false,agent_read_enabled:false});
  assert.equal(upgraded.organization(user,legacyCapture.record.id).organization.status,'not_requested');
  assert.equal(upgraded.capture(user,{text:reading},'legacy-pending').organization.status,'not_requested');
  assert.equal(upgraded.search(user,{}).entries[0].id,existing.entries[0].id);
  assert.deepEqual(upgraded.setSettings(user,{agent_read_enabled:true}),{enabled:false,agent_read_enabled:true});
  enableOrganization(upgraded,user);
  assert.deepEqual(upgraded.settings(user),{enabled:true,agent_read_enabled:true});
  assert.equal(await upgraded.processNext(),false);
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
  const input = {question:'Did I watch The Quiet Harbour?',terms:['The Quiet Harbour']};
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

test('blocks an in-flight stale version without scheduling the edit', async t => {
  let unblock, entered;
  const began = new Promise(resolve => { entered = resolve; });
  const { library,user } = fixture(t,{organize:async ({text}) => {
    if (text === viewing) { entered(); await new Promise(resolve => { unblock = resolve; }); }
    return libraryAgentResult({text});
  }});
  const { record } = library.capture(user,{text:viewing},'edit');
  const running = library.processNext();
  await began;
  const edited = library.store.updateRecord(user,record.id,{text:reading,expected_version:1},'edit-original');
  assert.equal(edited.version,2);
  assert.equal(library.organization(user,record.id).organization.status,'not_requested');
  unblock();
  await running;
  assert.equal(await library.processNext(),false);
  assert.deepEqual(library.organization(user,record.id).organization.entries,[]);
});

test('leaves same-name subjects unresolved until a live owner confirms an exact relink', async t => {
  const { library,user,peer } = fixture(t);
  const first = await organize(library,user,juliet,'juliet-work');
  const second = await organize(library,user,'Juliet (neighbor) said she prefers mango.','juliet-neighbor');
  const unclear = await organize(library,user,'Juliet said she prefers tea.','juliet-unqualified');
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

test('reuses one matching named person across an independent capture', async t => {
  const { library,user } = fixture(t);
  const original = await organize(library,user,viewing,'viewing');
  const followup = await organize(library,user,'小林说最近少吃甜食。','followup');
  const person = original.entities.find(entity => entity.type === 'person');
  assert.equal(followup.status,'ready');
  assert.equal(followup.entities[0].id,person.id);
  assert.equal(library.entity(user,person.id).entries.length,3);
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
  const updatedEvidence = library.recall(user,{question:'What did I read?',entry_types:['book.reading']}).evidence;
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
  const recall = library.recall(user,{question:'小林喜欢什么口味？',entry_types:['person.observation'],byte_budget:512});
  assert.ok(Buffer.byteLength(JSON.stringify(recall)) <= 512);
  assert.equal(recall.coverage.truncated,true);
});

test('preserves the original and discards an Agent result after consent is revoked', async t => {
  let release, entered, calls = 0;
  const started = new Promise(resolve => { entered = resolve; });
  const { library,user } = fixture(t,{
    enroll:false,
    organize:async ({text}) => {
      calls++;
      entered();
      await new Promise(resolve => { release = resolve; });
      return libraryAgentResult({text});
    },
  });
  const disclosure_version = library.privacy.disclosure().version;
  assert.throws(() => enableOrganization(library,user),{code:'ai_consent_required'});
  const saved = library.capture(user,{text:reading},'without-consent');
  assert.equal(saved.organization.status,'not_requested');
  assert.equal(await library.processNext(),false);
  assert.equal(calls,0);
  library.privacy.update(user,{ ai_processing:true, voice_transcription:false, disclosure_version });
  enableOrganization(library,user);
  const { record } = library.capture(user,{text:viewing},'retired-consent');
  const active = library.processNext();
  await started;
  library.privacy.update(user,{ ai_processing:false, voice_transcription:false, disclosure_version });
  release();
  await active;
  assert.equal(calls,1);
  assert.equal(library.organization(user,record.id).organization.status,'not_requested');
  assert.equal(library.store.getRecord(user,record.id).record.text,viewing);
});

test('invalid Agent evidence exhausts retries without creating entries from a recognizable note', async t => {
  let instant = Date.parse(localDate);
  const { library,user } = fixture(t,{
    clock:() => new Date(instant),
    organize:async () => libraryAgentResult({text:viewing})
  });
  const {record} = library.capture(user,{text:reading},'unrelated-evidence');
  for (let attempt = 0; attempt < 3; attempt++) {
    assert.equal(await library.processNext(),true);
    instant += 5000;
  }
  assert.equal(await library.processNext(),false);
  const {organization} = library.organization(user,record.id);
  assert.equal(organization.status,'failed');
  assert.deepEqual(organization.entries,[]);
  assert.equal(library.store.getRecord(user,record.id).record.text,reading);
});

test('uses the saved version time for historical evidence and does not substitute an old edit', async t => {
  const { library,user } = fixture(t);
  const { record } = library.capture(user,{text:'I watched The Quiet Harbour.',captured_at:localDate},'historical');
  await library.processNext();
  const known_before = new Date(Date.parse(record.created_at) + 1).toISOString();
  assert.equal(library.recall(user,{question:'Did I watch a film?',entry_types:['film.watch'],known_before}).evidence.length,1);
  await setTimeout(3);
  library.store.updateRecord(user,record.id,{ text:reading,expected_version:1 },'later-edit');
  assert.equal(await library.processNext(),false);
  assert.equal(library.recall(user,{question:'What did I read?',entry_types:['book.reading'],known_before}).evidence.length,0);
  assert.equal(library.recall(user,{question:'What did I read?',entry_types:['book.reading']}).evidence.length,0);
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

test('literal relative days override a mistaken offset and broad dates keep capture precision',async t=>{
  const {library,user}=fixture(t,{organize:async({text})=>({
    entries:[{type:'film.watch',primary:{type:'film',name:'North'},quote:text,summary:text,
      evidence_kind:'direct_experience',fields:{title:'North'},date:text.split('，')[0],day_offset:6}],collections:[]
  })});
  for(const [word,day] of [['昨天','2026-11-18'],['今天','2026-11-19'],['上周',null]]){
    const {record}=library.capture(user,{text:word+'，我看了 North。',captured_at:localDate,meta:{timezone:'Asia/Shanghai'}},'watch-'+word);
    await library.processNext();
    const row=library.store.db.prepare('SELECT fields FROM library_entries WHERE record_id=?').get(record.id);
    assert.ok(row);
    const fields=JSON.parse(row.fields);
    assert.equal(fields.occurred_on??null,day);
    assert.equal(fields.date_precision,day?'day':'capture');
  }
});

test('collection and People search falls back to segmented descriptive terms only when no literal phrase matches', t => {
  const { library,user,peer } = fixture(t,{enroll:false});
  library.collections.settings(user,{mode:'read'});
  const save = profile => library.contacts.decide(user,'save',{profile:{alias:'',tags:[],relationship:'',company:'',email:'',phone:'',notes:'',...profile}},randomUUID());
  save({name:'林知秋',alias:'小秋',relationship:'跑友',notes:'喜欢桂花茶，周末常去桥头茶馆。'});
  save({name:'陈默',alias:'Xiao Qiu',relationship:'同事',notes:'喜欢摄影，上次一起去青岛拍渡轮。'});
  save({name:'周予安',relationship:'邻居',notes:'帮我照看猫，搬家时送过陶瓷盖子。'});
  const names = query => library.contacts.search(user,{query}).items.map(item=>item.profile.name);
  assert.deepEqual(names('小秋'),['林知秋']);
  assert.deepEqual(names('桂花茶'),['林知秋']);
  assert.deepEqual(names('喜欢桂花茶的跑友'),['林知秋']);
  assert.deepEqual(names('那个喜欢桂花茶的朋友'),['林知秋']);
  assert.deepEqual(names('摄影 同事'),['陈默']);
  assert.deepEqual(names('邻居 猫'),['周予安']);
  assert.deepEqual(names('咖啡'),[]);
  assert.deepEqual(library.contacts.search(peer,{query:'桂花茶'}).items,[]);
});

test('Library recall resolves unambiguous People aliases in questions and explicit terms when collections are readable', async t => {
  const { library,user } = fixture(t,{organize:async({text})=>({
    entries:[{type:'person.observation',primary:{type:'person',name:'林知秋'},evidence_kind:'self_report',
      summary:'喜欢桂花茶',quote:text,fields:{subject:'林知秋',observation:'喜欢桂花茶'}}],collections:[]
  })});
  const blank = {alias:'',tags:[],relationship:'',company:'',email:'',phone:'',notes:''};
  library.collections.settings(user,{mode:'read'});
  library.contacts.decide(user,'save',{profile:{...blank,name:'林知秋',alias:'小秋'}},randomUUID());
  library.contacts.decide(user,'save',{profile:{...blank,name:'陈默',alias:'阿默'}},randomUUID());
  library.capture(user,{text:'林知秋喜欢桂花茶。'},'organized-alias');
  await library.processNext();
  const structured = library.recall(user,{question:'小秋喜欢什么？'});
  assert.equal(structured.evidence.length,1);
  assert.equal(structured.evidence[0].entry_type,'person.observation');
  const rawNote = library.store.createRecord(user,{text:'陈默喜欢摄影。'},'raw-alias');
  const raw = library.recall(user,{question:'阿默喜欢什么？',terms:['阿默']});
  assert.equal(raw.evidence.length,1);
  assert.equal(raw.evidence[0].evidence_kind,'original_note');
  assert.equal(raw.evidence[0].source.record_id,rawNote.id);
  library.collections.settings(user,{mode:'off'});
  assert.equal(library.recall(user,{question:'小秋喜欢什么？',terms:['小秋']}).evidence.length,0);
  library.collections.settings(user,{mode:'read'});
  library.contacts.decide(user,'save',{profile:{...blank,name:'林秋',alias:'小秋'}},randomUUID());
  assert.equal(library.recall(user,{question:'小秋喜欢什么？',terms:['小秋']}).evidence.length,0);
});

test('Library search matches multi-term queries across summary and structured field values', async t => {
  const { library, user } = fixture(t,{organize:async({text})=>({
    entries:[{type:'film.watch',primary:{type:'film',name:'夜王'},evidence_kind:'direct_experience',
      summary:'今晚看了夜王',quote:text,fields:{title:'夜王',impression:'难忘的结尾'}}],collections:[]
  })});
  library.capture(user,{text:'今晚看了夜王，难忘的结尾。'},'fields-search');
  await library.processNext();
  assert.equal(library.search(user,{query:'结尾'}).entries.length,1);
  assert.equal(library.search(user,{query:'夜王 结尾'}).entries.length,1);
  assert.equal(library.search(user,{query:'夜王 咖啡'}).entries.length,0);
});

test('Library search resolves saved People aliases and respects collection access', async t => {
  const { library, user } = fixture(t);
  await organize(library,user,juliet,'juliet-alias');
  library.collections.settings(user,{mode:'read'});
  library.contacts.decide(user,'save',{
    profile:{name:'Juliet',alias:'Jules',tags:[],relationship:'',company:'',email:'',phone:'',notes:''}
  },randomUUID());
  assert.equal(library.search(user,{query:'Jules mint'}).entries.length,1);
  assert.equal(library.search(user,{query:'Jules'}).entries.length,1);
  assert.equal(library.search(user,{query:'Jules coffee'}).entries.length,0);
  library.collections.settings(user,{mode:'off'});
  assert.equal(library.search(user,{query:'Jules mint'}).entries.length,0);
});

test('Library recall uses local concepts for unfiltered questions without widening literal terms', t => {
  const { library, user, peer } = fixture(t);
  const raw = library.store.createRecord(user, { text: '最近晚上总是失眠，白天也没有精神。' }, 'raw-sleep-concept');
  const recall = library.recall(user, { question: 'sleep quality' });
  assert.equal(recall.evidence.length, 1);
  assert.equal(recall.evidence[0].evidence_kind, 'original_note');
  assert.equal(recall.evidence[0].source.record_id, raw.id);
  assert.match(recall.evidence[0].source.quote, /失眠/);
  assert.equal(library.validateEvidence(user, recall.evidence), true);
  assert.equal(library.recall(user, { question: 'sleep quality coffee' }).evidence.length, 0);
  assert.equal(library.recall(user, { question: 'sleep quality', terms: ['sleep quality'] }).evidence.length, 0);
  assert.equal(library.recall(user, { question: 'sleep quality', entry_types: ['person.observation'] }).evidence.length, 0);
  assert.equal(library.recall(peer, { question: 'sleep quality' }).evidence.length, 0);
});

test('Library search falls back once to shared concepts without widening direct or alias results', async t => {
  const organize = async ({ text }) => {
    const entry = (type, primary, evidence_kind, summary, fields) => ({ entries:[{ type, primary, evidence_kind, summary, quote:text, fields }], collections:[] });
    if (text.includes('夜王')) return entry('film.watch', { type:'film', name:'夜王' }, 'direct_experience', '今晚看了夜王', { title:'夜王', impression:'难忘的结尾' });
    if (text.includes('失眠')) return entry('person.observation', { type:'person', name:'林知秋' }, 'self_report', '最近总是失眠', { subject:'林知秋', observation:'晚上睡不好，想调整作息' });
    if (text.includes('跳槽')) return entry('person.observation', { type:'person', name:'周予安' }, 'self_report', '准备跳槽换方向', { subject:'周予安', observation:'准备跳槽换方向' });
    if (text.includes('换工作')) return entry('person.observation', { type:'person', name:'陈默' }, 'self_report', '已经换工作', { subject:'陈默', observation:'已经换工作' });
    return { entries:[], collections:[] };
  };
  const { library, user, peer } = fixture(t, { organize });
  for (const [text, key] of [
    ['今晚看了夜王，难忘的结尾。', 'lib-concept-film'],
    ['林知秋最近总是失眠，晚上睡不好，想调整作息。', 'lib-concept-sleep'],
    ['周予安最近准备跳槽换方向。', 'lib-concept-career-a'],
    ['陈默已经换工作，重新开始。', 'lib-concept-career-b'],
  ]) {
    library.capture(user, { text }, key);
    assert.equal(await library.processNext(), true);
  }
  const search = (query, extra = {}) => library.search(user, { query, ...extra });
  assert.deepEqual(search('结尾').entries.map(entry => entry.summary), ['今晚看了夜王']);
  assert.equal(search('结尾').entries[0].match_kind, undefined);
  const concept = search('sleep quality');
  assert.deepEqual(concept.entries.map(entry => entry.summary), ['最近总是失眠']);
  assert.equal(concept.entries[0].match_kind, 'concept');
  assert.deepEqual(search('sleep quality coffee').entries, []);
  const direct = search('换工作');
  assert.deepEqual(direct.entries.map(entry => entry.summary), ['已经换工作']);
  assert.equal(direct.entries[0].match_kind, undefined);
  const both = search('job search');
  assert.deepEqual(both.entries.map(entry => entry.summary).sort(), ['准备跳槽换方向', '已经换工作'].sort());
  assert.ok(both.entries.every(entry => entry.match_kind === 'concept'));
  const first = search('job search', { limit: 1 });
  assert.equal(first.entries.length, 1);
  assert.ok(first.next_cursor);
  const second = search('job search', { limit: 1, cursor: first.next_cursor });
  assert.equal(second.entries.length, 1);
  assert.equal(second.next_cursor, null);
  assert.deepEqual([first.entries[0].summary, second.entries[0].summary].sort(), ['准备跳槽换方向', '已经换工作'].sort());
  assert.ok([first.entries[0], second.entries[0]].every(entry => entry.match_kind === 'concept'));
  library.collections.settings(user, { mode: 'off' });
  assert.equal(search('job search').entries.length, 2);
  assert.deepEqual(library.search(peer, { query: 'sleep quality' }).entries, []);
});

test('structured collection entries resolve saved People aliases and relationships', t => {
  const { library, user } = fixture(t);
  library.collections.settings(user,{mode:'read'});
  library.contacts.decide(user,'save',{
    profile:{name:'林知秋',alias:'小秋',tags:[],relationship:'跑友',company:'',email:'',phone:'',notes:''}
  },randomUUID());
  library.collections.write(user,'put',{
    category:'film',title:'桂花茶之夜',summary:'林知秋推荐的电影',fields_json:JSON.stringify({status:'Want to watch'})
  },'owner');
  const browse=query=>library.collections.browse(user,{query,category:'film'},library.collections.types(user),'owner').items;
  assert.deepEqual(browse('小秋').map(item=>item.title),['桂花茶之夜']);
  assert.deepEqual(browse('跑友').map(item=>item.title),['桂花茶之夜']);
  assert.equal(browse('小秋 咖啡').length,0);
  assert.deepEqual(browse('林知秋').map(item=>item.title),['桂花茶之夜']);
  library.collections.write(user,'put',{
    category:'book',title:'生日备忘',summary:'生日准备的伴手礼',fields_json:JSON.stringify({status:'Reading'})
  },'owner');
  const books=library.collections.browse(user,{query:'birthday souvenir',category:'book'},library.collections.types(user),'owner').items;
  assert.deepEqual(books.map(item=>item.title),['生日备忘']);
  assert.equal(books[0].match_kind,'concept');
  library.collections.settings(user,{mode:'off'});
  assert.equal(browse('小秋').length,0);
  assert.deepEqual(browse('林知秋').map(item=>item.title),['桂花茶之夜']);
});

test('non-retryable organization refusals stop without resubmitting the note', async t => {
  let calls=0;
  const {library,user}=fixture(t,{organize:async()=>{
    calls++;
    throw new RunFailure('provider_rejected','Synthetic refusal');
  }});
  const {record}=library.capture(user,{text:viewing},'rejected');
  await library.processNext();
  const job=library.store.db.prepare('SELECT status FROM library_jobs WHERE record_id=?').get(record.id);
  assert.equal(job.status,'failed');
  assert.equal(await library.processNext(),false);
  assert.equal(calls,1);
});

test('a People card opens its own spelling when both simplified and traditional names exist', t => {
  const {library,user} = fixture(t);
  const add = title => library.collections.write(user,'put',{
    category:'person',title,summary:title+'的记录',fields_json:'{}'
  },'owner');
  const read = title => library.collections.browse(user,{category:'person',title},library.collections.types(user),'owner')
    .items.map(item=>item.title);
  add('陳明');
  assert.deepEqual(read('陈明'),['陳明']);
  add('陈明');
  for (const name of ['陳明','陈明']) assert.deepEqual(read(name),[name]);
});

test('the same person and cited version stay a single reviewable entry, including after a profile save', async t => {
  const {library,user} = fixture(t);
  const [entry] = (await organize(library,user,juliet)).entries;
  const {record_id,version,quote} = entry.source;
  const title = 'Juliet · colleague';
  const browse = (actor='owner') => library.collections.browse(user,{category:'person'},library.collections.types(user),actor).items[0];
  library.words = {execute:()=>({items:[{ref:entry.source,preview:quote}]})};
  assert.equal(library.contacts.notes(user,{title:'Juliet · neighbor'}).items.length,1);
  assert.deepEqual(library.contacts.notes(user,{title}).items,[]);
  const replay = library.contacts.addMention(user,{title,record_id,version,quote},randomUUID());
  assert.equal(replay.already,true);
  assert.equal(replay.id,entry.id);
  assert.equal(browse().id,entry.id);
  assert.equal(browse().count,1);
  const target = {id:entry.id,revision:entry.revision,title};
  const profile = {name:title,relationship:'Choir',alias:'',company:'',email:'',phone:'',tags:[],notes:''};
  library.contacts.decide(user,'save',{target,profile},randomUUID());
  const card = browse();
  assert.equal(card.contact.relationship,'Choir');
  assert.equal(card.source,undefined);
  assert.deepEqual(card.latest_observation.source,entry.source);
  assert.equal(browse('agent').latest_observation,undefined);
  assert.equal(browse('api').latest_observation,undefined);
  library.store.deleteRecord(user,record_id,{expected_version:version},randomUUID());
  assert.equal(browse().latest_observation,undefined);
});
