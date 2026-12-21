import test from 'node:test';
import assert from 'node:assert/strict';
import {evaluate} from '../../scripts/eval-desktop-reliability.mjs';

test('desktop reliability requires every scenario once and rejects failed, skipped or pending checks', () => {
  const evidence = [
    'MAC-01','MAC-02','MAC-03','MAC-04','DESK-01','DESK-02','DESK-03','DESK-04','DESK-05','WEB-01','WEB-02','SOURCE-01','PRODUCT-14',
    'Mac Chat actions stay open during navigation and preserve named drafts with notes',
    'Saved permissions loads on demand, revokes one rule at a time and handles a lost receipt',
    'Settings restores a saved Chat permission to Ask every time without invoking the service',
  ].map(name => ({type:'test:pass', data:{name}}));
  assert.equal(evaluate(evidence).pass, true);
  for (const changed of [
    [], evidence.slice(1), [...evidence, evidence[0]],
    [...evidence, {type:'test:pass',data:{name:'MAC-99'}}],
    [...evidence, {type:'test:fail',data:{name:'unrelated failure'}}],
    ...['skip','todo'].map(flag => [
      {type:'test:pass',data:{name:'MAC-01',[flag]:true}}, ...evidence.slice(1),
    ]),
  ]) {
    const report = evaluate(changed);
    assert.equal(report.pass, false);
    assert.deepEqual(report.verified, []);
  }
});

test('the aggregate gate cannot substitute skipped Swift parity tests for execution', () => {
  const evidence = [
    'actual Swift ServiceClient shares exact originals, revisions, references and reactions with Web and Mac adapters',
    'Web, Mac and actual Swift clients share one voice job and native transcript correction',
  ].map(name => ({type:'test:pass', data:{name}}));
  assert.equal(evaluate(evidence, {nativeParity:true}).pass, true);
  evidence[0].data.skip = true;
  assert.equal(evaluate(evidence, {nativeParity:true}).pass, false);
});
