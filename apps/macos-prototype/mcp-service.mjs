import { recoverRead, replayableMCP } from '../../packages/capabilities/connection-recovery.mjs';
import { createHash } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { ListToolsResultSchema } from '@modelcontextprotocol/sdk/types.js';
import { MCPServiceError, mcpError, mcpNetwork, waitForMCP } from './mcp-network.mjs';

const maxPublicBytes = 256 * 1024;
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const canonical = value => Array.isArray(value) ? '[' + value.map(canonical).join(',') + ']' : object(value) ? '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}' : JSON.stringify(value);
const identity = tool => createHash('sha256').update(canonical({ name: tool.name, inputSchema: tool.inputSchema })).digest('hex');
const tokenValue = value => typeof value === 'string' && value.length > 0 && value.length <= 8192 && /^[\x21-\x7e]+$/.test(value);

function boundedJSON(value, limit, code) {
  let text; try { text = JSON.stringify(value); } catch { throw mcpError(code); }
  if (typeof text !== 'string' || Buffer.byteLength(text) > limit) throw mcpError(code);
  return JSON.parse(text);
}

function redactor(token) {
  // Scrub decoded object keys/values and common reflected encodings. JSON text
  // inside an MCP text block can itself contain escaped credential bytes.
  const bytes = Buffer.from(token || '');
  const encodings = token ? [token, JSON.stringify(token).slice(1, -1), bytes.toString('base64'), bytes.toString('base64').replace(/=+$/, ''), bytes.toString('base64url'), bytes.toString('hex'), bytes.toString('hex').toUpperCase(), [...bytes].map(byte => '%' + byte.toString(16).padStart(2, '0')).join(''), [...bytes].map(byte => '%' + byte.toString(16).padStart(2, '0').toUpperCase()).join(''), [...token].map(char => '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0')).join(''), [...token].map(char => `&#${char.charCodeAt(0)};`).join(''), [...token].map(char => `&#x${char.charCodeAt(0).toString(16)};`).join('')] : [];
  const variants = [...new Set(encodings.flatMap(value => [value, encodeURIComponent(value), encodeURIComponent(encodeURIComponent(value))]).flatMap(value => [value, value.replace(/%[0-9A-F]{2}/g, escape => escape.toLowerCase())]))].filter(Boolean).sort((a, b) => b.length - a.length);
  const text = value => variants.reduce((current, secret) => current.split(secret).join('[redacted]'), value);
  const walk = value => typeof value === 'string' ? text(value) : Array.isArray(value) ? value.map(walk) : object(value) ? Object.fromEntries(Object.entries(value).map(([key, item]) => [text(key), walk(item)])) : value;
  return { text, walk };
}

function usableSchema(schema) {
  if (!object(schema) || schema.type !== 'object') return false;
  let nodes = 0;
  function safe(value, depth = 0) {
    if (++nodes > 2000 || depth > 20) return false;
    if (!value || typeof value !== 'object') return true;
    return Object.entries(value).every(([key, item]) => !['__proto__', 'prototype', 'constructor'].includes(key) && (!(key === '$ref' || key === '$dynamicRef') || typeof item === 'string' && item.startsWith('#')) && safe(item, depth + 1));
  }
  function valid(value) {
    if (typeof value === 'boolean') return true;
    if (!object(value)) return false;
    if (value.type !== undefined) {
      const types = Array.isArray(value.type) ? value.type : [value.type];
      if (!types.length || new Set(types).size !== types.length || types.some(type => !['object', 'array', 'string', 'number', 'integer', 'boolean', 'null'].includes(type))) return false;
    }
    if (value.required !== undefined && (!Array.isArray(value.required) || value.required.some(name => typeof name !== 'string') || new Set(value.required).size !== value.required.length)) return false;
    for (const key of ['properties', 'patternProperties', '$defs', 'definitions', 'dependentSchemas']) if (value[key] !== undefined && (!object(value[key]) || !Object.values(value[key]).every(valid))) return false;
    for (const key of ['allOf', 'anyOf', 'oneOf', 'prefixItems']) if (value[key] !== undefined && (!Array.isArray(value[key]) || !value[key].length || !value[key].every(valid))) return false;
    for (const key of ['additionalProperties', 'unevaluatedProperties', 'not', 'if', 'then', 'else', 'contains', 'propertyNames']) if (value[key] !== undefined && !valid(value[key])) return false;
    if (value.items !== undefined && !(Array.isArray(value.items) ? value.items.every(valid) : valid(value.items))) return false;
    return true;
  }
  return safe(schema) && valid(schema);
}

/** Real MCP discovery/invocation only. The caller owns connection persistence,
 * Keychain writes, account leases, per-Agent grants and durable call receipts.
 * Never retry call() after an uncertain outcome without inspecting the effect. */
export class MCPService {
  constructor({ secretStore, networkOptions = {}, fetchImpl } = {}) {
    if (secretStore !== undefined && typeof secretStore?.read !== 'function') throw mcpError('invalid_connection');
    this.secretStore = secretStore || { read: () => ({}) };
    this.network = mcpNetwork(networkOptions, fetchImpl);
  }

  validate(connection) {
    if (!object(connection) || typeof connection.id !== 'string' || !connection.id || connection.id.length > 200 || typeof connection.name !== 'string' || !connection.name.trim() || connection.name.length > 200 || !['none', 'bearer'].includes(connection.authType) || !Array.isArray(connection.tools) || connection.tools.length > 100) throw mcpError('invalid_connection');
    const url = this.network.parse(connection);
    return { id: connection.id, name: connection.name, url: url.href, location: connection.location, authType: connection.authType, tools: connection.tools };
  }

  async discover(connection, { signal, isCurrent = () => true } = {}) {
    return this.withClient(connection, { signal, isCurrent }, async ({ client, guard, scrub, check, signal }) => {
      const tools = await this.catalog(client, { guard, scrub, check, signal });
      check(); return { tools, checkedAt: new Date().toISOString() };
    });
  }

  async call(connection, { name, arguments: args, expectedSchemaHash, signal, isCurrent = () => true, beforeDispatch } = {}) {
    const selected = this.validate(connection);
    if (typeof name !== 'string' || !/^[A-Za-z0-9_.-]{1,128}$/.test(name) || !object(args) || typeof expectedSchemaHash !== 'string' || !/^[a-f0-9]{64}$/.test(expectedSchemaHash)) throw mcpError('invalid_connection_call');
    const frozenArgs = boundedJSON(args, 32768, 'invalid_connection_call');
    if (!selected.tools.some(tool => tool.name === name && tool.schemaHash === expectedSchemaHash)) throw mcpError('connection_tool_changed');
    let dispatched=false;
    try{return await this.withClient(selected, { signal, isCurrent }, async ({ client, guard, scrub, check, signal }) => {
      const catalog = await this.catalog(client, { guard, scrub, check, signal });
      if (!catalog.some(tool => tool.name === name && tool.schemaHash === expectedSchemaHash)) throw mcpError('connection_tool_changed');
      check();await beforeDispatch?.();check();dispatched=true;
      const result = await guard(() => client.callTool({ name, arguments: frozenArgs }, undefined, { timeout: this.network.timeout, signal }));
      if (!Array.isArray(result.content)) throw mcpError('connection_invalid_result');
      const safe = scrub.walk({ content: result.content, ...(typeof result.isError === 'boolean' ? { isError: result.isError } : {}) });
      check(); return boundedJSON(safe, maxPublicBytes, 'connection_response_too_large');
    });}catch(error){error.dispatched=dispatched;throw error;}
  }

  async catalog(client, { guard, scrub, check, signal }) {
    const tools = [], names = new Set(), cursors = new Set(); let cursor;
    for (let page = 0; page < 5; page++) {
      // The SDK convenience listTools() eagerly compiles every remote output
      // schema before returning. Use its actual typed protocol request so only
      // our bounded advertised input contract is interpreted locally.
      const result = await guard(() => client.request({ method: 'tools/list', params: cursor ? { cursor } : {} }, ListToolsResultSchema, { timeout: this.network.timeout, signal }));
      if (!Array.isArray(result.tools) || tools.length + result.tools.length > 100) throw mcpError('connection_tool_limit');
      if (result.nextCursor && (typeof result.nextCursor !== 'string' || result.nextCursor.length > 1024 || cursors.has(result.nextCursor))) throw mcpError('connection_tool_limit');
      for (const tool of result.tools) {
        if (typeof tool.name !== 'string' || !/^[A-Za-z0-9_.-]{1,128}$/.test(tool.name) || names.has(tool.name) || scrub.text(tool.name) !== tool.name || tool.execution?.taskSupport === 'required') throw mcpError('connection_invalid_result');
        const schema = boundedJSON(tool.inputSchema, 16384, 'connection_invalid_result');
        if (!usableSchema(schema)) throw mcpError('connection_invalid_result');
        const safe = { name: tool.name, description: scrub.text(tool.description || '').slice(0, 4096), inputSchema: scrub.walk(schema), schemaHash: identity(tool) };
        names.add(tool.name); tools.push(safe);
      }
      boundedJSON(tools, maxPublicBytes, 'connection_tool_limit'); check();
      cursor = result.nextCursor;
      if (!cursor) { if (!tools.length) throw mcpError('connection_invalid_result'); return tools; }
      if (typeof cursor !== 'string' || cursor.length > 1024 || cursors.has(cursor)) throw mcpError('connection_tool_limit');
      cursors.add(cursor);
    }
    throw mcpError('connection_tool_limit');
  }

  async withClient(connection, { signal: callerSignal, isCurrent }, work) {
    const selected = this.validate(connection);
    if (typeof isCurrent !== 'function' || callerSignal !== undefined && !(callerSignal instanceof AbortSignal)) throw mcpError('invalid_connection');
    const controller = new AbortController(), signal = controller.signal;
    const cancel = () => controller.abort(mcpError('connection_aborted'));
    if (callerSignal?.aborted) cancel();
    else callerSignal?.addEventListener('abort', cancel, { once: true });
    const expires = Date.now() + this.network.timeout;
    const deadline = setTimeout(() => controller.abort(mcpError('connection_timeout')), this.network.timeout);
    let client, transport, dispatched = false;
    const check = () => {
      if (signal.aborted) throw signal.reason;
      let current = false; try { current = isCurrent() === true; } catch { /* An invalidated owner lease fails closed. */ }
      if (!current) throw mcpError('connection_stale');
    };
    const guard = async operation => { check(); const result = await waitForMCP(operation(), signal); check(); return result; };
    try {
      check();
      const credentials = selected.authType === 'bearer' ? await guard(() => this.secretStore.read(selected)) : {};
      const token = selected.authType === 'bearer' ? credentials?.token : undefined;
      if (selected.authType === 'bearer' && !tokenValue(token)) throw mcpError('connection_auth_required');
      const scrub = redactor(token);
      transport = new StreamableHTTPClientTransport(new URL(selected.url), {
        requestInit: { redirect: 'manual', ...(token ? { headers: { Authorization: `Bearer ${token}` } } : {}) },
        reconnectionOptions: { maxRetries: 0, initialReconnectionDelay: 1000, maxReconnectionDelay: 1000, reconnectionDelayGrowFactor: 1 },
        fetch: (url, init = {}) => {
          const combined = init.signal ? AbortSignal.any([signal,init.signal]) : signal;
          const send = () => this.network.fetch(selected, url, init, { signal:combined, check, beforeDispatch: () => {
            check();
            if (init.method === 'POST' && typeof init.body === 'string' && JSON.parse(init.body).method === 'tools/call') dispatched = true;
          } });
          return replayableMCP(init) ? recoverRead(send,{signal:combined,check,deadline:expires}) : send();
        }
      });
      client = new Client({ name: 'tormie-macos-capabilities', version: '1.0.0' }, { capabilities: {} });
      client.onerror = () => {}; // Untrusted server diagnostics must never reach logs.
      await guard(() => client.connect(transport, { timeout: this.network.timeout, signal }));
      const result = await work({ client, guard, scrub, check, signal }); check(); return result;
    } catch (error) {
      // Once dispatched, even an abort or lost lease cannot establish whether a
      // remote side effect happened. No result is published and no call retries.
      if (dispatched) throw mcpError('connection_call_uncertain');
      check();
      if (error instanceof MCPServiceError) throw error;
      throw mcpError('connection_unavailable');
    } finally {
      clearTimeout(deadline); callerSignal?.removeEventListener('abort', cancel); controller.abort(mcpError('connection_aborted'));
      await Promise.allSettled([client?.close(), transport?.close()]);
    }
  }
}
