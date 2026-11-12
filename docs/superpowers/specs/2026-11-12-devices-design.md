# Devices and sign-in activity

Status: implementation design for the owner's November 12 request. Scope explicitly includes Web, macOS and iOS. Deployment and distribution are separate operations.

Add Devices to existing account settings. Show the current session first, followed by other signed-in sessions, their platform/application, online state, last activity and sign-in time. A separate recent sign-ins section includes ended sessions. A browser/application login is a session; it is not a unique physical-device fingerprint.

Use Notion's [device manager](https://www.notion.com/help/log-in-and-out) as a reference for a readable device list, explicit current-session marker and remote sign-out. Retain Tormie's system typography, quiet sage selection, aligned metadata and white content surface. Desktop uses rows; phone uses stacked metadata and native navigation. No decorative dashboard, fabricated locations or raw IP addresses.

Online means an authenticated request reached the service within two minutes. Older signed-in sessions are Offline; unobserved legacy sessions have unknown activity. Record successful logins, sign-outs and expiry; do not claim failed-login auditing or historical activity that was never recorded. Show the last 30 days, at most 30 recent sign-ins. Keep every still-valid interactive session in the active list. API tokens are excluded.

Single-session and other-session sign-out require a concrete confirmation naming the scope. Keep the current session when signing out other devices; use the existing local sign-out for the current device. Revoke credentials immediately; queued local originals remain in their owner-bound recovery flow.

Persist credential-free session metadata in SQLite. Expose opaque random device IDs, never token hashes. Infer broad platform/browser labels from bounded request metadata; first-party clients provide their surface. Preserve the same device record through credential refresh. Backfill existing sessions with honest unknown metadata, and fill it when they next communicate.

Alternatives: local-only lists cannot show other devices; treating every valid session as online misstates presence. Shared service activity with time-based presence is selected as an implementation choice, within the existing Node/SQLite architecture. No framework, provider or hosting change.

Verify ownership isolation, token denial, remote revocation, refresh continuity, migration/restart, activity thresholds, stale responses after account changes, errors/retries, keyboard confirmation and narrow/enlarged layouts. Use only synthetic accounts and content for screenshots.
