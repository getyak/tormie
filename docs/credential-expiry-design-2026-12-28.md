# Credential expiry options — design (2026-12-28)

Status: approved by owner 2026-12-28 ("可以的"). Implementation in this PR;
deferred items are named explicitly at the end, not silently dropped.

## Problem

Developer-access credentials (knowledge-read and connector tokens, CLI device
grants) expire after at most 90 days (Web UI offers 7/30/90, default 30;
`POST /tokens` rejects lifetimes outside 1–90 days; CLI device grants are
fixed at 30 days). For a personal agent that runs unattended, expiry is not a
security event, it is an outage: a 401 at 3am, then a manual trip to
Developer access to mint a replacement. The owner hit exactly this on
2026-12-28. On Linux it is worse: `tormie auth login` cannot save a device
grant at all (`keychain_unsupported`, macOS Keychain only), so the only path
is a manually created token.

## Approved design

1. **Default expiry 90 days** (was 30 in the Web dialog).
2. **Add 365-day and never-expire options.** Choosing never-expire shows a
   risk prompt and requires an explicit acknowledgment checkbox before the
   credential can be created. The acknowledgment is enforced **server-side**,
   not only in the UI.
3. **Credential list shows last used** (already tracked in `token_activity`;
   surface it prominently) and **flags long-unused credentials** with a
   revoke suggestion.
4. **Expiry reminder 7 days before** expiry (in-app; email if the service
   already sends mail) with **one-click renewal** (issue a replacement with
   the same name/scopes/lifetime, show the new secret once).
5. **Root fix: device grant auto-refresh with Linux storage.** The CLI device
   grant should renew itself before expiry and store its credential on Linux
   (XDG config file, mode 0600; Secret Service if available), not only in
   macOS Keychain.

## Options considered

| Option | Verdict |
| --- | --- |
| Keep 90-day cap | Rejected: recurring agent outages, owner explicitly asked for the option. |
| Permanent by default | Rejected: a leaked static token stays useful until noticed. Default stays short. |
| 365 + never as opt-in, default 90, ack required | **Chosen.** Informed choice; product owns the warning and revocation, user owns the tradeoff. |
| Only auto-refresh device grants, no permanent tokens | Necessary but not sufficient: MCP hosts and scripts still need static tokens. Do both; device grant is the root fix, permanent opt-in covers static hosts. |

Scope boundary: never-expire is offered for the **read-only knowledge**
credential. The connector (assistant) credential keeps its 30-day cap — it
carries broader scopes (`agent:run` etc.), so its blast radius does not
justify a permanent option. CLI device grants (read or read+write) do not
get a permanent option either; they get auto-refresh instead, which is the
safer mechanism for a credential a program holds.

## Threat model

- **Leaked permanent read token**: attacker can read notes/transcripts until
  the owner revokes. No writes, no account control. Mitigations: scoped
  read-only, one credential per host, last-used visibility, long-unused
  flagging, one-click revoke (existing), ack prompt at creation so the
  choice is deliberate.
- **Ack bypass**: a client that skips the UI must not be able to mint a
  permanent token silently. Server requires `never_expires: true` **and**
  `acknowledge_never_expires: true`; either alone is a 400.
- **Token logging**: secrets are shown once, stored only as SHA-256 hashes
  (existing). New code must not log token values, and error messages must
  not echo them.
- **Renewal abuse**: renewal requires an authenticated session (same as
  creation), never the expiring token itself.
- **Backward compatibility**: existing 7/30/90-day credentials (including
  one issued 2026-12-28, expiring 2027-03-28) keep working unchanged.
  `expires_at` becoming nullable must not break authentication, listing,
  revocation history, or old clients that expect a timestamp — API returns
  `expires_at: null` plus `never_expires: true` so old clients can detect
  it; Web UI renders "Never expires".

## Data model

- `sessions.expires_at`: `TEXT NOT NULL` → nullable. SQLite table rebuild
  migration in `Store` constructor, guarded so it runs once and preserves
  all rows. `NULL` means never expires. Authentication predicate becomes
  `(expires_at IS NULL OR expires_at > now)`.
- `token_activity.expires_at` likewise nullable (revocation history).
- `issueSession` accepts `days: null` for never-expire (API kind only;
  session kind always finite).
- `POST /tokens` accepts `expires_in_days` ∈ {1..365} or
  `never_expires: true` + `acknowledge_never_expires: true`. Default when
  neither is given: 90 days for knowledge scope (was 30). Connector/agentroom
  purposes keep their existing caps.
- Last used: already recorded (throttled to 1 write/minute/grant). List API
  already returns `last_used_at`; Web UI shows it in the row summary and
  flags active credentials unused for ≥ 90 days (or never used and older
  than 90 days) with "Unused for a long time — consider revoking".
- Expiry reminder: in-app banner in Developer access when any active
  credential expires within 7 days, with a **Renew** button per credential.
  Renewal endpoint `POST /tokens/:id/renew` (session-authenticated) issues a
  replacement with same name/scopes and the same lifetime class, returns the
  new secret once; the old credential stays valid until it expires or is
  revoked, so hosts can be updated without downtime. Email reminder is
  deferred (see below) — in-app first, since the service's mail path is for
  sign-in codes, not product notifications.

## Device grant auto-refresh + Linux storage

- CLI (`packages/cli-rs`): implement a file vault for non-macOS:
  `$XDG_CONFIG_HOME/tormie/credentials.json` (fallback `~/.config/tormie/`),
  directory 0700, file 0600, atomic write via temp file + rename. macOS
  keeps Keychain. `auth login/status/logout` work on Linux through the file
  vault.
- Server: device grants get a refresh path — when a CLI presents its grant
  and expiry is within 7 days, `POST /auth/cli/device/refresh` (authenticated
  by the grant token itself, scope-checked to device-grant credentials)
  extends `expires_at` by 30 days from now. The CLI calls it opportunistically
  on authenticated commands when expiry is near, so an actively used grant
  never lapses; an unused grant still expires. Refresh must not apply to
  manually created tokens (only grants issued via device login, marked by
  name/kind metadata) and must never resurrect an expired or revoked grant.

## UI copy (permanent warning)

> **This token will never expire.** It stays valid until you revoke it. If it
> leaks, anyone holding it can read your notes. Only use it on a device or
> agent you trust.
>
> ☐ I understand the risk

List badge: `Never expires`. Renewal banner: "Expires in N days — renew to
get a replacement token; the current one keeps working until it expires."

## Rubric (design self-score, before implementation)

| Criterion | Weight | Score | Basis |
| --- | --- | --- | --- |
| Security | 30% | 8/10 | Ack enforced server-side, read-only scope only, revocation/last-used unchanged; permanent option inherently raises leak window — that is the accepted tradeoff. |
| UX friction | 25% | 9/10 | Default 90, one extra checkbox only for permanent, renewal without downtime, Linux login unblocked. |
| Backward compat | 20% | 8/10 | Nullable column + additive API fields; old clients see `expires_at: null` — must be handled in Web/CLI parsers, tested. |
| Testability | 15% | 9/10 | Pure server validation, migration test on a populated DB, UI state tests exist for the dialog. |
| Scope discipline | 10% | 8/10 | Connector cap kept, email deferred explicitly; device refresh is the largest piece and is separable. |

Weighted: **8.4/10**. Pass bar for the implementation review: ≥ 8.0 with no
criterion below 7, all relevant tests green.

## Deferred (explicit)

- Email expiry reminders (in-app banner + renewal ships first).
- Permanent option for connector/write credentials (intentionally not
  offered; revisit only with a narrower scope).
- Secret Service (libsecret) storage on Linux (0600 XDG file first).
