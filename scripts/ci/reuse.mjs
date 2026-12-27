// A squash creates a new commit. Only reuse a passing run for the same base
// and actual tested merge tree. No PR artifacts, branch labels or caches are executed.
export const proof = (base, tree) => 'Verified ' + base + ' / ' + tree;

export async function verifiedRun({ repository, before, sha, tree, get }) {
  const prs = await get('/commits/' + sha + '/pulls');
  const pr = prs.find(p => p.merged_at && p.merge_commit_sha === sha
    && p.base?.ref === 'main' && p.base.sha === before
    && p.head?.repo?.full_name === repository && /^[0-9a-f]{40}$/.test(p.head.sha));
  if (!pr) return;
  const { workflow_runs: runs } = await get('/actions/workflows/check.yml/runs?event=pull_request&head_sha=' + pr.head.sha);
  const run = runs.find(r => r.path === '.github/workflows/check.yml' && r.event === 'pull_request'
    && r.head_repository?.full_name === repository && r.head_sha === pr.head.sha);
  if (run?.status !== 'completed' || run.conclusion !== 'success') return;
  const { jobs } = await get('/actions/runs/' + run.id + '/jobs');
  const gate = jobs.find(j => j.name === 'check' && j.conclusion === 'success');
  if (gate?.steps?.some(step => step.name === proof(before, tree) && step.conclusion === 'success')) return run.id;
}

export async function lookupPush({ before, sha, tree }, env) {
  const repository = env.GITHUB_REPOSITORY;
  if (env.GITHUB_REF !== 'refs/heads/main' || !env.GH_TOKEN) return;
  async function get(path) {
    const response = await fetch('https://api.github.com/repos/' + repository + path, {
      headers: { Authorization: 'Bearer ' + env.GH_TOKEN, Accept: 'application/vnd.github+json' },
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw new Error('GitHub returned ' + response.status);
    return response.json();
  }
  try {
    return await verifiedRun({ repository, before, sha, tree, get });
  } catch (error) {
    console.warn('No verified PR result. Running checks locally on this runner.', error.message);
  }
}
