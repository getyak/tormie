import importlib.util
from pathlib import Path
import unittest
import plistlib
import tempfile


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

    def test_watch_has_its_own_profile_without_iphone_app_group(self):
        bundle = 'com.tormie.app.watchkitapp'
        profile = self.profile(bundle)
        del profile['Entitlements']['com.apple.security.application-groups']
        self.assertEqual(self.module().profile_settings({bundle: profile}), {bundle: 'Synthetic'})
        with self.assertRaises(RuntimeError):
            self.module().validate_profile(profile, 'com.tormie.app.widgets')

    def watch_info(self):
        return {'CFBundleIdentifier': 'com.tormie.app.watchkitapp', 'CFBundleShortVersionString': '0.1.16',
                'CFBundleVersion': '1017', 'WKCompanionAppBundleIdentifier': 'com.tormie.app',
                'WKApplication': True, 'DTPlatformName': 'watchos', 'CFBundleSupportedPlatforms': ['WatchOS']}

    def test_watch_archive_requires_apple_watch_directory(self):
        with tempfile.TemporaryDirectory() as temporary:
            app = Path(temporary) / 'Tormie.app'
            wrong = app / 'PlugIns/TormieWatch.app'
            wrong.mkdir(parents=True)
            (wrong / 'Info.plist').write_bytes(plistlib.dumps(self.watch_info()))
            validate = self.module().validate_watch_app
            with self.assertRaises(RuntimeError):
                validate(app, '0.1.16', '1017')
            correct = app / 'Watch/TormieWatch.app'
            correct.parent.mkdir()
            wrong.rename(correct)
            self.assertEqual(validate(app, '0.1.16', '1017'), correct)
            wrong.mkdir()
            with self.assertRaises(RuntimeError):
                validate(app, '0.1.16', '1017')

    def test_watch_archive_rejects_foreign_companion_version_and_platform(self):
        with tempfile.TemporaryDirectory() as temporary:
            app = Path(temporary) / 'Tormie.app'
            watch = app / 'Watch/TormieWatch.app'
            watch.mkdir(parents=True)
            for key, value in [('WKCompanionAppBundleIdentifier', 'foreign.app'), ('CFBundleVersion', '1016'),
                               ('CFBundleIdentifier', 'foreign.watch'), ('WKApplication', False),
                               ('DTPlatformName', 'iphoneos'), ('CFBundleSupportedPlatforms', ['iPhoneOS'])]:
                (watch / 'Info.plist').write_bytes(plistlib.dumps({**self.watch_info(), key: value}))
                with self.subTest(key=key), self.assertRaises(RuntimeError):
                    self.module().validate_watch_app(app, '0.1.16', '1017')


if __name__ == '__main__':
    unittest.main()
