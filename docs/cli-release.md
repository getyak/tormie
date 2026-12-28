# CLI Beta releases

`packages/public-cli/package.json` sets the npm version. The **CLI candidate** workflow produces the aggregate `tormie-cli-candidate-release` artifact and clean-installs it to verify scoped authorization, exact reads and revocation. Run `shasum -a 256 -c SHA256SUMS` in the artifact directory before staging the release tarball.

To smoke test the current platform, run `bash scripts/verify-public-cli-candidate.sh OUTPUT_DIRECTORY` from the repository with Cargo and Node dependencies installed. With Node.js 22.14 or later and npm 11.15 or later, use the verified aggregate tarball with `npm stage publish <tarball> --access public --tag beta`. Confirm the staged version and tag, then approve it with npm 2FA before installing `@getyak/tormie@beta` from the registry for production acceptance.

## Acceptance and recovery

The signed Mac app includes the same public MCP entry as npm alongside the native CLI and Agent Skill. The npm bundle contains four Unix executables and one Windows x64 executable. Windows verifies the installed command shim. The aggregate candidate validates file types and CPU headers. Run the [CLI evaluation](cli-evaluation.md) on the actual staged binary.

A trusted publish can succeed before the beta tag becomes visible. The verification job polls public metadata with bounded backoff for up to 18 minutes. An unexpected digest fails immediately. After a delay rerun only the verification job. Do not republish the package to repair a lookup timeout.

## Enable trusted publishing

1. Bootstrap the first version with an npm maintainer's 2FA approval.
2. Create the repository environment `npm-cli-beta`. Set its deployment branch policy to **Selected branches and tags**, with only the branch `main` selected.
3. When a new beta is ready to publish, add GitHub Actions in the npm package's trusted publishing settings. Use owner `getyak`, repository `tormie`, workflow `cli-release.yml`, environment `npm-cli-beta`, and direct `npm publish` permission. The first OIDC publication must succeed within two days of creating the trusted publisher.
4. Set the repository variable `NPM_CLI_BETA_AUTOMATION` to `enabled` once the environment and trusted publisher are ready for a new Beta.

With trusted publishing enabled, the **Release CLI beta** workflow verifies Linux and Windows on hosted runners and both macOS architectures on temporary release Macs, publishes the aggregate tarball, and installs it from the public registry in a separate job. The 0.3 beta declares x64 and ARM64 on Linux and macOS. Use **Release CLI beta → Run workflow → main** to retry. The **CLI candidate** workflow builds and tests every declared package platform on CLI changes, on demand, and on `cli-v*` tags. The Windows x64 job compiles and tests the Rust binary and checks its CLI entry points. The current npm manifest declares the four macOS and Linux binaries. Use **CLI candidate → Run workflow** to verify a package without npm publication.

Trusted publishing requires GitHub-hosted runners and a production API that reports CLI read support. Deploy a compatible backend before releasing a version that changes the CLI API contract. Production-account verification uses an isolated synthetic test account.

## Publish an existing verified candidate

A candidate verified for the exact main revision can be sent to the existing trusted publisher. Both the publisher and its separate registry verification run on GitHub-hosted workers.

To reuse a successful **CLI candidate** workflow dispatched on the current `main`, supply both `candidate_run_id` and the verified tarball's `candidate_sha256` to **Release CLI beta**. The publisher checks the workflow, repository, branch, commit and result before downloading the artifact. A run ID without a digest fails validation.

To use a prerelease instead, leave the run ID blank.

1. Resolve the exact `main` commit. Confirm the candidate was built from that commit or from an identical set of CLI release inputs. Confirm the archive checksum against the verification receipt.
2. In the canonical repository, create a published GitHub **prerelease** on `cli-candidate-v<VERSION>-<FULL_MAIN_SHA>` using a lightweight tag at that exact commit. Upload only the verified `getyak-tormie-<VERSION>.tgz` and `pack.json` from the aggregate. A read-only runner token needs a published release to retrieve the assets.
3. Dispatch **Release CLI beta** on `main` with `candidate_sha256` set to the tarball SHA-256. The job checks the tag commit, package manifest, platform file list, SHA-256 and npm integrity before publishing. It checks production API support and confirms the published integrity afterwards. Clean-install the beta and run production CLI acceptance separately from the credentialed publish job.

If hosted runners are unavailable, an npm stage-only token can automate upload with no publishing permission. A maintainer still approves the staged beta with npm 2FA. Keep the token in the release host's credential store. [npm stage-only tokens](https://github.blog/changelog/2026-09-18-stage-only-npm-tokens-for-safer-automation/)
