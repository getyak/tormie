import { createServer } from 'node:http';
import { timingSafeEqual } from 'node:crypto';

// The control port is a fixture-only channel. It is a separate loopback
// listener with its own token, so no control is reachable through the
// product API surface.
export function createControlServer({ token, gate, ledger, status, actions }) {
  const authorized = request => {
    const supplied = request.headers['x-fixture-token']
      || (request.headers.authorization?.startsWith('Bearer ') ? request.headers.authorization.slice(7) : '');
    if (typeof supplied !== 'string' || supplied.length !== token.length) return false;
    return timingSafeEqual(Buffer.from(supplied), Buffer.from(token));
  };

  const json = (response, status, body) => {
    response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'private, no-store' }).end(JSON.stringify(body));
  };

  const body = async request => {
    const chunks = [];
    let size = 0;
    for await (const chunk of request) {
      size += chunk.length;
      if (size > 64 * 1024) throw new Error('The control request is too large.');
      chunks.push(chunk);
    }
    if (!chunks.length) return {};
    try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new Error('The control request is not valid JSON.'); }
  };

  const server = createServer(async (request, response) => {
    response.setHeader('Cache-Control', 'private, no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    if (!authorized(request)) {
      ledger.append({ type: 'control_denied', path: request.url });
      return json(response, 401, { error: { code: 'control_token_required', message: 'Present the fixture control token.' } });
    }
    const url = new URL(request.url, 'http://127.0.0.1');
    const path = url.pathname;
    try {
      if (path === '/control/status' && request.method === 'GET') return json(response, 200, status());
      if (path === '/control/counters' && request.method === 'GET') return json(response, 200, { counters: ledger.counters });
      if (path === '/control/counters/reset' && request.method === 'POST') {
        ledger.reset();
        return json(response, 200, { counters: ledger.counters });
      }
      if (path === '/control/hold' && request.method === 'POST') {
        const input = await body(request);
        return json(response, 201, { rule: gate.armHold(input) });
      }
      if (path === '/control/held' && request.method === 'GET') return json(response, 200, { held: gate.held() });
      if (path === '/control/release' && request.method === 'POST') {
        const input = await body(request);
        return json(response, 200, { released: gate.release(input.id || null) });
      }
      if (path === '/control/drop' && request.method === 'POST') {
        const input = await body(request);
        return json(response, 201, { rule: gate.armDrop(input) });
      }
      if (path === '/control/model/hold' && request.method === 'POST') {
        const input = await body(request);
        return json(response, 201, { model: await actions.holdModel(input.count) });
      }
      if (path === '/control/model/release' && request.method === 'POST') {
        return json(response, 200, { released: await actions.releaseModel() });
      }
      if (path === '/control/cut' && request.method === 'POST') return json(response, 200, { cut: await actions.cut() });
      if (path === '/control/restore' && request.method === 'POST') return json(response, 200, { cut: await actions.restore() });
      if (path === '/control/restart' && request.method === 'POST') {
        const input = await body(request);
        return json(response, 200, { restarted: await actions.restart(input.realm || 'primary') });
      }
      if (path === '/control/stop' && request.method === 'POST') {
        await actions.stop();
        return json(response, 200, { stopping: true });
      }
      if (path === '/control/events' && request.method === 'GET') {
        const since = Number(url.searchParams.get('since') || 0);
        const limit = Math.min(2000, Number(url.searchParams.get('limit') || 200));
        return json(response, 200, { events: ledger.since(Number.isFinite(since) ? since : 0, limit) });
      }
      if (path === '/control/manifest' && request.method === 'GET') return json(response, 200, status().manifest || {});
      return json(response, 404, { error: { code: 'control_not_found', message: 'Unknown fixture control.' } });
    } catch (error) {
      return json(response, 400, { error: { code: 'control_request_invalid', message: error.message } });
    }
  });

  return server;
}
