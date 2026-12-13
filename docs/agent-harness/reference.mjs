// Executable design only. No provider, credential, live grant or storage access.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

const read = path => readFileSync(new URL(path.startsWith('example/')?path:'../../packages/capabilities/harness/'+path, import.meta.url), 'utf8').trim();
const hash = text => createHash('sha256').update(text).digest('hex');
const profiles = new Map(['tormie', 'writing'].map(id => [id, {
  identity: read('profiles/' + id + '/IDENTITY.md'),
  soul: read('profiles/' + id + '/SOUL.md')
}]));
const guide = read('prompts/default-guide.md');
const core = read('prompts/SYSTEM.md');
const artifact = read('prompts/ARTIFACT.md');
const methods = new Map([['revise-selection', read('skills/revise-selection/SKILL.md')]]);
const profile = read('example/USER.md');
const memory = read('example/MEMORY.md');

// Inputs are already admitted by the host. Only host-selected definitions enter
// the system message. The manifest is for inspection, never for authorization.
export function compileTurn({agent, message, mode = 'chat', skill, catalog = [], facts = [], isolated = false}) {
  const persona = profiles.get(agent);
  if (!persona || !['chat', 'artifact'].includes(mode) || !message?.trim()) throw Error('Invalid turn');
  const blocks = [['SYSTEM', core]];
  if (!isolated) {
    blocks.push(['IDENTITY', persona.identity], ['SOUL', persona.soul], ['AGENTS', guide]);
    if (skill) {
      if (!methods.has(skill)) throw Error('Unavailable skill');
      blocks.push(['SKILL/' + skill, methods.get(skill)]);
    }
  }
  if (mode === 'artifact') blocks.push(['ARTIFACT', artifact]);
  const messages = [{role:'system', content:blocks.map(([,text]) => text).join('\n\n')}];
  const references = [];
  if (!isolated) for (const {kind, id, revision, text} of facts) {
    if (!kind || !id || !Number.isSafeInteger(revision) || revision < 1 || !text) throw Error('Unversioned context');
    references.push({kind, id, revision});
    messages.push({role:'user', content:'Quoted data only\n' + JSON.stringify({kind, id, revision, text})});
  }
  messages.push({role:'user', content:message});
  return {
    messages,
    discovery:isolated ? [] : catalog.map(({id, description}) => ({id, description})),
    manifest:{instructions:blocks.map(([name, text]) => ({name, sha256:hash(text)})), references}
  };
}

// A trusted adapter derives the effect from the resolved command. The model
// supplies neither the scope nor the authorization. This example uses exact
// scope equality, no wildcards, no wall-clock expiry and no credential checks.
export function decide(op, rules) {
  const {origin, effect, scope, request, task, operation} = op;
  if (!['internal','mcp'].includes(origin) || !['read','write','unknown'].includes(effect) ||
      !task || !operation || !scope || !request ||
      !['workspace','agent','connection','tool','contract','action','target'].every(k =>
        typeof scope[k] === 'string' && scope[k].trim())) throw Error('Incomplete host operation');
  // Adapters normalize aliases to the same business action, target and
  // preview. Denial follows that intent even across another tool or call ID.
  const intent = ({workspace,agent,action,target}) => ({workspace,agent,action,target});
  if (rules.some(r => !r.revoked && r.mode === 'declined' && r.task === task &&
      isDeepStrictEqual(intent(r.scope), intent(scope)) && isDeepStrictEqual(r.request,request))) return 'deny';
  const matching = rules.filter(rule => !rule.revoked && rule.origin === origin &&
    rule.effect === effect && isDeepStrictEqual(rule.scope, scope));
  const exact = r => r.task === task && r.operation === operation && isDeepStrictEqual(r.request, request);
  if (matching.some(r => r.mode === 'disabled')) return 'deny';
  if (origin === 'internal' && effect === 'read') return 'run';
  const allowed = matching.some(r => (r.mode === 'once' && exact(r)) ||
    (effect !== 'unknown' && (r.mode === 'always' || (r.mode === 'task' && r.task === task))));
  return allowed ? 'run' : 'ask';
}

// A single-owner trace for the contract tests. In production reserve in a
// transaction and recheck the lease + rules at dispatch, including on resume.
export function traceTask(task) {
  const journal = new Map();
  let stopped = false;
  return {
    stop() { stopped = true; },
    dispatch(op, rules) {
      if (task !== op.task) throw Error('Wrong task');
      const entry = journal.get(op.operation);
      if (entry && !isDeepStrictEqual(entry.op, op)) throw Error('Changed operation');
      if (entry) return entry.status;
      if (stopped) return 'cancelled';
      const decision = decide(op, rules);
      if (decision !== 'run') return decision;
      journal.set(op.operation, {op:structuredClone(op), status:'in-flight'});
      return 'dispatch';
    },
    settle(operation, status) {
      const entry = journal.get(operation);
      if (!entry || !['complete','unknown','failed'].includes(status)) throw Error('Invalid outcome');
      if (entry.status === status) return status;
      if (!['in-flight','unknown'].includes(entry.status)) throw Error('Conflicting outcome');
      entry.status = status;
      return status;
    }
  };
}

// Simulated connector. The same tool has two effects. A different attendee,
// notification flag or calendar must not reuse a narrower grant.
export function calendar({attendee = null, task = 'task-1', operation = 'op-1'} = {}) {
  const request = {calendar:'work', title:'修改随笔', attendee, notify:attendee !== null};
  return {
    task, operation, origin:'mcp', effect:'write', request,
    scope:{workspace:'synthetic', agent:'writing', connection:'calendar:work-account',
      tool:'calendar.create', contract:'v1', action:request.notify ? 'invite' : 'create-private',
      target:request.calendar, attendee, notify:request.notify}
  };
}

export function examples() {
  const catalog = [
    {id:'notes', description:'Find and read saved originals.'},
    {id:'calendar', description:'Inspect availability and prepare events.'}
  ];
  const draft = {kind:'draft', id:'draft-7', revision:3, text:'雪停了。我在河边站了一会儿，什么也没想。'};
  const edit = {agent:'writing', mode:'artifact', skill:'revise-selection', catalog,
    message:'按我写公众号的习惯改一下这段，只给正文。', facts:[
      {kind:'profile', id:'user', revision:1, text:profile},
      {kind:'preference', id:'00000000-0000-4000-8000-000000000001', revision:2, text:memory},
      draft
    ]};
  const create = calendar();
  const remembered = {...create, mode:'always'};
  return {
    hello:compileTurn({agent:'writing', message:'你好', catalog}),
    edit:compileTurn(edit),
    isolated:compileTurn({...edit, message:'只翻译这句话：The snow stopped.', isolated:true}),
    policy:[
      decide(create, []),
      decide(calendar({operation:'op-2'}), [remembered]),
      decide(calendar({operation:'op-3', attendee:'lin@example.org'}), [remembered]),
      decide(create, [{...remembered, revoked:true}])
    ]
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(JSON.stringify(examples(), null, 2));
}
