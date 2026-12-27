// A single synchronous history projection can re-check many ancestors.
// Share decoding work only. Never memoize a permission check, a host's
// availability, a recipient's scope or the outcome of evidence validation.
const pages = new WeakMap();

export function withHistoryReads(store, user, project) {
  const previous = pages.get(store);
  const page = {user, inputs: new Map(), remaining: 16 * 1024 * 1024};
  pages.set(store, page);
  try { return project(); }
  finally {
    if (previous) pages.set(store, previous);
    else pages.delete(store);
  }
}

export function historyInputs(store, user) {
  const page = pages.get(store);
  return page?.user === user ? page : undefined;
}

// Only the account catalog is built entirely from static definitions and
// local connection rows. Observe both same-connection writes and commits
// on other connections. Never retain a view from an open transaction.
export function accountCatalog(store, user, load) {
  const page = historyInputs(store, user);
  if (!page || store.db.isTransaction) return load();
  const {writes, version} = store.db.prepare(
    'SELECT total_changes() AS writes, data_version AS version FROM pragma_data_version'
  ).get();
  const prior = page.catalog;
  if (prior && prior.writes === writes && prior.version === version) return prior.items;
  const items = load();
  page.catalog = {writes, version, items};
  return items;
}
