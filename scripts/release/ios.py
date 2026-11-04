#!/usr/bin/env python3
"""Archive, sign and upload the live iPhone app; never packages prototype fixtures."""
import base64
import hashlib
import json
import os
import pathlib
import plistlib
import re
import secrets
import shutil
import subprocess
import sys
import tempfile
from ios_signing import validate_profile, profile_settings

ROOT = pathlib.Path(__file__).resolve().parents[2]
env = os.environ.copy()
version = env.get('RELEASE_VERSION', '')
number = env.get('RELEASE_BUILD', '')
if not re.fullmatch(r'\d+\.\d+\.\d+', version) or not re.fullmatch(r'\d+', number):
    raise SystemExit('RELEASE_VERSION must be x.y.z; RELEASE_BUILD must be numeric.')

def run(args, **kwargs):
    return subprocess.run(args, check=True, **kwargs)

def capture(args):
    return subprocess.check_output(args)

def signing_profile(path, bundle_id='com.tormie.app'):
    profile = plistlib.loads(capture(['security', 'cms', '-D', '-i', str(path)]))
    return validate_profile(profile, bundle_id)

with tempfile.TemporaryDirectory(prefix='tormie-signing-', dir=env.get('RUNNER_TEMP')) as tmp:
    temp = pathlib.Path(tmp)
    keychain = temp / 'release.keychain-db'
    profile_path = None
    previous = None
    installed_profiles = []
    try:
        if env.get('TORMIE_DIST_CERT_BASE64'):
            for key in ['TORMIE_CERT_PASSWORD', 'TORMIE_PROFILE_BASE64', 'ASC_KEY_BASE64', 'ASC_KEY_ID', 'ASC_ISSUER_ID']:
                if not env.get(key): raise RuntimeError(f'Missing release secret: {key}')
            for name, value in [('identity.p12', env['TORMIE_DIST_CERT_BASE64']), ('profile.mobileprovision', env['TORMIE_PROFILE_BASE64'])]:
                path = temp / name; path.write_bytes(base64.b64decode(value, validate=True)); path.chmod(0o600)
            profile = signing_profile(temp / 'profile.mobileprovision')
            key_password = secrets.token_urlsafe(32)
            previous = capture(['security', 'list-keychains', '-d', 'user']).decode()
            run(['security', 'create-keychain', '-p', key_password, str(keychain)], stdout=subprocess.DEVNULL)
            run(['security', 'set-keychain-settings', '-lut', '21600', str(keychain)])
            run(['security', 'unlock-keychain', '-p', key_password, str(keychain)])
            run(['security', 'import', str(temp / 'identity.p12'), '-k', str(keychain), '-P', env['TORMIE_CERT_PASSWORD'], '-T', '/usr/bin/codesign', '-T', '/usr/bin/security'], stdout=subprocess.DEVNULL)
            run(['security', 'set-key-partition-list', '-S', 'apple-tool:,apple:,codesign:', '-s', '-k', key_password, str(keychain)], stdout=subprocess.DEVNULL)
            import shlex
            run(['security', 'list-keychains', '-d', 'user', '-s', str(keychain), *shlex.split(previous)])
            profile_path = pathlib.Path.home() / 'Library/Developer/Xcode/UserData/Provisioning Profiles' / (profile['UUID'] + '.mobileprovision')
            profile_path.parent.mkdir(parents=True, exist_ok=True)
            if not profile_path.exists():
                shutil.copyfile(temp / 'profile.mobileprovision', profile_path); profile_path.chmod(0o600)
                installed_profiles.append(profile_path)
            key_file = temp / f"AuthKey_{env['ASC_KEY_ID']}.p8"
            key_file.write_bytes(base64.b64decode(env['ASC_KEY_BASE64'], validate=True)); key_file.chmod(0o600)
            env['ASC_KEY_FILE'] = str(key_file)
        else:
            profile = signing_profile(pathlib.Path(env['TORMIE_PROFILE_PATH']))
        profiles = {'com.tormie.app': profile}
        build_profiles = ['TORMIE_APP_PROFILE=' + profile['Name']]
        for bundle_id, prefix, setting in [('com.tormie.app.widgets', 'TORMIE_WIDGET', 'TORMIE_WIDGET_PROFILE'),
                                      ('com.tormie.app.share', 'TORMIE_SHARE', 'TORMIE_SHARE_PROFILE'),
                                      ('com.tormie.app.watchkitapp', 'TORMIE_WATCH', 'TORMIE_WATCH_PROFILE')]:
            encoded, supplied_path = env.get(prefix + '_PROFILE_BASE64'), env.get(prefix + '_PROFILE_PATH')
            if encoded:
                source = temp / (prefix + '.mobileprovision')
                source.write_bytes(base64.b64decode(encoded, validate=True)); source.chmod(0o600)
            elif supplied_path:
                source = pathlib.Path(supplied_path)
            else:
                raise RuntimeError('Missing extension profile: set ' + prefix + '_PROFILE_BASE64 or ' + prefix + '_PROFILE_PATH')
            extra = signing_profile(source, bundle_id)
            if profile['DeveloperCertificates'][0] not in extra['DeveloperCertificates']:
                raise RuntimeError('Extension profile must use the app distribution certificate: ' + bundle_id)
            destination = pathlib.Path.home() / 'Library/Developer/Xcode/UserData/Provisioning Profiles' / (extra['UUID'] + '.mobileprovision')
            destination.parent.mkdir(parents=True, exist_ok=True)
            if not destination.exists():
                shutil.copyfile(source, destination); destination.chmod(0o600); installed_profiles.append(destination)
            profiles[bundle_id] = extra
            build_profiles.append(setting + '=' + extra['Name'])
        if env.get('TORMIE_UPLOAD') == '1':
            uploaded = subprocess.run(['node', 'scripts/release/testflight.mjs', '--uploaded'], cwd=ROOT, env=env)
            if uploaded.returncode == 0:
                run(['node', 'scripts/release/testflight.mjs'], cwd=ROOT, env=env)
                sys.exit(0)
            if uploaded.returncode != 3: raise RuntimeError('Could not check the existing TestFlight build.')
        certificate = hashlib.sha1(profile['DeveloperCertificates'][0]).hexdigest().upper()
        output = ROOT / 'apps/ios/build/release' / f'{version}-{number}'
        output.mkdir(parents=True, exist_ok=True)
        archive = output / 'Tormie.xcarchive'
        run(['python3', 'apps/ios/prepare-release.py'], cwd=ROOT)
        run(['xcodegen', 'generate', '--spec', 'apps/ios/project.yml'], cwd=ROOT)
        run(['xcodebuild', '-project', 'apps/ios/Tormie.xcodeproj', '-scheme', 'Tormie', '-configuration', 'Release', '-destination', 'generic/platform=iOS', '-archivePath', str(archive), f'MARKETING_VERSION={version}', f'CURRENT_PROJECT_VERSION={number}', 'CODE_SIGN_STYLE=Manual', f'CODE_SIGN_IDENTITY={certificate}', *build_profiles, 'archive'], cwd=ROOT)
        app = archive / 'Products/Applications/Tormie.app'
        info = plistlib.loads((app / 'Info.plist').read_bytes())
        if info['CFBundleIdentifier'] != 'com.tormie.app' or info['CFBundleShortVersionString'] != version or info['CFBundleVersion'] != number:
            raise RuntimeError('The archived app identity/version is incorrect.')
        forbidden = {'bookshop.png', 'window.mp4', 'photobook-notes.txt'}
        if any(p.name in forbidden for p in app.rglob('*')): raise RuntimeError('A synthetic prototype fixture entered the archive.')
        embedded = {plistlib.loads((item / 'Info.plist').read_bytes())['CFBundleIdentifier'] for item in (app / 'PlugIns').glob('*.appex')}
        if embedded != {'com.tormie.app.widgets', 'com.tormie.app.share'}:
            raise RuntimeError('The archive does not contain the expected capture extensions.')
        watch = app / 'PlugIns/TormieWatch.app'
        watch_info = plistlib.loads((watch / 'Info.plist').read_bytes())
        if (watch_info.get('CFBundleIdentifier') != 'com.tormie.app.watchkitapp'
                or watch_info.get('WKCompanionAppBundleIdentifier') != 'com.tormie.app'
                or watch_info.get('WKApplication') is not True
                or watch_info.get('CFBundleShortVersionString') != version
                or watch_info.get('CFBundleVersion') != number):
            raise RuntimeError('The embedded Watch app identity/version is incorrect.')
        run(['codesign', '--verify', '--deep', '--strict', str(app)])
        options = {'method': 'app-store-connect', 'destination': 'export', 'teamID': '6RG2F8YY59', 'signingStyle': 'manual', 'signingCertificate': certificate, 'provisioningProfiles': profile_settings(profiles), 'uploadSymbols': True, 'manageAppVersionAndBuildNumber': False, 'testFlightInternalTestingOnly': True}
        options_file = temp / 'ExportOptions.plist'; options_file.write_bytes(plistlib.dumps(options))
        run(['xcodebuild', '-exportArchive', '-archivePath', str(archive), '-exportPath', str(output / 'export'), '-exportOptionsPlist', str(options_file)], cwd=ROOT)
        ipa = output / 'export/Tormie.ipa'
        if not ipa.is_file(): raise RuntimeError('Export did not produce Tormie.ipa.')
        if env.get('TORMIE_UPLOAD') == '1':
            env['API_PRIVATE_KEYS_DIR'] = str(pathlib.Path(env['ASC_KEY_FILE']).parent)
            run(['xcrun', 'altool', '--upload-app', '--type', 'ios', '-f', str(ipa), '--apiKey', env['ASC_KEY_ID'], '--apiIssuer', env['ASC_ISSUER_ID']], env=env)
            run(['node', 'scripts/release/testflight.mjs'], cwd=ROOT, env=env)
        else: print('Signed archive and IPA verified. Upload was not requested.')
    finally:
        if previous is not None:
            import shlex
            try:
                run(['security', 'list-keychains', '-d', 'user', '-s', *shlex.split(previous)])
            finally:
                subprocess.run(['security', 'delete-keychain', str(keychain)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        for installed in installed_profiles:
            installed.unlink(missing_ok=True)
