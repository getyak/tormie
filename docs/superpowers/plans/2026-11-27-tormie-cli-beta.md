# Tormie CLI Beta Implementation Plan

> Use independent implementation and review for the service and Web surfaces.

**Goal** — Produce an installable CLI/MCP release candidate and Web controls for issuing and revoking its read-only grants.

**Architecture** — A dedicated server grant restricts existing exact-source retrieval to two actions. A staged npm package contains thin Node clients and shared wire contracts. The signed-in Web app issues credentials and the marketing site explains setup.

**Tech stack** — Node.js 22+, existing SQLite token store, MCP SDK, existing Web and public site.

**Spec** — [Public delivery design](../specs/2026-11-27-tormie-cli-public-delivery-design.md).

## Global constraints

- Public credentials have exactly the `knowledge:read` scope and the proposed 30-day expiry. Existing CLI, Mac and MCP authorization remains compatible.
- Production package targets `https://api.tormie.com` and verifies the expected UUID before source access. Local integration uses test-only dependency injection.
- Pack only approved client files and public dependencies. The first channel uses an exact prerelease version.
- Exercise release artifacts with synthetic data. Public publication follows production and publisher verification.

## Work

- [x] Service authority. Update the HTTP authorization boundary and existing card routes to admit only GET `/auth/session`, GET `/config` and direct search/exact-text-read calls for knowledge tokens. Expose `cli_knowledge_read` in config and reuse `/tokens` ownership, expiry and revocation. Exercise direct API denial on all other routes, exclusion, identity and live revoke.
- [x] Web controls and guide. Add Developer access with per-client labels, exact scope, expiry, one-time token display, unknown-issuance reconciliation and revocation. Publish-ready guide copy describes candidate state accurately, and covers the shell and local MCP setup. Verify first-run and revoked state disclosure, rendering, and both site paths.
- [x] Package. Implement the two entry points under `packages/public-cli`, reuse card wire schemas and the existing API client, add a scoped npm manifest and build a package from an explicit reviewed file list. Verify offline help and doctor, strict arguments, credential-host binding, missing capability, machine output, source-preserving search/read and real stdio against an isolated service.
- [x] Release candidate. Build a repeatable tarball, test its clean installation, and run an independent review. The `CLI candidate` workflow builds and validates the same contract on GitHub-hosted macOS and Linux.
- [ ] Public rollout. Verify publisher namespace and distribution terms, deploy and accept the API, approve the package and update the guide against the live registry. Browser device authorization is the stable release milestone.
