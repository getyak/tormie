import {grantSyntheticProcessing} from '../../../tests/helpers/privacy.mjs';
import { EventEmitter } from 'node:events';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApplication } from '../../../server/http.mjs';
import { createPreviewServer } from '../../../scripts/serve.mjs';
import { configuration } from '../../../server/config.mjs';

// Disposable, synthetic provider protocol. Never reads private configuration.
class SyntheticProvider extends EventEmitter {
  readyState = 0; bufferedAmount = 0;
  constructor() { super(); queueMicrotask(() => { this.readyState = 1; this.emit('open'); }); }
  send(bytes) {
    if ((bytes[1] >> 4) !== 2) return;
    const final = (bytes[1] & 2) !== 0;
    const payload = Buffer.from(JSON.stringify({ result: { text: final ? '明天 review the final PR。' : '明天 review the pull request。' } }));
    const sequence = Buffer.alloc(4); sequence.writeInt32BE(1);
    const size = Buffer.alloc(4); size.writeUInt32BE(payload.length);
    queueMicrotask(() => this.emit('message', Buffer.concat([Buffer.from([0x11, final ? 0x93 : 0x91, 0x10, 0]), sequence, size, payload])));
  }
  terminate() { this.readyState = 3; this.emit('close'); }
}
const directory = await mkdtemp(join(tmpdir(), 'synthetic-native-live-'));
const app = createApplication({ config: configuration({ TORMIE_DATA_DIR: directory, VOICE_ASR_PROVIDER: 'doubao', DOUBAO_ASR_APP_ID: 'synthetic', DOUBAO_ASR_ACCESS_TOKEN: 'synthetic', DOUBAO_ASR_STREAMING_RESOURCE_ID: 'volc.seedasr.sauc.duration' }), voiceProvider: SyntheticProvider });
const server = createPreviewServer({ application: app });
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const user = app.store.createUser('synthetic-native-live@example.invalid', 'synthetic-password');
grantSyntheticProcessing(app,user);
const session = app.store.issueSession(user.id);
await writeFile(process.argv[2], JSON.stringify({ origin: `http://127.0.0.1:${server.address().port}`, user: user.id, token: session.token }));
async function stop() { await app.close(); await new Promise(resolve => server.close(resolve)); await rm(directory, { recursive: true, force: true }); process.exit(0); }
process.once('SIGTERM', stop); process.once('SIGINT', stop);
