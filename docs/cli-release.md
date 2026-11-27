# CLI Beta releases

`packages/public-cli/package.json` sets the npm version. With `GETYAK_LINUX_CI_MAIN=enabled`, **Check service and Web** on `main` uses the self-hosted Linux runner to build and clean-install the CLI tarball and verify scoped authorization, exact reads and revocation. Download `tormie-cli-candidate-self-hosted-linux` from the successful run on the release commit. Run `shasum -a 256 -c SHA256SUMS` in the artifact directory before staging the tarball.

On a self-hosted Mac, run `bash scripts/verify-public-cli-candidate.sh OUTPUT_DIRECTORY` from the repository with dependencies installed and the output directory set to a fresh path. With Node.js 22.14 or later and npm 11.15 or later, use the verified candidate tarball with `npm stage publish <tarball> --access public --tag beta`. Confirm the staged version and tag, then approve it with npm 2FA before installing `@getyak/tormie@beta` from the registry for production acceptance.

## Enable trusted publishing

1. Bootstrap the first version with an npm maintainer's 2FA approval.
2. Create the repository environment `npm-cli-beta`. Set its deployment branch policy to **Selected branches and tags**, with only the branch `main` selected. This requires GitHub environment protection support for the private repository.
3. When a new beta is ready to publish, add GitHub Actions in the npm package's trusted publishing settings. Use owner `getyak`, repository `tormie`, workflow `cli-release.yml`, environment `npm-cli-beta`, and direct `npm publish` permission. The first OIDC publication must succeed within two days of creating the trusted publisher.
4. Set the repository variable `NPM_CLI_BETA_AUTOMATION` to `enabled` once the environment and trusted publisher are ready for a new Beta.

With trusted publishing enabled, the **Release CLI beta** workflow verifies the candidate on GitHub-hosted Linux and macOS, publishes the verified Linux tarball, and installs the result from the public registry in a separate job. Use **Release CLI beta → Run workflow → main** to retry. The **CLI candidate** workflow can also collect artifacts on demand or from `cli-v*` tags.

Trusted publishing requires GitHub-hosted runners and a production API that reports CLI read support. Deploy a compatible backend before releasing a version that changes the CLI API contract. Production-account verification uses an isolated synthetic test account.
