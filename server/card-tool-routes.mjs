import { CardTools, CARD_TOOL_NAMES, cardToolDefinitions, cardToolBudget } from './card-tools.mjs';
import { fail, sha, validateID } from './store.mjs';
import { recordTextLayer } from './record-text.mjs';
import { z } from 'zod';

// Hosted chat can devote more of its remaining context to one search
// page. Other clients retain their own transport budgets.
export const hostedSearchBudget = 32768;
// A single matched card needs its reference, preview and paging envelope.
// Keep enough room for one result when a conversation sits near its input limit.
export const hostedCardResultFloor = 2048;
export const CARD_CONNECTION_ID = 'tormie_cards';
const WRITE_TOOL = 'tormie_collection_save';
const emptyScope = () => ({ kind: 'selected', refs: [] });
const defaultCardPolicy = enabled => enabled
  ? { enabled, tools: [...CARD_TOOL_NAMES], scope: { kind: 'library' }, allow_collection_save: true }
  : { enabled, tools: [], scope: emptyScope(), allow_collection_save: false };
const schemaHash = definition => sha(JSON.stringify(definition.inputSchema));
const definitionFor = name => cardToolDefinitions.find(item => item.name === name);
const validObject = value => value && typeof value === 'object' && !Array.isArray(value);
const knowledgeInputs = new Map(['tormie_notes_search', 'tormie_notes_read'].map(name =>
  [name, z.fromJSONSchema(definitionFor(name).inputSchema)]));
function evidenceRefs(value, result = []) {
  if (Array.isArray(value)) for (const item of value) evidenceRefs(item, result);
  else if (validObject(value)) {
    if (Object.hasOwn(value, 'record_id')) result.push({ record_id: value.record_id, version: value.version, ...(value.source_hash === undefined ? {} : { source_hash: value.source_hash }), ...(value.coordinate === undefined ? {} : { coordinate: value.coordinate }) });
    for (const child of Object.values(value)) if (child && typeof child === 'object') evidenceRefs(child, result);
  }
  return result;
}

/** Per-Agent grants are separate from the original archive.
 * This registry does not scan, index, send or copy historical records. */
export class CardToolRoutes {
  constructor({ store, agents, executor = new CardTools(store), defaultTormieAccess = false, semantics = null }) {
    this.store = store; this.agents = agents; this.executor = executor;
    this.defaultTormieAccess = defaultTormieAccess; this.semantics = semantics;
    store.db.exec(`CREATE TABLE IF NOT EXISTS agent_card_tool_policies (
      user_id TEXT NOT NULL REFERENCES users(id), agent_id TEXT NOT NULL,
      generation INTEGER NOT NULL, policy TEXT NOT NULL, updated_at TEXT NOT NULL,
      PRIMARY KEY(user_id,agent_id)
    )`);
  }
  policyState(user, agent) {
    const row = this.store.db.prepare('SELECT generation,policy FROM agent_card_tool_policies WHERE user_id=? AND agent_id=?').get(user, agent);
    // Historical policies share the same shape whether saved directly or
    // projected from capability settings. Any stored row takes precedence.
    const usesBuiltInDefault = this.defaultTormieAccess && !row && (agent==='tormie'||!this.capabilities?.hasSelection?.(user,agent))
      && !this.capabilities?.isConversationOnly(user, agent);
    const generation = row?.generation ?? 0;
    const policy = row ? JSON.parse(row.policy) : defaultCardPolicy(usesBuiltInDefault);
    return { usesBuiltInDefault, policy: { ...policy, generation } };
  }
  persistPolicy(user, agent, generation, policy) {
    this.store.db.prepare('INSERT INTO agent_card_tool_policies VALUES(?,?,?,?,?) ON CONFLICT(user_id,agent_id) DO UPDATE SET generation=excluded.generation,policy=excluded.policy,updated_at=excluded.updated_at')
      .run(user, agent, generation, JSON.stringify(policy), new Date().toISOString());
  }
  snapshot(user, agent = 'tormie', { sources } = {}) {
    this.agents.resolve(user, agent);
    const { policy } = this.policyState(user, agent);
    if (Array.isArray(sources) && policy.scope.kind === 'selected' && policy.scope.refs.length === 0) {
      policy.scope = this.scope(user, { kind: 'selected', refs: sources.map(({ record_id, version }) => ({ record_id, version })) });
      policy.current_sources = true;
    }
    return policy;
  }
  scope(user, value, { validateSources = true } = {}) {
    if (!validObject(value) || !['library', 'selected'].includes(value.kind) || Object.keys(value).some(key => !['kind', 'refs'].includes(key))) fail(400, 'invalid_card_scope', 'Choose the owned library or exact selected card versions.');
    if (value.kind === 'library') {
      if (value.refs !== undefined) fail(400, 'invalid_card_scope', 'Library scope does not take selected references.');
      return { kind: 'library' };
    }
    if (!Array.isArray(value.refs) || value.refs.length > 100) fail(400, 'invalid_card_scope', 'Select at most 100 exact card versions.');
    const seen = new Set(), refs = [];
    for (const ref of value.refs) {
      if (!validObject(ref) || !Number.isInteger(ref.version) || ref.version < 1 || Object.keys(ref).some(key => !['record_id', 'version'].includes(key))) fail(400, 'invalid_card_scope', 'Selected cards need exact original versions.');
      validateID(ref.record_id);
      if (validateSources) this.store.validateSources(user, [{ record_id: ref.record_id, version: ref.version, quote: '' }]);
      const identity = `${ref.record_id}:${ref.version}`;
      if (!seen.has(identity)) { seen.add(identity); refs.push({ record_id: ref.record_id, version: ref.version }); }
    }
    return { kind: 'selected', refs };
  }
  save(user, agent, input, key) {
    this.agents.resolve(user, agent);
    if (!validObject(input) || !Number.isInteger(input.expected_generation) || input.expected_generation < 0 || typeof input.enabled !== 'boolean' || !Array.isArray(input.tools) || input.tools.length > CARD_TOOL_NAMES.length || input.tools.some(name => !CARD_TOOL_NAMES.includes(name)) || (input.allow_collection_save !== undefined && typeof input.allow_collection_save !== 'boolean')) fail(400, 'invalid_card_policy', 'Choose explicit card tools, scope and the current policy generation.');
    // Revocation must remain possible after deletion or missing revisions.
    // Re-enabling still resolves every selected source under current ownership.
    const policy = { enabled: input.enabled, tools: [...new Set(input.tools)], scope: this.scope(user, input.scope, { validateSources: input.enabled }), allow_collection_save: input.allow_collection_save === true };
    return this.store.receipt(user, `card-tools:policy:${agent}`, key, input, () => {
      const previous = this.snapshot(user, agent);
      if (previous.generation !== input.expected_generation) fail(409, 'card_policy_conflict', 'Card access changed. Review its current grant before saving.');
      const generation = previous.generation + 1;
      const previousSetup = this.capabilities?.rawAgent(user, agent);
      this.persistPolicy(user, agent, generation, policy);
      this.capabilities?.legacyOverride(user, agent, 'tormie-cards', previousSetup);
      return { ...policy, generation };
    });
  }
  currentPolicy(user, agent, frozen) {
    const current = this.snapshot(user, agent);
    if (!frozen || current.generation !== frozen.generation) fail(409, 'tool_permission_changed', 'Card access changed. Start a new request under the current grant.');
    return current;
  }
  toolPolicy(user, agent, name, frozen) {
    const current = this.currentPolicy(user, agent, frozen);
    const definition = definitionFor(name);
    if (!definition || this.capabilities&&!this.capabilities.allowsTool(user,agent,'tormie-cards',name,schemaHash(definition)) || !current.enabled || !frozen.enabled || !current.tools.includes(name) || !frozen.tools.includes(name) || (name === WRITE_TOOL && (!current.allow_collection_save || !frozen.allow_collection_save))) fail(403, 'card_tool_denied', 'This Agent has no grant for that card tool.');
    const scope = frozen.current_sources === true && current.scope.kind === 'selected' && current.scope.refs.length === 0
      ? frozen.scope : this.narrowedScope(user, current.scope, frozen.scope, { validateSources: false });
    return { enabled: true, auto_approved: name !== WRITE_TOOL, generation: current.generation, schema_hash: schemaHash(definition), scope };
  }
  scopedResearchReadPolicy(user, agent, frozen) {
    const names = ['tormie_notes_list','tormie_notes_read'];
    const policies = names.map(name=>this.toolPolicy(user,agent,name,frozen));
    return { scope: policies[1].scope, tools: policies.map(({generation,schema_hash},index)=>
      ({connection_id:CARD_CONNECTION_ID,name:names[index],generation,schema_hash})) };
  }
  validateReferences(user, rawScope, refs) {
    const scope = this.scope(user, rawScope);
    if (!Array.isArray(refs) || refs.length > 100) fail(400, 'invalid_card_reference', 'Validate at most 100 exact card references.');
    for (const ref of refs) {
      if (!validObject(ref) || !Number.isInteger(ref.version) || ref.version < 1 || Object.keys(ref).some(key => !['record_id', 'version', 'source_hash', 'coordinate', 'text_hash'].includes(key)) || (ref.source_hash !== undefined && (typeof ref.source_hash !== 'string' || ref.source_hash.length > 128))) fail(400, 'invalid_card_reference', 'Validate exact saved card versions and optional source hashes.');
      if (ref.coordinate !== undefined && !['original_text', 'derived_transcript'].includes(ref.coordinate)) fail(400, 'invalid_source_coordinate', 'Choose original text or a derived transcript.');
      validateID(ref.record_id);
      if (scope.kind === 'selected' && !scope.refs.some(allowed => allowed.record_id === ref.record_id && allowed.version === ref.version)) fail(403, 'card_out_of_scope', 'This exact card version is outside the granted scope.');
      const checked = this.store.validateSources(user, [{ record_id: ref.record_id, version: ref.version, quote: '' }])[0];
      if (ref.coordinate !== undefined || ref.text_hash !== undefined) {
        const row = this.store.db.prepare('SELECT snapshot FROM revisions WHERE user_id=? AND record_id=? AND version=?').get(user, ref.record_id, ref.version);
        const layer=recordTextLayer(JSON.parse(row.snapshot), ref.coordinate);
        if(ref.text_hash!==undefined&&sha(layer.text)!==ref.text_hash)fail(409,'source_hash_mismatch','The text layer changed.');
      }
      if (ref.source_hash !== undefined && ref.source_hash !== checked.source_hash) fail(409, 'source_hash_mismatch', 'The source hash does not match this saved revision.');
    }
    return true;
  }
  hasCommittedSave(user,name,key,args) {
    if(name!==WRITE_TOOL)return false;
    try{return !!this.store.lookupReceipt(user,'card:collection:save',key,args);}
    catch(error){if(error.code==='idempotency_mismatch')return false;throw error;}
  }
  retainedSources(user,args,result) {
    const sources=new Map();
    for(const ref of evidenceRefs([args,result])){
      const [saved]=this.store.validateSources(user,[{...ref,quote:''}]);
      if(ref.source_hash&&ref.source_hash!==saved.source_hash)fail(409,'source_hash_mismatch','The cited card changed.');
      const {record_id,version,source_hash,coordinate}=saved;
      sources.set(JSON.stringify([record_id,version,coordinate]),{record_id,version,source_hash,coordinate});
    }
    return [...sources.values()];
  }
  validateEvidence(user, agent, frozen, result) {
    const current = this.currentPolicy(user, agent, frozen);
    if (!current.enabled || !frozen.enabled || !current.tools.length || !frozen.tools.length) fail(403, 'card_tool_denied', 'This Agent no longer has access to its card evidence.');
    const scope = frozen.current_sources === true && current.scope.kind === 'selected' && current.scope.refs.length === 0 ? frozen.scope : this.narrowedScope(user, current.scope, frozen.scope);
    return this.validateReferences(user, scope, evidenceRefs(result));
  }
  catalog(user, agent, frozen) {
    const current=this.currentPolicy(user,agent,frozen);
    if(!current.enabled || !frozen.enabled)return [];
    return cardToolDefinitions.filter(d=>current.tools.includes(d.name) && frozen.tools.includes(d.name) &&
      (d.name!==WRITE_TOOL || current.allow_collection_save && frozen.allow_collection_save))
      .map(d=>({...d,function_name:d.name,connection_id:CARD_CONNECTION_ID,service:'Tormie cards',
        generation:current.generation,schema_hash:schemaHash(d)}));
  }
  searchTools(user, agent, query, limit = 5, frozen) {
    let catalog;
    try { catalog=this.catalog(user,agent,frozen); } catch { return []; }
    const intent = String(query).trim().toLowerCase();
    const terms = intent.split(/[\s_\-/]+/u).filter(term => Array.from(term).length > 1 && term !== 'agent' && term !== 'agents');
    // "记录" names records, but only when no other kind of record precedes
    // it: a chat, call, mail or voice record is not a note.
    const otherRecord='聊天|对话|会话|历史|通话|语音|邮件|消息|会议|电话|短信|浏览|访问|操作|变更|审批|登录|交易|订单|消费';
    const allCards=/\b(cards?|notes?|records?|tormie)\b|卡片|笔记|记过/u.test(intent)||new RegExp(`(?<!${otherRecord}|搜索)记录`,'u').test(intent);
    const listNoun = allCards;
    // One grouping tool describes itself as "Agent-proposed", so any request
    // that names an Agent would otherwise pull it in. A request about Agents
    // is not a request about cards unless it also names cards or notes.
    const agentWord=/\bagents?\b|智能体|代理/u.test(intent);
    if(!allCards&&agentWord)return [];
    // A request about some other kind of record is not a request about cards.
    // Without a card noun, a chat, call, mail or voice record leaves the whole
    // family out, so counting or listing those never reaches a note tool.
    if(!allCards&&new RegExp(`${otherRecord}|搜索记录`,'u').test(intent))return [];
    return catalog.map((definition, index) => {
      const text = `${definition.name} ${definition.description}`.toLowerCase();
      // Ordinary words such as "list" or "every" also occur in these English
      // descriptions, so plain word overlap only counts for a request that
      // names cards, notes or records, or that asks for one tool by its name.
      // "Agent" is excluded above: a description that says the grouping is
      // Agent-proposed is not a request for a grouping.
      let score = allCards || definition.name === intent ? terms.reduce((count, term) => count + (text.includes(term) ? 1 : 0), 0) : 0;
      // English boosts need word boundaries: an unrelated, encoded or ordinary
      // request must not select a tool whose name only appears inside a word.
      if(allCards || /\bword frequency\b|词频/u.test(intent)){
        if(definition.name==='tormie_notes_words' && /\b(word frequency|frequent words|recurring terms|vocabulary|occurrences|mentions)\b|词频|高频词|常用词|提到几次|出现[了过]*多少次/u.test(intent))score+=12;
        if(definition.name==='tormie_notes_word_cards' && /\b(containing|contain|mentioning|mention)\b|包含|提到|出现在哪/u.test(intent))score+=6;
        if(definition.name==='tormie_notes_word_links' && /shared words|word links|related notes|关联|相同词|共同词/u.test(intent))score+=6;
      }
      if(definition.name==='tormie_notes_stats'&&/\b(count|total|stats|how many)\b|统计|多少|总数/u.test(intent))score+=8;
      if(definition.name==='tormie_eval'&&/\b(?:eval\w*|calculat\w*|comput\w*|codes?)\b|统计|计算|代码|算个|算数|算一下|算算/u.test(intent))score+=4;
      // A generic listing request only reaches the note list when it also
      // names cards, notes or records; "list every conversation" is not a
      // note list, in either language.
      if(definition.name==='tormie_notes_list'&&listNoun&&(/\b(?:list(?:s|ing)?|all notes|every note)\b/u.test(intent)||/全部|所有|遍历/u.test(intent)))score+=3;
      if(definition.name==='tormie_notes_on_date'&&/\b(?:dates?|calendar|day)\b|日期|某天/u.test(intent))score+=3;
      if(definition.name==='tormie_notes_related'&&/\b(?:related|similar|backlinks?|linked notes|saved connections?)\b|相似|相关|关联|有联系|双链|反链|双向链接/u.test(intent))score+=7;
      // The remaining tools need their own word in either language: a Chinese
      // request requires a card noun, so the same words about something else
      // never reach the note family.
      if(definition.name==='tormie_notes_compare_versions'&&(/\b(?:compare|diff|versions?)\b/u.test(intent)||(allCards&&/版本|对比|比较|差异|不同|不一样|差别|改了没|改了什么|变了没/u.test(intent))))score+=3;
      if(definition.name==='tormie_notes_terms'&&(/\b(?:terms?|keywords?|vocabulary)\b/u.test(intent)||(allCards&&/提取|关键词|术语|词频/u.test(intent))))score+=3;
      if(definition.name==='tormie_groups_preview'&&(/\b(?:group(?:s|ing)?|cluster(?:s|ing)?)\b/u.test(intent)||(allCards&&/分组|归类|分类|聚类/u.test(intent))))score+=3;
      if(definition.name==='tormie_context_build'&&(/\b(?:context|pack)\b/u.test(intent)||(allCards&&/上下文|打包|整理成/u.test(intent))))score+=3;
      if(definition.name==='tormie_collection_save'&&(/\b(?:collections?)\b/u.test(intent)||(allCards&&/合集|收藏/u.test(intent))))score+=3;
      if((definition.name==='tormie_saved_collections_search'||definition.name==='tormie_saved_collections_read')&&(/\b(?:saved|archived?)\s+collections?\b|\bcollection (?:history|archive)\b|保存.{0,4}(?:合集|收藏)|之前.{0,6}(?:保存|整理).{0,8}(?:合集|收藏)|(?:合集|收藏).{0,4}(?:历史|列表)|整理过的/u.test(intent)))
        score+=5+(definition.name==='tormie_saved_collections_read'&&/\b(?:read|open|detail|contents?)\b|详情|内容|查看|打开/u.test(intent)?2:0);
      // A card noun alone offers every card tool at a low score. The grouping
      // tool is the exception when the request also names an Agent: there it
      // waits for a grouping word rather than arriving on that fallback.
      const fallback = allCards && !(definition.name === 'tormie_groups_preview' && agentWord) ? 0.5 : 0;
      return { definition, score: score || fallback, index };
    }).filter(({score})=>score)
      .sort((a,b)=>Number(b.definition.name===intent)-Number(a.definition.name===intent)||b.score-a.score||a.index-b.index)
      .slice(0,limit).map(item=>item.definition);
  }
  narrowedScope(user, granted, requested, options) {
    if (requested === undefined) return this.scope(user, granted, options);
    const scope = this.scope(user, requested, options);
    if (granted.kind === 'library') return scope;
    if (scope.kind !== 'selected' || scope.refs.some(ref => !granted.refs.some(allowed => allowed.record_id === ref.record_id && allowed.version === ref.version))) fail(403, 'card_scope_denied', 'A call can only narrow the Agent’s saved card scope.');
    return scope;
  }
  async invokeTool({ user, agent = 'tormie', name, arguments: args = {}, frozen, expected_generation, expected_schema_hash, scope, key, runId, approved = false, signal, resultBudget, excludedSources = [], noteResearchScope, proactiveRun, inlineSearch=false, contextTimeZone }) {
    const policy = this.toolPolicy(user, agent, name, frozen);
    if (expected_generation !== undefined && expected_generation !== policy.generation || expected_schema_hash !== undefined && expected_schema_hash !== policy.schema_hash) fail(409, 'tool_permission_changed', 'The card tool grant or schema changed.');
    if (name === WRITE_TOOL && approved !== true) fail(403, 'card_approval_required', 'Review this exact collection save before approving it.');
    const authorizedScope = { ...this.narrowedScope(user, policy.scope, scope,{validateSources:name!=='tormie_notes_stats'}), agent_id: agent, policy_generation: policy.generation };
    const inline=inlineSearch && ['tormie_notes_search','tormie_notes_related'].includes(name);
    if(inline)this.toolPolicy(user,agent,'tormie_notes_read',frozen);
    let semantic = null;
    // The local index covers the library. Narrower requests stay on scoped deterministic retrieval.
    if (this.semantics?.enabled && name === 'tormie_notes_search' && authorizedScope.kind === 'library' &&
        !noteResearchScope && !proactiveRun && Array.isArray(excludedSources) && !excludedSources.length) {
      const mode = args.mode ?? 'auto';
      const raw = typeof args.query === 'string' ? args.query : typeof args.q === 'string' ? args.q : '';
      if (['auto', 'hybrid', 'semantic'].includes(mode) && raw.trim()) {
        const validate = () => {
          signal?.throwIfAborted();
          this.toolPolicy(user, agent, name, frozen);
        };
        try {
          validate();
          semantic = await this.semantics.prepare(user, raw, { continuation: args.cursor != null, validate });
        } catch {
          validate();
          semantic = null;
        }
      }
    }
    const result = await this.executor.execute(user, name, args, { scope: authorizedScope, inlineSearch:inline, budget: Math.min(resultBudget ?? cardToolBudget(name), inline?hostedSearchBudget:cardToolBudget(name)), key, runId, allowCollectionSave: name === WRITE_TOOL && approved === true, signal, excludedSources, noteResearchScope, proactiveRun, contextTimeZone, semantic });
    this.toolPolicy(user, agent, name, frozen);
    return result;
  }
  readKnowledge(user, input) {
    const schema = knowledgeInputs.get(input.name);
    if (!schema) fail(403, 'scope_denied', 'This token allows only note search and exact text reads.');
    if (Object.keys(input).some(field => field !== 'name' && field !== 'arguments')) {
      fail(400, 'invalid_card_arguments', 'Use the documented tool name and arguments.');
    }
    const parsed = schema.safeParse(input.arguments);
    if (!parsed.success) fail(400, 'invalid_card_arguments', 'Use the documented note search or exact read arguments.');
    if (input.name === 'tormie_notes_read' && parsed.data.requests &&
      Object.keys(parsed.data).some(field => field !== 'requests' && field !== 'metadata_only')) {
      fail(400, 'invalid_card_arguments', 'Set exact reference and range fields inside each batch request.');
    }
    return this.executor.execute(user, input.name, parsed.data, {
      scope: { kind: 'library', includeAttachments: false }, budget: cardToolBudget(input.name),
    });
  }
  async handle(request, response, { path, method, session, json, data, key }) {
    const matched = path.match(/^\/agents\/([^/]+)\/card-tools(?:\/(call))?$/);
    const direct = path === '/card-tools/call' && method === 'POST';
    const validating = path === '/card-tools/validate' && method === 'POST';
    if (!matched && !direct && !validating) return false;
    const requireScope = scope => { if (session.kind === 'api' && !session.scopes.includes(scope)) fail(403, 'scope_denied', 'This token does not allow that card action.'); };
    const user = session.user_id, agent = matched?.[1];
    if (validating) {
      if (session.kind !== 'session') fail(403, 'session_required', 'The signed-in host must revalidate card access.');
      requireScope('records:read');
      const input = await data(request);
      this.validateReferences(user, input.scope, input.refs);
      json(response, 200, { valid: true }); return true;
    }
    if (matched && !matched[2]) {
      if (session.kind !== 'session') fail(403, 'session_required', 'Sign in to review or change an Agent’s card access.');
      if (method === 'GET') { json(response, 200, { grant: this.snapshot(user, agent), tools: cardToolDefinitions }); return true; }
      if (method === 'PATCH') { json(response, 200, { grant: this.save(user, agent, await data(request), key(request)) }); return true; }
      return false;
    }
    if (method !== 'POST') return false;
    requireScope('records:read');
    const input = await data(request);
    if (!CARD_TOOL_NAMES.includes(input.name) || !validObject(input.arguments ?? {})) fail(400, 'invalid_card_tool', 'Use an available card tool and an argument object.');
    const saving = input.name === WRITE_TOOL;
    if (saving) {
      requireScope('collections:write');
      if (input.approved !== true) fail(403, 'card_approval_required', 'Approve this exact collection save before continuing.');
    }
    let result;
    if (direct) {
      // The trusted host supplies its user-approved scope. It never hands a
      // login/session credential to an Agent. Scoped MCP tokens already grant
      // owned source reads; their local allowlist is checked separately.
      if (session.kind !== 'api' && input.scope === undefined) fail(403, 'card_scope_required', 'The host must supply the selected card access scope.');
      const scope = this.scope(user, input.scope ?? { kind: 'library' },{validateSources:input.name!=='tormie_notes_stats'});
      result = await this.executor.execute(user, input.name, input.arguments ?? {}, { scope, budget: cardToolBudget(input.name), key: key(request), allowCollectionSave: saving && input.approved === true, excludedSources:input.excluded_sources??[] });
    } else {
      const frozen = this.snapshot(user, agent);
      result = await this.invokeTool({ user, agent, name: input.name, arguments: input.arguments, frozen, scope: input.scope, key: key(request), approved: saving && input.approved === true,excludedSources:input.excluded_sources??[] });
    }
    request.assertActive?.();
    json(response, 200, { result }); return true;
  }
}
