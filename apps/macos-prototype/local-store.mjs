import { mkdirSync, readFileSync, writeFileSync, renameSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

export const readingRecord = 'I want two quiet hours to read this weekend, but I usually keep checking my phone. Help me make a plan that feels easy to start.';

export class LocalStore {
  constructor(directory) {
    this.directory = directory;
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    this.path = join(directory, 'workspace.json');
    this.data = existsSync(this.path) ? JSON.parse(readFileSync(this.path, 'utf8')) : {
      format: 1, agents: [], threads: [], runs: [], receipts: {},
      records: [readingRecord, 'A quieter place to write. A better way to come back.', 'Come back to the reading demo this weekend.'].map((text, index) => ({
        id: randomUUID(), text, version: 1, versions: [], synthetic: true,
        createdAt: new Date(Date.now() - index * 14 * 60000).toISOString()
      }))
    };
    for (const run of this.data.runs) {
      if (['running', 'starting', 'cancel_requested', 'queued'].includes(run.status)) {
        run.status = 'interrupted'; run.error = 'The app closed before this run was confirmed. Review the result before asking again.';
      }
    }
    this.save();
  }
  save() {
    writeFileSync(this.path + '.new', JSON.stringify(this.data, null, 2), { mode: 0o600 });
    renameSync(this.path + '.new', this.path);
  }
  require(collection, id) {
    const value = this.data[collection].find(item => item.id === id);
    if (!value) throw Object.assign(new Error('This item was not found.'), { status: 404 });
    return value;
  }
  snapshot(host) {
    return {
      localPrototype: true, host,
      agents: this.data.agents.map(({ skillPaths, ...agent }) => ({ ...agent, skillCount: skillPaths?.length || 0 })),
      records: this.data.records,
      threads: this.data.threads.map(({ sessionFile, profile, ...thread }) => thread),
      runs: this.data.runs.map(({ profile, ...run }) => ({ ...run, model: profile ? { provider: profile.provider, id: profile.model } : undefined,
        artifacts: (run.artifacts || []).map(({ localPath, previewPath, ...artifact }) => artifact)
      }))
    };
  }
}
