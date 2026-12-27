// Shared by npm test and the GitHub Actions planner. Keep platform-only tests in their native suites.
export const testFiles = [
  'tests/tooling/*.test.mjs',
  'tests/web/*.test.cjs',
  'tests/web/*.test.mjs',
  'tests/server/*.test.mjs',
  'tests/importer.test.mjs',
  'tests/integration/agent*.test.mjs',
  'tests/integration/client-parity.test.mjs',
  'apps/macos-prototype/tests/single-workspace.test.mjs',
  'apps/macos-prototype/tests/transcript-review.test.mjs',
  'tests/integration/conversation-tools.test.mjs',
  'tests/integration/product-eval.test.mjs',
  'tests/integration/public-cli.test.mjs',
];
