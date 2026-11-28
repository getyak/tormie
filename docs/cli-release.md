# CLI Beta releases

`packages/public-cli/package.json` sets the npm version. With `GETYAK_LINUX_CI_MAIN=enabled`, **Check service and Web** on `main` uses the self-hosted Linux runner to build and clean-install the CLI tarball and verify scoped authorization, exact reads and revocation. That host-specific tarball is for smoke testing. Use the aggregate `tormie-cli-candidate` from the hosted CLI candidate workflow for releases. Run `shasum -a 256 -c SHA256SUMS` in the artifact directory before staging the release tarball.

To smoke test the current platform, run `bash scripts/verify-public-cli-candidate.sh OUTPUT_DIRECTORY` from the repository with Cargo and Node dependencies installed. With Node.js 22.14 or later and npm 11.15 or later, use the verified aggregate tarball with `npm stage publish <tarball> --access public --tag beta`. Confirm the staged version and tag, then approve it with npm 2FA before installing `@getyak/tormie@beta` from the registry for production acceptance.

## Enable trusted publishing

1. Bootstrap the first version with an npm maintainer's 2FA approval.
2. Create the repository environment `npm-cli-beta`. Set its deployment branch policy to **Selected branches and tags**, with only the branch `main` selected. This requires GitHub environment protection support for the private repository.
3. When a new beta is ready to publish, add GitHub Actions in the npm package's trusted publishing settings. Use owner `getyak`, repository `tormie`, workflow `cli-release.yml`, environment `npm-cli-beta`, and direct `npm publish` permission. The first OIDC publication must succeed within two days of creating the trusted publisher.
4. Set the repository variable `NPM_CLI_BETA_AUTOMATION` to `enabled` once the environment and trusted publisher are ready for a new Beta.

With trusted publishing enabled, the **Release CLI beta** workflow verifies the package's declared platforms on GitHub-hosted runners, publishes the aggregate tarball, and installs it from the public registry in a separate job. The 0.3 beta declares x64 and ARM64 on Linux and macOS. Use **Release CLI beta → Run workflow → main** to retry. The **CLI candidate** workflow can also collect artifacts on demand or from `cli-v*` tags.

Trusted publishing requires GitHub-hosted runners and a production API that reports CLI read support. Deploy a compatible backend before releasing a version that changes the CLI API contract. Production-account verification uses an isolated synthetic test account.

## Publish an existing verified candidate

When self-hosted builders have verified the four-platform aggregate, send that tarball directly to the existing trusted publisher. This path needs one GitHub-hosted job for publication and registry verification. The standard push path still runs the hosted build matrix. Hosted Actions capacity is required for either path to publish through GitHub OIDC.

1. Resolve the exact `main` commit. Confirm the candidate was built from that commit or from an identical set of CLI release inputs. Confirm the archive checksum against the verification receipt.
2. In the private repository, create a published GitHub **prerelease** on `cli-candidate-v<VERSION>-<FULL_MAIN_SHA>` using a lightweight tag at that exact commit. Upload only the verified `getyak-tormie-<VERSION>.tgz` and `pack.json` from the aggregate. A read-only runner token needs a published release to retrieve the assets.
3. Dispatch **Release CLI beta** on `main` with `candidate_sha256` set to the tarball SHA-256. The job checks the tag commit, package manifest, platform file list, SHA-256 and npm integrity before publishing. It checks production API support and confirms the published integrity afterwards. Clean-install the beta and run production CLI acceptance separately from the credentialed publish job.

If hosted runners are unavailable, an npm stage-only token can automate upload with no publishing permission. A maintainer still approves the staged beta with npm 2FA. Keep the token in the release host's credential store. [npm stage-only tokens](https://github.blog/changelog/2026-09-18-stage-only-npm-tokens-for-safer-automation/)
