#!/usr/bin/env python3
"""Build signed Mac installers and Sparkle archives with notarization receipts."""
from pathlib import Path
import argparse, base64, binascii, datetime, hashlib, json, os, plistlib, re, subprocess, tempfile, time
from urllib.parse import urlsplit
ROOT=Path(__file__).resolve().parents[2]
TEAM_ID='6RG2F8YY59'
BUNDLE_ID='com.cubxxw.tormie.pi-prototype'
PACKAGE_ID='com.cubxxw.tormie.mac-app'
MACOS_TOOLS=Path(__file__).with_suffix('')
MACHO={b'\xcf\xfa\xed\xfe',b'\xfe\xed\xfa\xcf',b'\xca\xfe\xba\xbe',b'\xbe\xba\xfe\xca'}
def run(args,**kwargs):
    attempts=3 if args and str(args[0])=='codesign' and '--timestamp' in args else 1
    for attempt in range(attempts):
        try:return subprocess.run([str(v) for v in args],check=True,**kwargs)
        except subprocess.CalledProcessError:
            if attempt+1==attempts:raise
def output(args):
    return subprocess.check_output([str(v) for v in args],text=True,stderr=subprocess.PIPE)

def file_sha256(path):
    digest=hashlib.sha256()
    with path.open('rb') as stream:
        for chunk in iter(lambda: stream.read(1024*1024), b''):
            digest.update(chunk)
    return digest.hexdigest()
def update_info(feed, public_key):
    url = urlsplit(feed)
    if (url.scheme != 'https' or not url.hostname or url.username is not None or url.password is not None
            or url.query or url.fragment or not url.path.endswith('/appcast.xml')
            or any(ch.isspace() or ord(ch) < 32 for ch in feed)):
        raise ValueError('Use an HTTPS appcast.xml URL without credentials, queries, or fragments.')
    try:
        key = base64.b64decode(public_key, validate=True)
    except (ValueError, binascii.Error) as error:
        raise ValueError('Use a base64 Ed25519 public key.') from error
    if len(key) != 32 or base64.b64encode(key).decode() != public_key:
        raise ValueError('Use a canonical 32-byte Ed25519 public key.')
    return {
        'SUFeedURL': feed,
        'SUPublicEDKey': public_key,
        'SURequireSignedFeed': True,
        'SUSignedFeedFailureExpirationInterval': 0,
        'SUVerifyUpdateBeforeExtraction': True,
        'SUEnableAutomaticChecks': False,
        'SUAllowsAutomaticUpdates': False,
        'SUSendProfileInfo': False,
    }

def configure_updater(app, feed, public_key):
    plist = app / 'Contents/Info.plist'
    if not (app / 'Contents/Frameworks/Sparkle.framework/Sparkle').is_file():
        raise ValueError('The update framework is missing from the app.')
    info = plistlib.loads(plist.read_bytes())
    info.update(update_info(feed, public_key))
    plist.write_bytes(plistlib.dumps(info))

def validate_terminal_tools(app, *, local_candidate):
    """Inspect an archive statically. Only local builds may run a version probe."""
    contents = app.resolve() / 'Contents'
    resources = contents / 'Resources/cli'
    version_file = resources / 'version'
    if not local_candidate and not version_file.exists() and not version_file.is_symlink():
        # Older signed archives predate the install panel and version resource.
        return
    launcher = contents / 'MacOS/tormie'
    skill = resources / 'skills/tormie-cli/SKILL.md'
    mcp = contents / 'Resources/prototype/cli/mcp.mjs'
    for file in (version_file, launcher, skill, mcp):
        if not file.is_file() or file.resolve() != file:
            raise ValueError(f'Missing or linked Terminal component: {file.name}.')
    if not os.access(launcher, os.X_OK):
        raise ValueError('The bundled Tormie command is not executable.')
    if version_file.stat().st_size > 64:
        raise ValueError('Invalid bundled CLI version.')
    version = version_file.read_text(encoding='utf-8').strip()
    if not re.fullmatch(r'[0-9]+\.[0-9]+\.[0-9]+', version):
        raise ValueError('Invalid bundled CLI version.')
    header = skill.read_text(encoding='utf-8').split('---\n', 2)
    if (len(header) != 3 or header[0] or not header[2].strip()
            or 'name: tormie-cli' not in header[1].splitlines()
            or not re.search(r'^description: .+', header[1], re.MULTILINE)):
        raise ValueError('The bundled Agent Skill is incomplete.')
    if local_candidate:
        probe = run([launcher, '--version'], env={}, stdin=subprocess.DEVNULL,
                    capture_output=True, text=True, timeout=5)
        if probe.stdout.strip() != 'tormie ' + version:
            raise ValueError('The CLI version resource differs from the bundled command.')

def validate_bundle(app):
    if app.name!='Tormie.app':raise ValueError('The release app must be named Tormie.app.')
    info=plistlib.loads((app/'Contents/Info.plist').read_bytes())
    if info.get('CFBundleIdentifier')!='com.cubxxw.tormie.pi-prototype':raise ValueError('Refusing to change the existing app identity.')
    runtime=json.loads((app/'Contents/Resources/runtime.json').read_text())
    if runtime.get('node')!='runtime/node' or any(runtime.get(k) for k in ('data','pi','codex','claude')):raise ValueError('Release contains a build-machine runtime or data path.')
    if (not re.fullmatch(r'[0-9]+',str(info.get('CFBundleVersion','')))
            or not re.fullmatch(r'[0-9]+(?:\.[0-9]+){1,3}',str(info.get('CFBundleShortVersionString','')))):
        raise ValueError('Use a numeric Mac app version and build.')
    sparkle=app/'Contents/Frameworks/Sparkle.framework'
    if sparkle.exists() or any(key in info for key in ('SUFeedURL','SUPublicEDKey')):
        if not (sparkle/'Sparkle').is_file():
            raise ValueError('The release update framework is missing.')
        expected = update_info(info.get('SUFeedURL',''),info.get('SUPublicEDKey',''))
        if any(info.get(key) != value for key,value in expected.items()):
            raise ValueError('The release updater requires signed feeds and manual installation.')
    node=app/'Contents/Resources/runtime/node'
    if not node.is_file() or not os.access(node,os.X_OK):raise ValueError('Bundled Node is missing.')
    version=output([node,'--version']).strip()
    if not re.match(r'^v(?:2[2-9]|[3-9]\d)\.',version):raise ValueError('Node 22+ is required.')
    libraries=output(['otool','-L',node]).splitlines()[1:]
    if any(not line.strip().startswith(('/usr/lib/','/System/Library/')) for line in libraries):raise ValueError('Node has external dynamic-library dependencies.')
    for name in ('TormieSessionVault','TormieUninstall'):
        if not (app/'Contents/Resources'/name).is_file():raise ValueError('A lifecycle helper is missing.')
    validate_terminal_tools(app, local_candidate=True)
    return info
def signing_identity():
    text=output(['security','find-identity','-v','-p','codesigning'])
    match=re.search(r'([A-F0-9]{40}) "Developer ID Application: [^"]* \(' + TEAM_ID + r'\)"',text)
    if not match:raise RuntimeError('No valid Developer ID Application private identity is available.')
    return match.group(1)

def installer_signing_identity():
    text=output(['security','find-identity','-v','-p','basic'])
    match=re.search(r'[A-F0-9]{40} "(Developer ID Installer: [^"]* \(' + TEAM_ID + r'\))"',text)
    if not match:
        raise RuntimeError('No valid Developer ID Installer identity with its private key is available for the Tormie team.')
    return match.group(1)

def build_installer(app,build,destination,identity):
    if not re.fullmatch(r'[0-9]+',build):
        raise ValueError('Use a numeric installer build.')
    with tempfile.TemporaryDirectory(dir=destination.parent,prefix='.installer-') as temporary:
        work=Path(temporary)
        root=work/'root'
        payload_app=root/'Applications/Tormie.app'
        payload_app.parent.mkdir(parents=True)
        run(['/usr/bin/ditto',app,payload_app])
        components=work/'components.plist'
        components.write_bytes(plistlib.dumps([{
            'RootRelativeBundlePath':'Applications/Tormie.app',
            'BundleIsRelocatable':False,
            'BundleIsVersionChecked':True,
            'BundleHasStrictIdentifier':True,
            'BundleOverwriteAction':'upgrade',
        }]))
        scripts=work/'scripts'
        scripts.mkdir()
        for action in ('preinstall','postinstall'):
            script=scripts/action
            script.write_text(f'#!/bin/sh\nset -eu\nscripts=$(/usr/bin/dirname "$0")\n. "$scripts/pkg-lifecycle"\npkg_{action} "$3" "{build}" "$scripts/runtime.json"\n')
            script.chmod(0o755)
        (scripts/'pkg-lifecycle').write_bytes((MACOS_TOOLS/'pkg-lifecycle.sh').read_bytes())
        (scripts/'runtime.json').write_bytes((app/'Contents/Resources/runtime.json').read_bytes())
        component=work/'TormieApp.pkg'
        run(['/usr/bin/pkgbuild','--root',root,'--component-plist',components,'--scripts',scripts,
             '--install-location','/','--identifier',PACKAGE_ID,'--version',build,component])
        distribution=work/'Distribution.xml'
        distribution.write_text(f'''<?xml version="1.0" encoding="utf-8"?>
<installer-gui-script minSpecVersion="2">
    <title>Tormie</title>
    <options customize="never" hostArchitectures="arm64"/>
    <domains enable_anywhere="false" enable_currentUserHome="false" enable_localSystem="true"/>
    <volume-check><allowed-os-versions><os-version min="14.0"/></allowed-os-versions></volume-check>
    <choices-outline><line choice="tormie"/></choices-outline>
    <choice id="tormie" visible="false"><pkg-ref id="{PACKAGE_ID}"/></choice>
    <pkg-ref id="{PACKAGE_ID}" version="{build}">TormieApp.pkg</pkg-ref>
</installer-gui-script>
''')
        command=['/usr/bin/productbuild','--distribution',distribution,'--package-path',work]
        if identity:
            command+=['--sign',identity,'--timestamp']
        run([*command,destination])

def verify_installer(package):
    signature=output(['/usr/sbin/pkgutil','--check-signature',package])
    if not re.search(r'Developer ID Installer: [^\n]* \(' + TEAM_ID + r'\)',signature):
        raise ValueError('The package does not have the Tormie team’s Developer ID Installer signature.')
    run(['xcrun','stapler','validate',package],stdout=subprocess.DEVNULL)
    run(['spctl','--assess','--type','install','--verbose=2',package])

def verify_installer_payload(package,expanded,app):
    run(['/usr/sbin/pkgutil','--expand-full',package,expanded])
    packaged=expanded/'TormieApp.pkg/Payload/Applications/Tormie.app'
    verify_release_signature(packaged)
    if signature_hash(packaged)!=signature_hash(app):
        raise ValueError('The packaged app differs from the Sparkle release app.')

def release_installer(app,build,destination,identity,receipts):
    # Keep its exact bytes on disk if the notarization request must be resumed.
    staged=receipts/destination.name
    with tempfile.TemporaryDirectory(dir=receipts,prefix='.package-') as temporary:
        work=Path(temporary)
        fresh=work/destination.name
        if not staged.exists():
            build_installer(app,build,fresh,identity)
            fresh.rename(staged)
        verify_installer_payload(staged,work/'expanded',app)
        result=notarize(staged,receipts)
        run(['/usr/bin/ditto',staged,fresh])
        run(['xcrun','stapler','staple',fresh])
        verify_installer(fresh)
        fresh.rename(destination)
    return {'installer':destination.name,'installerSHA256':file_sha256(destination),'installerNotaryID':result['id']}

def signature_hash(app):
    result=subprocess.run(['/usr/bin/codesign','--display','--verbose=4',str(app)],capture_output=True,text=True,check=True)
    match=re.search(r'^CDHash=([a-f0-9]+)$',result.stderr,re.MULTILINE)
    if not match:
        raise ValueError('Cannot identify the signed app.')
    return match.group(1)
def sign_bundle(app,identity):
    # Older bundles put the shell launcher in MacOS and signed it via extended
    # attributes. Current bundles seal the script inside Resources.
    launcher=app/'Contents/MacOS/tormie'
    if launcher.is_file() and not launcher.is_symlink():
        with launcher.open('rb') as source:is_script=source.read(2)==b'#!'
        if is_script:run(['codesign','--force','--sign',identity,'--options','runtime','--timestamp',launcher],stdout=subprocess.DEVNULL)
    sparkle=app/'Contents/Frameworks/Sparkle.framework'
    if sparkle.exists():
        version=(sparkle/'Versions/Current').resolve(strict=True)
        helpers=[version/'Autoupdate',version/'Updater.app',*sorted((version/'XPCServices').glob('*.xpc'))]
        for path in [*helpers,sparkle]:
            command=['codesign','--force','--sign',identity,'--options','runtime','--timestamp']
            if path.name=='Downloader.xpc':command+=['--preserve-metadata=entitlements']
            run([*command,path],stdout=subprocess.DEVNULL)
    for path in sorted(app.rglob('*'),key=lambda p:len(p.parts),reverse=True):
        if sparkle in path.parents or not path.is_file() or path.is_symlink():continue
        with path.open('rb') as f:magic=f.read(4)
        if magic not in MACHO:continue
        command=['codesign','--force','--sign',identity,'--options','runtime','--timestamp']
        if path.name=='node':command+=['--entitlements',ROOT/'scripts/release/macos/node.entitlements']
        command+=[path];run(command,stdout=subprocess.DEVNULL)
    run(['codesign','--force','--sign',identity,'--options','runtime','--timestamp','--entitlements',ROOT/'scripts/release/macos/app.entitlements',app],stdout=subprocess.DEVNULL)
    run(['codesign','--verify','--deep','--strict',app])
def notarize(path,receipt_dir):
    credential=json.loads(output(['security','find-generic-password','-s','com.tormie.appstoreconnect','-w']))
    auth=['--key',credential['key_file'],'--key-id',credential['key_id'],'--issuer',credential['issuer_id']]
    def command(args):
        for attempt in range(3):
            completed=subprocess.run(['xcrun','notarytool',*map(str,args),*auth,'--output-format','json'],capture_output=True,text=True)
            try:return json.loads(completed.stdout)
            except Exception:
                if attempt==2 or args[0]=='submit':raise RuntimeError('Apple did not return a readable notarization receipt; the saved identity is kept and no acceptance claimed.')
                time.sleep(2)
    receipt_path=receipt_dir/(path.name+'.notary.json')
    digest=file_sha256(path)
    saved=json.loads(receipt_path.read_text()) if receipt_path.exists() else None
    if saved and saved.get('artifactSHA256')!=digest:raise RuntimeError('A notarization receipt belongs to another artifact.')
    result=saved or command(['submit',path,'--no-s3-acceleration'])
    result['artifactSHA256']=digest
    receipt_path.write_text(json.dumps(result,indent=2))
    if result.get('id'):print(json.dumps({'notaryID':result['id'],'artifact':path.name,'status':result.get('status','Submitted')}),flush=True)
    start=time.monotonic()
    while result.get('status') not in ('Accepted','Invalid','Rejected'):
        if not result.get('id'):raise RuntimeError('Apple did not acknowledge a submission identity.')
        if time.monotonic()-start>3600:raise RuntimeError('Apple notarization is still pending; the saved submission can be resumed.')
        time.sleep(20)
        latest=command(['info',result['id']])
        if latest.get('id')!=result['id']:raise RuntimeError('Apple returned a different submission identity; the saved receipt is kept.')
        result=latest;result['artifactSHA256']=digest
        receipt_path.write_text(json.dumps(result,indent=2))
    if result.get('status')!='Accepted':
        if result.get('id'):
            log=subprocess.run(['xcrun','notarytool','log',result['id'],*auth],capture_output=True,text=True)
            (receipt_dir/(path.name+'.notary-log.json')).write_text(log.stdout)
        raise RuntimeError('Apple notarization is '+str(result.get('status','unconfirmed'))+'; no release acceptance claimed.')
    print(json.dumps({'notaryID':result.get('id'),'artifact':path.name,'status':'Accepted'}),flush=True)
    return result
def dmg_settings(app,background):
    return {'format':'UDZO','filesystem':'HFS+','files':[str(app)],'symlinks':{'Applications':'/Applications'},'badge_icon':str(app/'Contents/Resources/Tormie.icns'),'background':str(background),
            'window_rect':((200,160),(680,518)),'default_view':'icon-view','icon_locations':{'Tormie.app':(164,222),'Applications':(508,222)},'icon_size':112,'text_size':13,
            'show_toolbar':False,'show_status_bar':False,'show_pathbar':False,'show_sidebar':False,'include_icon_view_settings':True}
def verify_image_app(image):
    # Finder metadata must not invalidate the signed app inside the image.
    with tempfile.TemporaryDirectory(prefix='tormie-image-check-') as temporary:
        mount=Path(temporary)/'volume';mount.mkdir()
        run(['hdiutil','attach','-readonly','-nobrowse','-mountpoint',mount,image],stdout=subprocess.DEVNULL)
        try:
            verify_release_signature(mount/'Tormie.app')
            run(['xcrun','stapler','validate',mount/'Tormie.app'],stdout=subprocess.DEVNULL)
        finally:run(['hdiutil','detach',mount],stdout=subprocess.DEVNULL)
def verify_release_signature(app):
    requirement = f'identifier "{BUNDLE_ID}" and anchor apple generic and certificate leaf[subject.OU] = "{TEAM_ID}" and certificate leaf[field.1.2.840.113635.100.6.1.13] exists'
    run(['codesign','--verify','--deep','--strict','-R','='+requirement,app])

def verify_archive_app(archive, temporary):
    expanded=Path(temporary)/'expanded'
    expanded.mkdir()
    run(['ditto','-x','-k',archive,expanded])
    app=expanded/'Tormie.app'
    verify_release_signature(app)
    run(['xcrun','stapler','validate',app],stdout=subprocess.DEVNULL)
    validate_terminal_tools(app, local_candidate=False)
    return app

def main():
    parser=argparse.ArgumentParser();parser.add_argument('--app',type=Path,required=True);parser.add_argument('--output',type=Path,required=True)
    modes=parser.add_mutually_exclusive_group()
    modes.add_argument('--image-only',action='store_true',help='Create a notarized fallback Finder image from an already signed and stapled app.')
    modes.add_argument('--app-only',action='store_true',help='Create only the notarized Sparkle ZIP for legacy release recovery.')
    args=parser.parse_args();app=args.app.resolve();out=args.output.resolve();out.mkdir(parents=True,exist_ok=True)
    info=validate_bundle(app)
    installer_identity=None if args.app_only or args.image_only else installer_signing_identity()
    identity=signing_identity()
    receipts=out/'receipts';receipts.mkdir(exist_ok=True)
    if not args.image_only:
        archive=out/('Tormie-'+info['CFBundleShortVersionString']+'-'+info['CFBundleVersion']+'-notarization.zip')
        if not archive.exists():
            sign_bundle(app,identity)
            run(['ditto','-c','-k','--sequesterRsrc','--keepParent',app,archive])
        else:verify_release_signature(app)
        notarize(archive,receipts)
        run(['xcrun','stapler','staple',app]);run(['xcrun','stapler','validate',app])
    prefix='Tormie-'+info['CFBundleShortVersionString']+'-'+info['CFBundleVersion']
    if not args.image_only:
        package=out/(prefix+'-arm64.zip')
        installer=out/(prefix+'-arm64.pkg')
        if package.exists() or installer.exists():raise RuntimeError('Choose a new output directory; release artifacts are immutable.')
        run(['spctl','--assess','--type','execute','--verbose=2',app])
        installer_fields={}
        with tempfile.TemporaryDirectory(dir=out,prefix='.archive-') as temporary:
            work=Path(temporary)
            staged=work/package.name
            run(['ditto','-c','-k','--sequesterRsrc','--keepParent',app,staged])
            verify_archive_app(staged,temporary)
            if installer_identity:
                installer_fields=release_installer(app,info['CFBundleVersion'],work/installer.name,installer_identity,receipts)
                (work/installer.name).rename(installer)
            staged.rename(package)
        receipt={'appVersion':info['CFBundleShortVersionString'],'build':info['CFBundleVersion'],'architecture':'arm64',
                 'bundleID':info['CFBundleIdentifier'],'archive':package.name,'sha256':file_sha256(package),
                 'notaryID':json.loads((receipts/(archive.name+'.notary.json')).read_text())['id'],
                 'developerID':True,'notarized':True,'stapled':True,**installer_fields}
        (out/'RELEASE.json').write_text(json.dumps(receipt,indent=2)+'\n')
        print(json.dumps(receipt));return
    art=out/'artwork';run(['node',ROOT/'scripts/release/macos/render-background.mjs',art])
    with tempfile.TemporaryDirectory(prefix='tormie-dmg-art-') as temp:
        tool=Path(temp)/'background'
        run(['swiftc','-framework','Cocoa',ROOT/'scripts/release/macos/BackgroundImage.swift','-o',tool])
        run([tool,art/'background.png',art/'background@2x.png',art/'background.tiff'])
    import dmgbuild
    dmg=out/('Tormie-'+info['CFBundleShortVersionString']+'-'+info['CFBundleVersion']+'-arm64.dmg')
    if dmg.exists():raise RuntimeError('Choose a new output directory; release artifacts are immutable.')
    dmgbuild.build_dmg(str(dmg),'Tormie',settings=dmg_settings(app,art/'background.tiff'))
    verify_release_signature(app)
    verify_image_app(dmg)
    run(['codesign','--force','--sign',identity,'--timestamp',dmg])
    notarize(dmg,receipts)
    run(['xcrun','stapler','staple',dmg]);run(['xcrun','stapler','validate',dmg])
    run(['spctl','--assess','--type','execute','--verbose=2',app])
    run(['spctl','--assess','--type','open','--context','context:primary-signature','--verbose=2',dmg])
    receipt={'date':datetime.datetime.now(datetime.timezone.utc).isoformat(),'appVersion':info['CFBundleShortVersionString'],'build':info['CFBundleVersion'],'architecture':'arm64','bundleID':info['CFBundleIdentifier'],'dmg':dmg.name,'sha256':file_sha256(dmg),'developerID':True,'notarized':True,'stapled':True}
    (out/'RELEASE.json').write_text(json.dumps(receipt,indent=2));print(json.dumps(receipt))
if __name__=='__main__':main()
