"""Pure validation shared by archive/export and host regression checks."""
from pathlib import Path
import plistlib

GROUP = 'group.com.tormie.capture'


def validate_profile(profile, bundle_id):
    entitlements = profile.get('Entitlements', {})
    if entitlements.get('application-identifier') != '6RG2F8YY59.' + bundle_id:
        raise RuntimeError('The provisioning profile belongs to a different app or team: ' + bundle_id)
    if entitlements.get('get-task-allow') or 'ProvisionedDevices' in profile or profile.get('ProvisionsAllDevices'):
        raise RuntimeError('An App Store distribution profile is required: ' + bundle_id)
    if bundle_id != 'com.tormie.app.watchkitapp' and GROUP not in entitlements.get('com.apple.security.application-groups', []):
        raise RuntimeError('The profile must enable the Tormie capture App Group: ' + bundle_id)
    if not profile.get('Name') or not profile.get('UUID') or not profile.get('DeveloperCertificates'):
        raise RuntimeError('The provisioning profile is incomplete: ' + bundle_id)
    return profile


def profile_settings(profiles):
    for bundle_id, profile in profiles.items():
        validate_profile(profile, bundle_id)
    return {bundle_id: profile['Name'] for bundle_id, profile in profiles.items()}


def validate_watch_app(app, version, number):
    app = Path(app)
    watch = app / 'Watch/TormieWatch.app'
    if (not (watch / 'Info.plist').is_file()
            or set((app / 'Watch').glob('*.app')) != {watch}
            or any((app / 'PlugIns').glob('*.app'))):
        raise RuntimeError('The Watch app must be embedded in Watch/TormieWatch.app, outside PlugIns.')
    info = plistlib.loads((watch / 'Info.plist').read_bytes())
    if (info.get('CFBundleIdentifier') != 'com.tormie.app.watchkitapp'
            or info.get('WKCompanionAppBundleIdentifier') != 'com.tormie.app'
            or info.get('WKApplication') is not True
            or info.get('CFBundleShortVersionString') != version
            or info.get('CFBundleVersion') != number
            or info.get('DTPlatformName') != 'watchos'
            or info.get('CFBundleSupportedPlatforms') != ['WatchOS']):
        raise RuntimeError('The embedded Watch app identity/version/platform is incorrect.')
    return watch
