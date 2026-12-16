import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);

// Never echo a child error, its argv, the cursor, or its captured stdout.
async function cli(args) {
  try {
    const { stdout } = await run('tormie', ['--json', ...args], { maxBuffer: 64 * 1024 * 1024 });
    return JSON.parse(stdout);
  } catch {
    throw new Error('Read failed. Check Tormie CLI and the saved Notes read grant.');
  }
}

export async function readNotes({ origin, email, userId, request = cli, progress = () => {} }) {
  if (!origin || !email) throw new Error('Specify the expected service and account.');
  const status = await request(['auth', 'status']);
  const id = status.account?.id;
  if (!status.connected || !id || status.origin !== origin || status.account.email !== email ||
      (userId && userId !== id)) throw new Error('Unexpected saved workspace.');
  const identity = ['--base-url', origin, '--expected-user-id', id, '--expected-email', email];
  const { user } = await request([...identity, 'auth', 'session']);
  if (user?.id !== id || user.email !== email) throw new Error('Live workspace mismatch.');

  const notes = [], seen = new Set(), cursors = new Set();
  let cursor, total, revision;
  do {
    const args = [...identity, 'notes', 'list', '--limit', '100'];
    if (cursor) args.push('--cursor', cursor);
    const page = await request(args);
    if (total === undefined) {
      total = page.total;
      revision = page.notes_revision;
    }
    if (!Number.isSafeInteger(total) || total !== page.total || revision !== page.notes_revision ||
        !Array.isArray(page.records)) throw new Error('Notes changed or coverage unavailable. Run again.');
    for (const row of page.records) {
      if (row.user_id !== id || row.deleted_at || !row.id || seen.has(row.id))
        throw new Error('Inconsistent source identity or visibility.');
      seen.add(row.id);
      const { id: recordId, text, captured_at, kind, meta } = row;
      notes.push({ id: recordId, text, captured_at, kind, meta: {
        source: meta?.source, text_layer: meta?.text_layer, transcript: meta?.transcript
      } });
    }
    cursor = page.next_cursor;
    if (cursor && (cursors.has(cursor) || !page.records.length)) throw new Error('Cursor did not advance.');
    cursors.add(cursor);
    progress(notes.length, total);
  } while (cursor);
  if (notes.length !== total) throw new Error('Incomplete Notes scan.');
  return notes;
}
