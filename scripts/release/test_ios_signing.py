import importlib.util
from pathlib import Path
import unittest


class ExtensionSigningTests(unittest.TestCase):
    def module(self):
        spec = importlib.util.spec_from_file_location('ios_signing', Path(__file__).with_name('ios_signing.py'))
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        return module

    def profile(self, bundle='com.tormie.app.widgets'):
        return {'Name': 'Synthetic', 'UUID': 'synthetic-uuid', 'DeveloperCertificates': [b'synthetic-certificate'],
                'Entitlements': {'application-identifier': '6RG2F8YY59.' + bundle,
                                 'com.apple.security.application-groups': ['group.com.tormie.capture']}}

    def test_rejects_profile_from_another_bundle_or_without_shared_group(self):
        validate = self.module().validate_profile
        validate(self.profile(), 'com.tormie.app.widgets')
        for profile in [self.profile('com.example.unrelated'),
                        {**self.profile(), 'Entitlements': {'application-identifier': '6RG2F8YY59.com.tormie.app.widgets'}},
                        {**self.profile(), 'ProvisionedDevices': ['synthetic-device']}]:
            with self.assertRaises(RuntimeError):
                validate(profile, 'com.tormie.app.widgets')

    def test_export_map_contains_each_embedded_extension(self):
        profiles = {'com.tormie.app': self.profile('com.tormie.app'), 'com.tormie.app.widgets': self.profile()}
        result = self.module().profile_settings(profiles)
        self.assertEqual(result['com.tormie.app.widgets'], 'Synthetic')
        self.assertEqual(result['com.tormie.app'], 'Synthetic')


if __name__ == '__main__':
    unittest.main()
