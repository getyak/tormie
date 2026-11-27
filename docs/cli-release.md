# CLI Beta releases

`packages/public-cli/package.json` sets the npm version. Merge a new `X.Y.Z-beta.N` version into `main` to build and test the package on hosted Linux and macOS. With trusted publishing enabled, the workflow publishes the verified Linux tarball to `@getyak/tormie@beta` and installs the result from the public registry in a separate job. Use **Release CLI beta → Run workflow → main** to retry.

## Enable trusted publishing

1. Bootstrap the first version with an npm maintainer's 2FA approval.
2. Create the repository environment `npm-cli-beta`. Set its deployment branch policy to **Selected branches and tags**, with only the branch `main` selected. This requires GitHub environment protection support for the private repository.
3. When a new beta is ready to publish, add GitHub Actions in the npm package's trusted publishing settings. Use owner `getyak`, repository `tormie`, workflow `cli-release.yml`, environment `npm-cli-beta`, and direct `npm publish` permission. The first OIDC publication must succeed within two days of creating the trusted publisher.
4. Set the repository variable `NPM_CLI_BETA_AUTOMATION` to `enabled` once the environment and trusted publisher are ready for a new Beta.

The **CLI candidate** workflow can build and test an unpublished tarball. It also supports `cli-v*` tags for collecting candidate artifacts. Publish requires available GitHub-hosted runner minutes and a production API that reports CLI read support. Deploy a compatible backend before releasing a version that changes the CLI API contract. The hosted workflow verifies authorization, original reads and revocation with test fixtures. Production-account verification uses the release acceptance procedure and an isolated synthetic test account.
