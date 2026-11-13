#!/usr/bin/env python3
"""Build the native Finder image and verify actual Developer ID/notarization receipts."""
from pathlib import Path
import argparse, datetime, hashlib, json, os, plistlib, re, subprocess, tempfile
ROOT=Path(__file__).resolve().parents[2]
MACHO={b'\xcf\xfa\xed\xfe',b'\xfe\xed\xfa\xcf',b'\xca\xfe\xba\xbe',b'\xbe\xba\xfe\xca'}
def run(args,**kwargs):
    return subprocess.run([str(v) for v in args],check=True,**kwargs)
def output(args):
    return subprocess.check_output([str(v) for v in args],text=True,stderr=subprocess.PIPE)
def validate_bundle(app):
    if app.name!='Tormie.app':raise ValueError('The release app must be named Tormie.app.')
    info=plistlib.loads((app/'Contents/Info.plist').read_bytes())
    if info.get('CFBundleIdentifier')!='com.cubxxw.tormie.pi-prototype':raise ValueError('Refusing to change the existing app identity.')
    runtime=json.loads((app/'Contents/Resources/runtime.json').read_text())
    if runtime.get('node')!='runtime/node' or any(runtime.get(k) for k in ('data','pi','codex','claude')):raise ValueError('Release contains a build-machine runtime or data path.')
    if not re.fullmatch(r'\d+',str(info.get('CFBundleVersion',''))):raise ValueError('Use a numeric release build.')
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
    match=re.search(r'([A-F0-9]{40}) "Developer ID Application:',text)
    if not match:raise RuntimeError('No valid Developer ID Application private identity is available.')
    return match.group(1)
def sign_bundle(app,identity):
    for path in sorted(app.rglob('*'),key=lambda p:len(p.parts),reverse=True):
        if not path.is_file() or path.is_symlink():continue
        with path.open('rb') as f:magic=f.read(4)
        if magic not in MACHO:continue
        command=['codesign','--force','--sign',identity,'--options','runtime','--timestamp']
        if path.name=='node':command+=['--entitlements',ROOT/'scripts/release/macos/node.entitlements']
        command+=[path];run(command,stdout=subprocess.DEVNULL)
    run(['codesign','--force','--sign',identity,'--options','runtime','--timestamp','--entitlements',ROOT/'scripts/release/macos/app.entitlements',app],stdout=subprocess.DEVNULL)
    run(['codesign','--verify','--deep','--strict',app])
def notarize(path,receipt_dir):
    credential=json.loads(output(['security','find-generic-password','-s','com.tormie.appstoreconnect','-w']))
    args=['xcrun','notarytool','submit',path,'--key',credential['key_file'],'--key-id',credential['key_id'],'--issuer',credential['issuer_id'],'--wait','--timeout','10m','--output-format','json']
    completed=subprocess.run([str(v) for v in args],capture_output=True,text=True)
    try:result=json.loads(completed.stdout)
    except Exception:raise RuntimeError('Notarization did not return a readable receipt. Inspect the local release log.')
    (receipt_dir/(path.name+'.notary.json')).write_text(json.dumps(result,indent=2))
    if result.get('status')!='Accepted':
        if result.get('id'):
            log=subprocess.run(['xcrun','notarytool','log',result['id'],'--key',credential['key_file'],'--key-id',credential['key_id'],'--issuer',credential['issuer_id']],capture_output=True,text=True)
            (receipt_dir/(path.name+'.notary-log.json')).write_text(log.stdout)
        raise RuntimeError('Apple notarization is '+str(result.get('status','unconfirmed'))+'; no release acceptance claimed.')
    return result
def dmg_settings(app,background):
    return {'format':'UDZO','filesystem':'HFS+','files':[str(app)],'symlinks':{'Applications':'/Applications'},'badge_icon':str(app/'Contents/Resources/Tormie.icns'),'background':str(background),
            'window_rect':((200,160),(680,430)),'default_view':'icon-view','icon_locations':{'Tormie.app':(164,222),'Applications':(508,222)},'icon_size':112,'text_size':13,
            'hide_extensions':['Tormie.app'],'show_toolbar':False,'show_status_bar':False,'show_pathbar':False,'show_sidebar':False,'include_icon_view_settings':True}
def main():
    parser=argparse.ArgumentParser();parser.add_argument('--app',type=Path,required=True);parser.add_argument('--output',type=Path,required=True);parser.add_argument('--image-only',action='store_true',help='Package an already signed/stapled app; still requires notarization before release.')
    args=parser.parse_args();app=args.app.resolve();out=args.output.resolve();out.mkdir(parents=True,exist_ok=True)
    info=validate_bundle(app);identity=signing_identity()
    receipts=out/'receipts';receipts.mkdir(exist_ok=True)
    if not args.image_only:
        sign_bundle(app,identity)
        archive=out/'Tormie-notarization.zip'
        run(['ditto','-c','-k','--sequesterRsrc','--keepParent',app,archive])
        notarize(archive,receipts)
        run(['xcrun','stapler','staple',app]);run(['xcrun','stapler','validate',app])
    art=out/'artwork';run(['node',ROOT/'scripts/release/macos/render-background.mjs',art])
    with tempfile.TemporaryDirectory(prefix='tormie-dmg-art-') as temp:
        tool=Path(temp)/'background'
        run(['swiftc','-framework','Cocoa',ROOT/'scripts/release/macos/BackgroundImage.swift','-o',tool])
        run([tool,art/'background.png',art/'background@2x.png',art/'background.tiff'])
    import dmgbuild
    dmg=out/('Tormie-'+info['CFBundleShortVersionString']+'-arm64.dmg')
    if dmg.exists():raise RuntimeError('Choose a new output directory; release artifacts are immutable.')
    dmgbuild.build_dmg(str(dmg),'Tormie',settings=dmg_settings(app,art/'background.tiff'))
    run(['codesign','--force','--sign',identity,'--timestamp',dmg])
    notarize(dmg,receipts)
    run(['xcrun','stapler','staple',dmg]);run(['xcrun','stapler','validate',dmg])
    run(['spctl','--assess','--type','execute','--verbose=2',app])
    run(['spctl','--assess','--type','open','--context','context:primary-signature','--verbose=2',dmg])
    receipt={'date':datetime.datetime.now(datetime.timezone.utc).isoformat(),'appVersion':info['CFBundleShortVersionString'],'build':info['CFBundleVersion'],'architecture':'arm64','bundleID':info['CFBundleIdentifier'],'dmg':dmg.name,'sha256':hashlib.sha256(dmg.read_bytes()).hexdigest(),'developerID':True,'notarized':True,'stapled':True}
    (out/'RELEASE.json').write_text(json.dumps(receipt,indent=2));print(json.dumps(receipt))
if __name__=='__main__':main()
