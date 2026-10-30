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

def signing_profile(path):
    profile = plistlib.loads(capture(['security', 'cms', '-D', '-i', str(path)]))
    if profile['Entitlements']['application-identifier'] != '6RG2F8YY59.com.tormie.app':
        raise RuntimeError('The profile does not belong to Tormie.')
    if profile['Entitlements'].get('get-task-allow') or 'ProvisionedDevices' in profile:
        raise RuntimeError('An App Store distribution profile is required.')
    return profile

with tempfile.TemporaryDirectory(prefix='tormie-signing-', dir=env.get('RUNNER_TEMP')) as tmp:
    temp = pathlib.Path(tmp)
    keychain = temp / 'release.keychain-db'
    profile_path = None
    previous = None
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
            shutil.copyfile(temp / 'profile.mobileprovision', profile_path); profile_path.chmod(0o600)
            key_file = temp / f"AuthKey_{env['ASC_KEY_ID']}.p8"
            key_file.write_bytes(base64.b64decode(env['ASC_KEY_BASE64'], validate=True)); key_file.chmod(0o600)
            env['ASC_KEY_FILE'] = str(key_file)
        else:
            profile = signing_profile(pathlib.Path(env['TORMIE_PROFILE_PATH']))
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
        run(['xcodebuild', '-project', 'apps/ios/Tormie.xcodeproj', '-scheme', 'Tormie', '-configuration', 'Release', '-destination', 'generic/platform=iOS', '-archivePath', str(archive), f'MARKETING_VERSION={version}', f'CURRENT_PROJECT_VERSION={number}', 'CODE_SIGN_STYLE=Manual', f'CODE_SIGN_IDENTITY={certificate}', f'PROVISIONING_PROFILE_SPECIFIER={profile["Name"]}', 'archive'], cwd=ROOT)
        app = archive / 'Products/Applications/Tormie.app'
        info = plistlib.loads((app / 'Info.plist').read_bytes())
        if info['CFBundleIdentifier'] != 'com.tormie.app' or info['CFBundleShortVersionString'] != version or info['CFBundleVersion'] != number:
            raise RuntimeError('The archived app identity/version is incorrect.')
        forbidden = {'bookshop.png', 'window.mp4', 'photobook-notes.txt'}
        if any(p.name in forbidden for p in app.rglob('*')): raise RuntimeError('A synthetic prototype fixture entered the archive.')
        run(['codesign', '--verify', '--deep', '--strict', str(app)])
        options = {'method': 'app-store-connect', 'destination': 'export', 'teamID': '6RG2F8YY59', 'signingStyle': 'manual', 'signingCertificate': certificate, 'provisioningProfiles': {'com.tormie.app': profile['Name']}, 'uploadSymbols': True, 'manageAppVersionAndBuildNumber': False, 'testFlightInternalTestingOnly': True}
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
                if profile_path: profile_path.unlink(missing_ok=True)
