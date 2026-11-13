"""Synthetic host checks: no runner registration, network, Xcode or secrets."""
import importlib.util
import json
import os
from pathlib import Path
import tempfile
import unittest


class GuardTests(unittest.TestCase):
    def module(self):
        spec = importlib.util.spec_from_file_location('runner_guard', Path(__file__).with_name('runner_guard.py'))
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        return module

    def guard(self):
        return self.module().validate

    def sample(self):
        head, base = 'a' * 40, 'b' * 40
        policy = {'repository': 'getyak/tormie', 'pr': 31, 'head': head, 'base': base,
                  'runs': {'123': {'attempt': '2', 'workflow': '.github/workflows/check.yml'}},
                  'workflowShas': [head, 'c' * 40]}
        env = {'GITHUB_REPOSITORY': 'getyak/tormie', 'GITHUB_EVENT_NAME': 'pull_request',
               'GITHUB_RUN_ID': '123', 'GITHUB_RUN_ATTEMPT': '2', 'GITHUB_REF': 'refs/pull/31/merge',
               'GITHUB_WORKFLOW_REF': 'getyak/tormie/.github/workflows/check.yml@refs/pull/31/merge',
               'GITHUB_WORKFLOW_SHA': 'c' * 40}
        event = {'number': 31, 'repository': {'full_name': 'getyak/tormie', 'private': True, 'fork': False},
                 'pull_request': {'head': {'sha': head, 'repo': {'full_name': 'getyak/tormie'}},
                                  'base': {'sha': base, 'ref': 'main', 'repo': {'full_name': 'getyak/tormie'}}}}
        return policy, env, event

    def test_exact_reviewed_run_is_accepted(self):
        policy, env, event = self.sample()
        self.assertEqual(self.guard()(policy, env, event)['head'], policy['head'])

    def test_another_explicitly_reviewed_pr_uses_its_own_exact_ref(self):
        policy, env, event = self.sample()
        policy['pr'] = event['number'] = 38
        env['GITHUB_REF'] = 'refs/pull/38/merge'
        env['GITHUB_WORKFLOW_REF'] = 'getyak/tormie/.github/workflows/check.yml@refs/pull/38/merge'
        self.assertEqual(self.guard()(policy, env, event)['head'], policy['head'])
        for invalid in [None, True, 0, -1, '38']:
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                self.guard()({**policy, 'pr': invalid}, env, event)

    def test_foreign_run_attempt_event_ref_or_workflow_is_rejected(self):
        for name, value in [('GITHUB_REPOSITORY', 'foreign/repo'), ('GITHUB_EVENT_NAME', 'workflow_dispatch'),
                            ('GITHUB_RUN_ID', '124'), ('GITHUB_RUN_ATTEMPT', '1'),
                            ('GITHUB_REF', 'refs/pull/32/merge'), ('GITHUB_WORKFLOW_SHA', 'd' * 40),
                            ('GITHUB_WORKFLOW_REF', 'getyak/tormie/.github/workflows/testflight.yml@refs/pull/31/merge')]:
            policy, env, event = self.sample()
            with self.subTest(name=name), self.assertRaises(ValueError):
                self.guard()(policy, {**env, name: value}, event)

    def test_public_fork_foreign_owner_head_base_or_pr_is_rejected(self):
        for field, value in [('repository.private', False), ('repository.fork', True),
                             ('repository.full_name', 'foreign/repo'), ('number', 32),
                             ('pull_request.head.sha', 'd' * 40), ('pull_request.base.sha', 'd' * 40),
                             ('pull_request.head.repo.full_name', 'foreign/repo'),
                             ('pull_request.base.repo.full_name', 'foreign/repo'), ('pull_request.base.ref', 'other')]:
            policy, env, event = self.sample()
            target = event
            *parents, key = field.split('.')
            for parent in parents: target = target[parent]
            target[key] = value
            with self.subTest(field=field), self.assertRaises(ValueError):
                self.guard()(policy, env, event)

    def test_missing_metadata_fails_closed(self):
        policy, env, event = self.sample()
        for name in env:
            with self.subTest(name=name), self.assertRaises(ValueError):
                self.guard()(policy, {k: v for k, v in env.items() if k != name}, event)
        with self.assertRaises(ValueError): self.guard()(policy, env, {})

    def test_policy_rejects_symlink_public_permissions_and_non_regular_files(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            policy = root / 'policy.json'
            policy.write_text(json.dumps(self.sample()[0])); policy.chmod(0o600)
            self.assertEqual(self.module().load_policy(policy)['pr'], 31)
            link = root / 'link.json'; link.symlink_to(policy)
            with self.assertRaises(ValueError): self.module().load_policy(link)
            policy.chmod(0o644)
            with self.assertRaises(ValueError): self.module().load_policy(policy)
            fifo = root / 'fifo'; os.mkfifo(fifo, 0o600)
            with self.assertRaises(ValueError): self.module().load_policy(fifo)


if __name__ == '__main__':
    unittest.main()
