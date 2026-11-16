import { fail } from './store.mjs';

// A pre-split restore must never reopen the old test password onto private data.
// Offline migration uses Store directly, then starts the guarded application.
export function assertIdentityEmailIntegrity(store) {
  const invalid = store.db.prepare("SELECT 1 FROM identities i LEFT JOIN users u ON u.id=i.user_id WHERE u.id IS NULL OR i.email IS NULL OR trim(i.email)='' OR lower(trim(i.email))!=lower(trim(u.email)) LIMIT 1").get();
  if (invalid) fail(503, 'identity_email_migration_required', 'Account ownership must be corrected before this service starts.');
}

// A browser cookie can change in another tab while this tab still owns an old
// outbox. Its expected account must agree before any owned data is read/written.
export function requireIdentityContext(request, session, path, url) {
  if (!session) return;
  const bearer = request.headers.authorization?.startsWith('Bearer ');
  const header = request.headers['x-tormie-user-id'];
  const media = /^\/assets\/[0-9a-f-]+(?:\/preview)?$/i.test(path);
  const linking = /^\/auth\/(google|apple)\/start$/.test(path) && url.searchParams.get('link') === 'true';
  const parameters = media || linking ? url.searchParams.getAll('owner') : [];
  const contexts = [...(header === undefined ? [] : [header]), ...parameters];
  if (!bearer && !contexts.length) fail(409, 'user_context_required', 'Your account context ended. Sign in again.');
  if (parameters.length > 1) fail(409, 'user_context_mismatch', 'Your account changed. Sign in again.');
  for (const expected of contexts) {
    if (typeof expected !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(expected)) fail(409, 'user_context_required', 'Your account context ended. Sign in again.');
    if (expected !== session.user_id) fail(409, 'user_context_mismatch', 'Your account changed. Sign in again.');
  }
}
