#!/usr/bin/env python3
"""Build the native Finder image and verify actual Developer ID/notarization receipts."""
from pathlib import Path
import argparse, base64, binascii, datetime, hashlib, json, os, plistlib, re, subprocess, tempfile, time
from urllib.parse import urlsplit
ROOT=Path(__file__).resolve().parents[2]
TEAM_ID='6RG2F8YY59'
BUNDLE_ID='com.cubxxw.tormie.pi-prototype'
MACHO={b'\xcf\xfa\xed\xfe',b'\xfe\xed\xfa\xcf',b'\xca\xfe\xba\xbe',b'\xbe\xba\xfe\xca'}
def run(args,**kwargs):
    attempts=3 if args and str(args[0])=='codesign' and '--timestamp' in args else 1
    for attempt in range(attempts):
        try:return subprocess.run([str(v) for v in args],check=True,**kwargs)
        except subprocess.CalledProcessError:
            if attempt+1==attempts:raise
def output(args):
    return subprocess.check_output([str(v) for v in args],text=True,stderr=subprocess.PIPE)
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

def validate_bundle(app):
    if app.name!='Tormie.app':raise ValueError('The release app must be named Tormie.app.')
    info=plistlib.loads((app/'Contents/Info.plist').read_bytes())
    if info.get('CFBundleIdentifier')!='com.cubxxw.tormie.pi-prototype':raise ValueError('Refusing to change the existing app identity.')
    runtime=json.loads((app/'Contents/Resources/runtime.json').read_text())
    if runtime.get('node')!='runtime/node' or any(runtime.get(k) for k in ('data','pi','codex','claude')):raise ValueError('Release contains a build-machine runtime or data path.')
    if not re.fullmatch(r'\d+',str(info.get('CFBundleVersion',''))):raise ValueError('Use a numeric release build.')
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
    return info
def signing_identity():
    text=output(['security','find-identity','-v','-p','codesigning'])
    match=re.search(r'([A-F0-9]{40}) "Developer ID Application: [^"]* \(' + TEAM_ID + r'\)"',text)
    if not match:raise RuntimeError('No valid Developer ID Application private identity is available.')
    return match.group(1)
def sign_bundle(app,identity):
    # The bundled CLI is a shell script. Its signature lives in extended
    # attributes, which the release ZIP, DMG and installer must preserve.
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
    digest=hashlib.sha256(path.read_bytes()).hexdigest()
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
            run(['codesign','--verify','--deep','--strict',mount/'Tormie.app'])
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

def main():
    parser=argparse.ArgumentParser();parser.add_argument('--app',type=Path,required=True);parser.add_argument('--output',type=Path,required=True);parser.add_argument('--image-only',action='store_true',help='Package an already signed/stapled app; still requires notarization before release.')
    parser.add_argument('--app-only',action='store_true',help='Release a notarized app ZIP without a Finder image.')
    args=parser.parse_args();app=args.app.resolve();out=args.output.resolve();out.mkdir(parents=True,exist_ok=True)
    if args.app_only and args.image_only:parser.error('--app-only and --image-only are mutually exclusive')
    info=validate_bundle(app);identity=signing_identity()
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
    if args.app_only:
        package=out/(prefix+'-arm64.zip')
        if package.exists():raise RuntimeError('Choose a new output directory; release artifacts are immutable.')
        run(['spctl','--assess','--type','execute','--verbose=2',app])
        with tempfile.TemporaryDirectory(dir=out,prefix='.archive-') as temporary:
            staged=Path(temporary)/package.name
            run(['ditto','-c','-k','--sequesterRsrc','--keepParent',app,staged])
            verify_archive_app(staged,temporary)
            staged.rename(package)
        receipt={'appVersion':info['CFBundleShortVersionString'],'build':info['CFBundleVersion'],'architecture':'arm64',
                 'bundleID':info['CFBundleIdentifier'],'archive':package.name,'sha256':hashlib.sha256(package.read_bytes()).hexdigest(),
                 'notaryID':json.loads((receipts/(archive.name+'.notary.json')).read_text())['id'],
                 'developerID':True,'notarized':True,'stapled':True}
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
    verify_image_app(dmg)
    run(['codesign','--force','--sign',identity,'--timestamp',dmg])
    notarize(dmg,receipts)
    run(['xcrun','stapler','staple',dmg]);run(['xcrun','stapler','validate',dmg])
    run(['spctl','--assess','--type','execute','--verbose=2',app])
    run(['spctl','--assess','--type','open','--context','context:primary-signature','--verbose=2',dmg])
    receipt={'date':datetime.datetime.now(datetime.timezone.utc).isoformat(),'appVersion':info['CFBundleShortVersionString'],'build':info['CFBundleVersion'],'architecture':'arm64','bundleID':info['CFBundleIdentifier'],'dmg':dmg.name,'sha256':hashlib.sha256(dmg.read_bytes()).hexdigest(),'developerID':True,'notarized':True,'stapled':True}
    (out/'RELEASE.json').write_text(json.dumps(receipt,indent=2));print(json.dumps(receipt))
if __name__=='__main__':main()
