// A local preview can offer the existing shared workspace without copying its
// credentials or pretending that the two services share a browser session.
export function sharedSignIn(origin, fetchImpl = fetch, { timeoutMs = 8000 } = {}) {
  let cached, expires = 0, pending;
  const unavailable = () => ({ origin, available: false, providers: { google: false, apple: false } });
  async function discover() {
    const controller = new AbortController();
    let deadline;
    const timedOut = new Promise((_, reject) => {
      deadline = setTimeout(() => { controller.abort(); reject(new Error('Shared sign-in discovery timed out.')); }, timeoutMs);
    });
    try {
      const read = async () => {
        const response = await fetchImpl(origin + '/api/v1/config', {
          method: 'GET', credentials: 'omit', redirect: 'error', signal: controller.signal,
          headers: { Accept: 'application/json', 'Cache-Control': 'no-store' },
        });
        if (!response.ok || Number(response.headers.get('content-length')) > 16384) throw new Error();
        const reader = response.body.getReader(), chunks = [];
        let length = 0;
        try {
          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            length += value.length;
            if (length > 16384) throw new Error();
            chunks.push(value);
          }
        } finally { await reader.cancel().catch(() => {}); }
        const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        const providers = data.auth?.providers;
        if (data.product !== 'Tormie' || typeof providers?.google !== 'boolean' || typeof providers?.apple !== 'boolean') throw new Error();
        return { origin, available: true, providers: { google: providers.google, apple: providers.apple } };
      };
      return await Promise.race([read(), timedOut]);
    } catch { return unavailable(); }
    finally { clearTimeout(deadline); controller.abort(); }
  }
  return async () => {
    if (cached && Date.now() < expires) return cached;
    if (!pending) pending = discover().then(result => {
      cached = result; expires = Date.now() + (result.available ? 30000 : 5000); return result;
    }).finally(() => { pending = null; });
    return pending;
  };
}
