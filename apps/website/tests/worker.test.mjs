import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import worker from "../worker/index.mjs";

const origin = "https://tormie.com";
const valid = {
  email: "early-access@example.invalid",
  consent: true,
  website: "",
};
const salt = "synthetic-test-secret-at-least-32-characters";

function request(
  body = valid,
  { headers = {}, url = `${origin}/api/early-access`, method = "POST" } = {},
) {
  return new Request(url, {
    method,
    headers: {
      "Content-Type": "application/json",
      Origin: origin,
      "Sec-Fetch-Site": "same-origin",
      "CF-Connecting-IP": "192.0.2.8",
      ...headers,
    },
    ...(method === "GET" || method === "HEAD"
      ? {}
      : { body: typeof body === "string" ? body : JSON.stringify(body) }),
  });
}

function database(t) {
  const db = new DatabaseSync(":memory:");
  db.exec(
    readFileSync(
      new URL("../migrations/0001_early_access.sql", import.meta.url),
      "utf8",
    ),
  );
  t.after(() => db.close());
  return {
    db,
    prepare(sql) {
      return { bind: (...values) => ({ sql, values }) };
    },
    async batch(statements) {
      db.exec("BEGIN IMMEDIATE");
      try {
        const results = statements.map(({ sql, values }) => {
          const statement = db.prepare(sql);
          const results = statement.all(...values);
          return {
            success: true,
            results,
            meta: {
              changes: db.prepare("SELECT changes() AS count").get().count,
            },
          };
        });
        db.exec("COMMIT");
        return results;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
  };
}

function setup(t) {
  const binding = database(t);
  return { binding, env: { WAITLIST_DB: binding, WAITLIST_SALT: salt } };
}

test("live submission fails closed without its separate database and secret", async (t) => {
  const binding = database(t);
  for (const env of [
    {},
    { WAITLIST_SALT: salt },
    { WAITLIST_DB: binding },
    { WAITLIST_DB: binding, WAITLIST_SALT: "short" },
  ]) {
    const response = await worker.fetch(request(), env);
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), {
      ok: false,
      error: "Please try again later.",
    });
  }
});

test("stores only normalized email, creation time and consent; duplicate remains neutral", async (t) => {
  const { env, binding } = setup(t);
  const first = await worker.fetch(
    request({ ...valid, email: " Early-Access@Example.Invalid " }),
    env,
  );
  assert.equal(first.status, 200);
  assert.deepEqual(await first.json(), { ok: true });
  const saved = binding.db.prepare("SELECT * FROM early_access").all();
  assert.equal(saved.length, 1);
  assert.equal(saved[0].email, valid.email);
  assert.equal(saved[0].consent_version, "2026-11-07");
  assert.ok(Number.isSafeInteger(saved[0].created_at));
  assert.deepEqual(Object.keys(saved[0]).sort(), [
    "consent_version",
    "created_at",
    "email",
  ]);
  const second = await worker.fetch(request(), env);
  assert.equal(second.status, 200);
  assert.deepEqual(await second.json(), { ok: true });
  assert.deepEqual(
    binding.db.prepare("SELECT * FROM early_access").all(),
    saved,
  );
  const limit = binding.db.prepare("SELECT * FROM early_access_limits").get();
  assert.equal(limit.attempts, 2);
  assert.match(limit.key, /^[a-f0-9]{64}$/);
  assert.ok(!JSON.stringify(limit).includes("192.0.2.8"));
});

test("rejects invalid consent and email without storing applicant or limiter rows", async (t) => {
  const { env, binding } = setup(t);
  for (const payload of [
    { ...valid, consent: false },
    { ...valid, consent: "true" },
    { email: valid.email },
    { ...valid, email: "" },
    { ...valid, email: "bad" },
    { ...valid, email: "a@@example.com" },
    { ...valid, email: "a b@example.com" },
    { ...valid, email: "a@example..com" },
    { ...valid, email: `${"a".repeat(245)}@example.com` },
    { ...valid, email: 10 },
    null,
    [],
    { ...valid, website: 123 },
  ]) {
    assert.equal((await worker.fetch(request(payload), env)).status, 400);
  }
  assert.equal(
    binding.db.prepare("SELECT count(*) AS n FROM early_access").get().n,
    0,
  );
  assert.equal(
    binding.db.prepare("SELECT count(*) AS n FROM early_access_limits").get().n,
    0,
  );
});

test("requires same-origin JSON and rejects malformed or oversized bodies", async (t) => {
  const { env, binding } = setup(t);
  for (const options of [
    { headers: { Origin: "https://other.invalid" } },
    { headers: { Origin: "null" } },
    { headers: { "Sec-Fetch-Site": "cross-site" } },
    { headers: { "Sec-Fetch-Site": "same-site" } },
  ])
    assert.equal(
      (await worker.fetch(request(valid, options), env)).status,
      403,
    );
  assert.equal(
    (
      await worker.fetch(
        request(valid, { headers: { "Content-Type": "text/plain" } }),
        env,
      )
    ).status,
    415,
  );
  assert.equal((await worker.fetch(request("{"), env)).status, 400);
  assert.equal(
    (await worker.fetch(request(" ".repeat(2049)), env)).status,
    413,
  );
  assert.equal(
    (
      await worker.fetch(
        request(valid, { headers: { "Content-Length": "3000" } }),
        env,
      )
    ).status,
    413,
  );
  const missingOrigin = request();
  missingOrigin.headers.delete("Origin");
  assert.equal((await worker.fetch(missingOrigin, env)).status, 403);
  assert.equal(
    binding.db.prepare("SELECT count(*) AS n FROM early_access").get().n,
    0,
  );
});

test("honeypot receives neutral acknowledgement without storage", async (t) => {
  const { env, binding } = setup(t);
  const response = await worker.fetch(
    request({ ...valid, website: "https://spam.invalid" }),
    env,
  );
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true });
  assert.equal(
    binding.db.prepare("SELECT count(*) AS n FROM early_access").get().n,
    0,
  );
  assert.equal(
    binding.db.prepare("SELECT count(*) AS n FROM early_access_limits").get().n,
    0,
  );
});

test("atomic hourly limit permits exactly five of concurrent submissions", async (t) => {
  const { env, binding } = setup(t);
  const results = await Promise.all(
    Array.from({ length: 12 }, (_, index) =>
      worker.fetch(
        request({ ...valid, email: `synthetic-${index}@example.invalid` }),
        env,
      ),
    ),
  );
  assert.equal(results.filter((response) => response.status === 200).length, 5);
  const rejected = results.filter((response) => response.status === 429);
  assert.equal(rejected.length, 7);
  assert.ok(Number(rejected[0].headers.get("Retry-After")) > 0);
  assert.equal(
    binding.db.prepare("SELECT count(*) AS n FROM early_access").get().n,
    5,
  );
  assert.equal(
    binding.db.prepare("SELECT attempts FROM early_access_limits").get()
      .attempts,
    5,
  );
  assert.equal(
    (
      await worker.fetch(
        request(
          { ...valid, email: "other-ip@example.invalid" },
          { headers: { "CF-Connecting-IP": "192.0.2.9" } },
        ),
        env,
      )
    ).status,
    200,
  );
});

test("cleans expired limiter rows in a bounded batch", async (t) => {
  const { env, binding } = setup(t);
  const statement = binding.db.prepare(
    "INSERT INTO early_access_limits (key, attempts, expires_at) VALUES (?, 5, 1)",
  );
  for (let index = 0; index < 150; index++) statement.run(`expired-${index}`);
  assert.equal((await worker.fetch(request(), env)).status, 200);
  assert.equal(
    binding.db
      .prepare(
        "SELECT count(*) AS n FROM early_access_limits WHERE expires_at = 1",
      )
      .get().n,
    50,
  );
});

test("new hourly window allows submission without changing previously saved consent", async (t) => {
  const { env, binding } = setup(t);
  t.mock.method(Date, "now", () => 1794000000000);
  for (let index = 0; index < 5; index++)
    assert.equal((await worker.fetch(request(), env)).status, 200);
  assert.equal((await worker.fetch(request(), env)).status, 429);
  const saved = binding.db.prepare("SELECT * FROM early_access").get();
  Date.now.mock.mockImplementation(() => 1794003600000);
  assert.equal((await worker.fetch(request(), env)).status, 200);
  assert.deepEqual(
    binding.db.prepare("SELECT * FROM early_access").get(),
    saved,
  );
  assert.equal(
    binding.db.prepare("SELECT count(*) AS n FROM early_access_limits").get().n,
    1,
  );
  assert.equal(
    binding.db.prepare("SELECT attempts FROM early_access_limits").get()
      .attempts,
    1,
  );
});

test("database errors never produce success or reveal submitted values", async (t) => {
  const { env, binding } = setup(t);
  binding.db.exec("DROP TABLE early_access");
  const response = await worker.fetch(request(), env);
  assert.equal(response.status, 503);
  const body = await response.text();
  assert.ok(!body.includes(valid.email));
  assert.ok(!body.includes("SQL"));
  assert.equal(
    binding.db.prepare("SELECT count(*) AS n FROM early_access_limits").get().n,
    0,
  );
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  assert.equal(response.headers.get("Access-Control-Allow-Origin"), null);
});

test("API never exposes applications or falls through to website assets", async () => {
  const env = {
    ASSETS: {
      fetch() {
        throw new Error("API fell through");
      },
    },
  };
  const getResponse = await worker.fetch(
    request(undefined, { method: "GET" }),
    env,
  );
  assert.equal(getResponse.status, 405);
  assert.equal(getResponse.headers.get("Allow"), "POST");
  assert.equal(
    (
      await worker.fetch(
        request(undefined, { method: "GET", url: `${origin}/api/unknown` }),
        env,
      )
    ).status,
    404,
  );
});

test("upgrades public apex HTTP requests before serving any assets", async () => {
  let assetRequests = 0;
  const response = await worker.fetch(
    new Request("http://tormie.com/privacy/?from=home&mode=quiet"),
    {
      ASSETS: {
        async fetch() {
          assetRequests++;
          return new Response("insecure asset");
        },
      },
    },
  );
  assert.equal(response.status, 308);
  assert.equal(
    response.headers.get("Location"),
    "https://tormie.com/privacy/?from=home&mode=quiet",
  );
  assert.equal(assetRequests, 0);
});

test("upgrades public HTTP submissions before reading or writing applications", async (t) => {
  const { env, binding } = setup(t);
  const response = await worker.fetch(
    request(valid, {
      url: "http://tormie.com/api/early-access?from=beta",
      headers: { Origin: "http://tormie.com" },
    }),
    env,
  );
  assert.equal(response.status, 308);
  assert.equal(
    response.headers.get("Location"),
    "https://tormie.com/api/early-access?from=beta",
  );
  assert.equal(
    binding.db.prepare("SELECT count(*) AS n FROM early_access").get().n,
    0,
  );
  assert.equal(
    binding.db.prepare("SELECT count(*) AS n FROM early_access_limits").get().n,
    0,
  );
});

test("redirects public www hostname and secures preview static responses", async () => {
  const redirected = await worker.fetch(
    new Request("http://www.tormie.com/path?q=1"),
    {},
  );
  assert.equal(redirected.status, 308);
  assert.equal(
    redirected.headers.get("Location"),
    "https://tormie.com/path?q=1",
  );
  for (const url of [
    "https://tormie-preview.workers.dev/",
    "http://tormie-preview.workers.dev/path?q=1",
    "http://localhost:8787/",
    "http://127.0.0.1:8787/",
    `${origin}/`,
  ]) {
    const response = await worker.fetch(new Request(url), {
      ASSETS: {
        fetch: async () =>
          new Response("asset", {
            headers: { "Content-Type": "text/html", ETag: "keep" },
          }),
      },
    });
    assert.equal(response.status, 200);
    assert.equal(await response.text(), "asset");
    assert.equal(response.headers.get("ETag"), "keep");
    assert.equal(response.headers.get("X-Content-Type-Options"), "nosniff");
    assert.match(
      response.headers.get("Content-Security-Policy"),
      /frame-ancestors 'none'/,
    );
  }
});

test('the homepage and download page can check the app session', async () => {
  const env = { ASSETS: { fetch: async () => new Response('page', { headers: { 'Content-Type': 'text/html' } }) } };
  for (const path of ['/', '/download/']) {
    const response = await worker.fetch(new Request(origin + path), env);
    assert.match(response.headers.get('Content-Security-Policy'), /connect-src 'self' https:\/\/app\.tormie\.com;/);
  }
  const support = await worker.fetch(new Request(origin + '/support/'), env);
  assert.match(support.headers.get('Content-Security-Policy'), /connect-src 'self';/);
});

test('only the exact playground documents allow same-origin framing', async () => {
  const env = { ASSETS: { fetch: async () => new Response('sample', { headers: { 'Content-Type': 'text/html' } }) } };
  for (const path of ['/playground/', '/playground/index.html']) {
    const response = await worker.fetch(new Request(origin + path), env);
    assert.equal(response.headers.get('X-Frame-Options'), 'SAMEORIGIN');
    assert.match(response.headers.get('Content-Security-Policy'), /frame-ancestors 'self'/);
    assert.match(response.headers.get('Permissions-Policy'), /microphone=\(\)/);
  }
  for (const path of ['/', '/privacy/', '/playground/other', '/playground-unsafe/']) {
    const response = await worker.fetch(new Request(origin + path), env);
    assert.equal(response.headers.get('X-Frame-Options'), 'DENY');
    assert.match(response.headers.get('Content-Security-Policy'), /frame-ancestors 'none'/);
  }
});

test('HTML declines edge script injection while retaining its existing cache policy', async () => {
  const response = await worker.fetch(new Request(origin + '/playground/'), { ASSETS: { fetch: async () => new Response('example', { headers: { 'Content-Type': 'text/html', 'Cache-Control': 'public, max-age=0, must-revalidate' } }) } });
  assert.match(response.headers.get('Cache-Control'), /no-transform/);
  assert.match(response.headers.get('Cache-Control'), /max-age=0/);
  assert.match(response.headers.get('Content-Security-Policy'), /connect-src 'none'/);
});

test("the Windows setup and checksum follow the published Windows channel", async (t) => {
  const fetchChannel = t.mock.method(globalThis, "fetch", async () =>
    Response.json({ tag: "windows-v0.2.1", sha256: "a".repeat(64) }));

  const setup = await worker.fetch(request(valid, {
    url: `${origin}/download/windows`,
    method: "GET",
  }), {});
  assert.equal(setup.status, 302);
  assert.equal(setup.headers.get("Location"),
    "https://github.com/getyak/tormie/releases/download/windows-v0.2.1/Tormie-Windows-x64-Setup.exe");

  const checksum = await worker.fetch(request(valid, {
    url: `${origin}/download/windows/checksum`,
    method: "HEAD",
  }), {});
  assert.equal(checksum.status, 302);
  assert.equal(checksum.headers.get("Location"),
    "https://github.com/getyak/tormie/releases/download/windows-v0.2.1/SHA256SUMS.txt");
  assert.equal(fetchChannel.mock.calls.length, 2);
  assert.ok(fetchChannel.mock.calls.every(call =>
    call.arguments[0] === "https://raw.githubusercontent.com/getyak/tormie/windows-downloads/windows-x64.json?preview=windows-v0.1.2"));
});

test("an invalid Windows channel entry falls back to the verified preview", async (t) => {
  const fetchChannel = t.mock.method(globalThis, "fetch", async () =>
    Response.json({ tag: "../cli-packages/v2", sha256: "f".repeat(64) }));
  const url = `${origin}/download/windows`;
  const denied = await worker.fetch(request(valid, { url }), {});
  assert.equal(denied.status, 405);
  assert.equal(fetchChannel.mock.calls.length, 0);
  const response = await worker.fetch(request(valid, { url, method: "GET" }), {});
  assert.equal(response.headers.get("Location"),
    "https://github.com/getyak/tormie/releases/download/windows-v0.1.2/Tormie-Windows-x64-Setup.exe");
});

test("when the Windows channel is offline the checksum points to the same verified preview", async (t) => {
  t.mock.method(globalThis, "fetch", async () => { throw new Error("Offline"); });
  for (const [suffix, filename] of [["", "Tormie-Windows-x64-Setup.exe"], ["/checksum", "SHA256SUMS.txt"]]) {
    const response = await worker.fetch(request(valid, {
      url: `${origin}/download/windows${suffix}`, method: "HEAD",
    }), {});
    assert.equal(response.status, 302);
    assert.equal(response.headers.get("Location"),
      `https://github.com/getyak/tormie/releases/download/windows-v0.1.2/${filename}`);
  }
});
