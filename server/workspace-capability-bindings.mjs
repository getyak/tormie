import { createHash } from 'node:crypto';

const hashText = text => createHash('sha256').update(text).digest('hex');

/** Document references are a view of reviewed access. This helper never saves a grant or executes a tool. */
export class WorkspaceCapabilityBindings {
  constructor({ capabilities, user, agent, frozen, allows, validatePath }) {
    Object.assign(this, { capabilities, user, agent, frozen, allows, validatePath });
  }

  manifest() {
    return this.resolved ??= this.capabilities ? (this.frozen
      ? this.capabilities.assertCurrent(this.user, this.agent, this.frozen)
      : this.capabilities.resolve(this.user, this.agent)) : { connections: [], skills: [] };
  }

  tool(path, content) {
    if (!path.startsWith('tools/')) return null;
    if (!path.endsWith('.json')) return { kind: 'tool_note', status: 'draft' };
    const { connection_id, tool_id, schema_hash } = JSON.parse(content);
    const kind = tool_id ? 'tool' : 'connection';
    const matches = this.manifest().connections.flatMap(connection => {
      if (connection.status !== 'connected' || connection.metadataOnly || (connection_id && connection.id !== connection_id)) return [];
      const tools = connection.tools.filter(tool => !tool.metadataOnly && (!tool_id || tool.name === tool_id) && (!schema_hash || tool.schemaHash === schema_hash));
      return tools.length ? [{ connection, tools }] : [];
    });
    if (matches.length !== 1) return { kind, status: 'draft' };
    const { connection, tools } = matches[0];
    return {
      kind, status: 'selected', connection_id: connection.id, generation: connection.generation,
      ...(connection.grantRevision !== undefined ? { grant_revision: connection.grantRevision } : {}),
      ...(tool_id ? { tool_id, schema_hash: tools[0].schemaHash } : { tool_names: tools.map(tool => tool.name) }),
    };
  }

  skillText(skill, path) {
    const selection = { id: skill.id, version: skill.version, hash: skill.hash, ...(path ? { path } : {}) };
    const parts = [];
    let offset = 0;
    do {
      // The exact manifest was checked before selecting this immutable package.
      const result = this.capabilities.readSkill(this.user, this.agent, { ...selection, offset, limit: 8000 });
      parts.push(result.text);
      offset = result.nextOffset;
    } while (offset !== null);
    return parts.join('');
  }

  *archiveSkills() {
    for (const skill of this.manifest().skills) {
      const binding = { id: skill.id, version: skill.version, hash: skill.hash };
      const prefix = `skills/${skill.id}/`;
      const resources = [undefined, ...skill.resources.map(resource => resource.path)];
      const paths = resources.map(path => prefix + (path ?? 'SKILL.md'));
      if (!paths.some(this.allows)) continue;
      let reason;
      if (skill.ready === false) reason = 'skill_unavailable';
      else if (!paths.every(this.allows)) reason = 'partial_selection';
      else {
        const folded = paths.map(path => path.toLowerCase());
        try {
          for (const path of paths) this.validatePath(path);
          if (new Set(folded).size !== paths.length || folded.some(path => folded.some(other => other.startsWith(path + '/')))) {
            reason = 'unsupported_paths';
          }
        } catch { reason = 'unsupported_paths'; }
      }
      yield { binding, reason, paths, read: index => this.skillText(skill, resources[index]) };
    }
  }

  skills({ revision, metadataOnly }) {
    const files = [];
    for (const skill of this.manifest().skills) {
      if (skill.ready === false) continue;
      const prefix = `skills/${skill.id}/`;
      const documents = [{ path: 'SKILL.md', hash: hashText(skill.instructions) }, ...skill.resources.filter(resource => resource.path.toLowerCase() !== 'skill.md')];
      const seen = new Set();
      for (const document of documents) {
        const path = prefix + document.path;
        if (!this.allows(path) || seen.has(path.toLowerCase())) continue;
        try { this.validatePath(path); } catch { continue; }
        seen.add(path.toLowerCase());
        const root = document.path === 'SKILL.md';
        const content = metadataOnly ? undefined : this.skillText(skill, root ? undefined : document.path);
        // Pagination binds the package identity as well as the text bytes. An unchanged
        // resource in a newly selected package must still begin a fresh read.
        const hash = hashText(`${skill.id}:${skill.version}:${skill.hash}:${document.hash}`);
        files.push({ path, revision, hash, content_hash: document.hash, bytes: content === undefined ? null : Buffer.byteLength(content),
          ...(content === undefined ? {} : { content }), virtual: true,
          binding: { kind: 'skill', status: 'selected', id: skill.id, version: skill.version, hash: skill.hash, ...(root ? {} : { resource: document.path }) },
        });
      }
    }
    return files;
  }
}
