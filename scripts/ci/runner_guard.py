"""Fail closed before a temporary runner executes a reviewed job.

Copy this file and a private run policy OUTSIDE the checkout before registration.
This binds an ephemeral runner to actual GitHub run IDs; it is not a host sandbox.
Source: https://github.com/actions/runner/blob/v2.338.2/docs/adrs/1751-runner-job-hooks.md
"""
import argparse
import json
import os
from pathlib import Path
import re
import stat


def validate(policy, env, event):
    def require(condition):
        if not condition: raise ValueError('This job is outside the reviewed temporary-runner policy.')
    repo = policy.get('repository')
    require(all(isinstance(policy.get(key), str) and re.fullmatch(r'[0-9a-f]{40}', policy[key]) for key in ['head', 'base']))
    require(repo == 'getyak/tormie' and env.get('GITHUB_REPOSITORY') == repo)
    require(env.get('GITHUB_EVENT_NAME') == 'pull_request')
    require(event.get('repository', {}).get('full_name') == repo)
    require(event.get('repository', {}).get('private') is True and event.get('repository', {}).get('fork') is False)
    pr = event.get('pull_request', {})
    number = policy.get('pr')
    require(type(number) is int and number > 0)
    require(type(event.get('number')) is int and event['number'] == number)
    ref = f'refs/pull/{number}/merge'
    require(env.get('GITHUB_REF') == ref)
    require(pr.get('head', {}).get('sha') == policy.get('head'))
    require(pr.get('base', {}).get('sha') == policy.get('base'))
    require(pr.get('base', {}).get('ref') == 'main')
    require(all(pr.get(part, {}).get('repo', {}).get('full_name') == repo for part in ['head', 'base']))
    run = policy.get('runs', {}).get(env.get('GITHUB_RUN_ID'))
    require(isinstance(run, dict) and run.get('attempt') == env.get('GITHUB_RUN_ATTEMPT'))
    workflow = run.get('workflow')
    require(workflow in ['.github/workflows/check.yml', '.github/workflows/native-interaction.yml'])
    require(env.get('GITHUB_WORKFLOW_REF') == repo + '/' + workflow + '@' + ref)
    require(env.get('GITHUB_WORKFLOW_SHA') in policy.get('workflowShas', []))
    return {'repository': repo, 'head': policy['head'], 'base': policy['base'],
            'run': env['GITHUB_RUN_ID'], 'attempt': run['attempt'], 'workflow': workflow}


def load_policy(path):
    policy_path = Path(path).absolute()
    metadata = policy_path.lstat()
    if (not stat.S_ISREG(metadata.st_mode) or metadata.st_uid != os.getuid()
            or metadata.st_mode & 0o077):
        raise ValueError('Use an owner-private regular run policy file, without a symlink.')
    return json.loads(policy_path.read_text())


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--policy', required=True)
    args = parser.parse_args()
    policy = load_policy(args.policy)
    event = json.loads(Path(os.environ['GITHUB_EVENT_PATH']).read_text())
    print(json.dumps({'reviewedRunnerJob': validate(policy, os.environ, event)}))
