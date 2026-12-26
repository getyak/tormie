// Fail closed: a missing SDK must not produce a green evaluation via skipped tests.
import {spawnSync} from 'node:child_process';
import {readdirSync} from 'node:fs';
for(const key of ['NODE','BIN','ARTIFACT']){
  if(!process.env['TORMIE_EVAL_DSH_'+key])throw Error('Set TORMIE_EVAL_DSH_'+key);
}
const files=readdirSync('tests/server').filter(file=>/^dsh-.*\.test\.mjs$/.test(file)).map(file=>'tests/server/'+file);
const result=spawnSync(process.execPath,['--test','--test-concurrency=1',...files,
  'tests/server/agent-harness.test.mjs','tests/integration/agent-harness.test.mjs'],{stdio:'inherit'});
if(result.error)throw result.error;
process.exitCode=result.status??1;
