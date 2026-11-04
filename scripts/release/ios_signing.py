"""Pure validation shared by archive/export and host regression checks."""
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
