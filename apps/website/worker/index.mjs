import { filmPath, serveFilm } from "./film.mjs";

const BODY_LIMIT = 2048;
const HOUR = 60 * 60 * 1000;
const CONSENT_VERSION = "2026-11-07";
const UNAVAILABLE = "Please try again later.";

function secure(response, url) {
  const headers = new Headers(response.headers);
  const playground = url.pathname === '/playground/' || url.pathname === '/playground/index.html';
  const webEntry = ['/', '/index.html', '/download', '/download/', '/download/index.html'].includes(url.pathname);
  // Keep the authored document intact; do not inject an analytics script that
  // conflicts with its CSP. Cloudflare Web Analytics honors no-transform.
  if (headers.get('Content-Type')?.includes('text/html')) {
    const cache = headers.get('Cache-Control') || 'public, max-age=0, must-revalidate';
    if (!/(?:^|,)\s*no-transform\s*(?:,|$)/i.test(cache)) headers.set('Cache-Control', `${cache}, no-transform`);
  }
  headers.set(
    "Content-Security-Policy",
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; media-src 'self'; connect-src " + (playground ? "'none'" : webEntry ? "'self' https://app.tormie.com" : "'self'") + "; object-src 'none'; base-uri 'self'; form-action " + (playground ? "'none'" : "'self'") + "; frame-ancestors " + (playground ? "'self'" : "'none'"),
  );
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  headers.set("X-Frame-Options", playground ? "SAMEORIGIN" : "DENY");
  if (
    url.protocol === "https:" &&
    ["tormie.com", "www.tormie.com"].includes(url.hostname)
  ) {
    headers.set("Strict-Transport-Security", "max-age=31536000");
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function json(status, payload, headers = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...headers,
    },
  });
}

function failure(status, error, headers) {
  return json(status, { ok: false, error }, headers);
}

function normalizeEmail(value) {
  if (typeof value !== "string") return null;
  const email = value.trim().toLowerCase();
  if (
    email.length > 254 ||
    !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9.-]+\.[a-z]{2,63}$/.test(email)
  )
    return null;
  const [local, domain] = email.split("@");
  if (
    local.length > 64 ||
    local.startsWith(".") ||
    local.endsWith(".") ||
    local.includes("..")
  )
    return null;
  if (
    domain
      .split(".")
      .some(
        (label) =>
          !label ||
          label.length > 63 ||
          label.startsWith("-") ||
          label.endsWith("-"),
      )
  )
    return null;
  return email;
}

async function readBody(request) {
  if (Number(request.headers.get("Content-Length")) > BODY_LIMIT)
    return { status: 413 };
  if (!request.body) return { status: 400 };
  const reader = request.body.getReader();
  const parts = [];
  let length = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > BODY_LIMIT) {
        await reader.cancel();
        return { status: 413 };
      }
      parts.push(value);
    }
    const bytes = new Uint8Array(length);
    let offset = 0;
    for (const part of parts) {
      bytes.set(part, offset);
      offset += part.byteLength;
    }
    return {
      value: JSON.parse(
        new TextDecoder("utf-8", { fatal: true }).decode(bytes),
      ),
    };
  } catch {
    return { status: 400 };
  } finally {
    reader.releaseLock();
  }
}

async function limiterKey(ip, bucket, secret) {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    encoder.encode(`${bucket}:${ip}`),
  );
  return Array.from(new Uint8Array(signature), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

const windowsReleaseBase = "https://github.com/getyak/tormie/releases";
// Change the cache key when the website ships a newly verified fallback.
const windowsFallback = "windows-v0.1.6";
const windowsChannel = `https://raw.githubusercontent.com/getyak/tormie/windows-downloads/windows-x64.json?preview=${windowsFallback}`;
const windowsTagPattern = /^windows-v(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)$/;
const windowsDownloadFiles = new Map([
  ["/download/windows", "Tormie-Windows-x64-Setup.exe"],
  ["/download/windows/checksum", "SHA256SUMS.txt"],
]);

async function windowsDownload(request, filename) {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return failure(405, "Method not allowed.", { Allow: "GET, HEAD" });
  }

  let tag = windowsFallback;
  try {
    const response = await fetch(windowsChannel, {
      headers: { "User-Agent": "Tormie-Website" },
      redirect: "error",
      signal: AbortSignal.timeout(2500),
    });
    if (response.ok) {
      const release = await response.json();
      if (typeof release?.tag === "string" && windowsTagPattern.test(release.tag)
          && typeof release.sha256 === "string" && /^[a-f0-9]{64}$/.test(release.sha256)) {
        tag = release.tag;
      }
    }
  } catch {
    // The verified preview remains available if the channel cannot be read.
  }

  return new Response(null, {
    status: 302,
    headers: {
      Location: `${windowsReleaseBase}/download/${tag}/${filename}`,
      "Cache-Control": "public, max-age=60",
    },
  });
}

async function earlyAccess(request, env, url) {
  if (request.method !== "POST")
    return failure(405, "Method not allowed.", { Allow: "POST" });
  const site = request.headers.get("Sec-Fetch-Site");
  if (
    request.headers.get("Origin") !== url.origin ||
    (site && site !== "same-origin")
  )
    return failure(403, "Request not allowed.");
  if (
    request.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase() !==
    "application/json"
  )
    return failure(415, "Please submit JSON.");
  const body = await readBody(request);
  if (body.status) return failure(body.status, "Please check your submission.");
  const payload = body.value;
  if (
    !payload ||
    Array.isArray(payload) ||
    typeof payload !== "object" ||
    payload.consent !== true ||
    (payload.website !== undefined && typeof payload.website !== "string")
  ) {
    return failure(400, "Please check your email and consent.");
  }
  const email = normalizeEmail(payload.email);
  if (!email) return failure(400, "Please check your email and consent.");
  // A filled decoy is acknowledged without persisting any submitted values.
  if (payload.website?.trim()) return json(200, { ok: true });
  if (
    !env.WAITLIST_DB ||
    typeof env.WAITLIST_SALT !== "string" ||
    env.WAITLIST_SALT.length < 32
  )
    return failure(503, UNAVAILABLE);

  try {
    const now = Date.now();
    const bucket = Math.floor(now / HOUR);
    const expires = (bucket + 1) * HOUR;
    const key = await limiterKey(
      request.headers.get("CF-Connecting-IP") || "unavailable",
      bucket,
      env.WAITLIST_SALT,
    );
    const db = env.WAITLIST_DB;
    // D1 batch is one transaction. Insertion is gated by the same serialized
    // counter that is incremented below, so concurrent requests cannot overshoot.
    const results = await db.batch([
      db
        .prepare(
          "INSERT INTO early_access_limits (key, attempts, expires_at) VALUES (?, 0, ?) ON CONFLICT (key) DO NOTHING",
        )
        .bind(key, expires),
      db
        .prepare(
          "INSERT INTO early_access (email, created_at, consent_version) SELECT ?, ?, ? FROM early_access_limits WHERE key = ? AND attempts < 5 ON CONFLICT (email) DO NOTHING",
        )
        .bind(email, now, CONSENT_VERSION, key),
      db
        .prepare(
          "UPDATE early_access_limits SET attempts = attempts + 1 WHERE key = ? AND attempts < 5 RETURNING attempts",
        )
        .bind(key),
      db
        .prepare(
          "DELETE FROM early_access_limits WHERE key IN (SELECT key FROM early_access_limits WHERE expires_at <= ? ORDER BY expires_at LIMIT 100)",
        )
        .bind(now),
    ]);
    if (results.length !== 4 || results.some((result) => !result.success))
      return failure(503, UNAVAILABLE);
    if (results[2].results?.length !== 1)
      return failure(429, "Please try again later.", {
        "Retry-After": String(Math.max(1, Math.ceil((expires - now) / 1000))),
      });
    return json(200, { ok: true });
  } catch {
    // No applicant values, request bodies, IPs or provider errors are logged.
    return failure(503, UNAVAILABLE);
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    let response;
    if (
      url.hostname === "www.tormie.com" ||
      (url.hostname === "tormie.com" && url.protocol !== "https:")
    ) {
      response = new Response(null, {
        status: 308,
        headers: { Location: `https://tormie.com${url.pathname}${url.search}` },
      });
    } else if (url.pathname === filmPath) {
      response = serveFilm(request, env.ASSETS);
    } else if (windowsDownloadFiles.has(url.pathname)) {
      response = await windowsDownload(request, windowsDownloadFiles.get(url.pathname));
    } else if (url.pathname === "/api/early-access") {
      response = await earlyAccess(request, env, url);
    } else if (url.pathname === "/api" || url.pathname.startsWith("/api/")) {
      response = failure(404, "Not found.");
    } else {
      try {
        response = await env.ASSETS.fetch(request);
      } catch {
        response = failure(503, UNAVAILABLE);
      }
    }
    return secure(response, url);
  },
};
