-- Website-only storage. Never bind the product service database here.
CREATE TABLE IF NOT EXISTS early_access (
  email TEXT PRIMARY KEY NOT NULL,
  created_at INTEGER NOT NULL,
  consent_version TEXT NOT NULL
);

-- Short-lived, keyed HMACs only; no raw IP address is persisted.
CREATE TABLE IF NOT EXISTS early_access_limits (
  key TEXT PRIMARY KEY NOT NULL,
  attempts INTEGER NOT NULL CHECK (attempts BETWEEN 0 AND 5),
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS early_access_limits_expiry
  ON early_access_limits (expires_at);
