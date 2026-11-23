#!/usr/bin/env python3
"""Stage an immutable, notarized Mac release and its signed Sparkle appcast."""
from argparse import ArgumentParser
import hashlib
from html import escape
import importlib.util
import json
from pathlib import Path
import plistlib
import re
import shutil
import subprocess
import tempfile
from urllib.parse import urljoin
import xml.etree.ElementTree as ET
from zipfile import ZipFile

SPARKLE = '{http://www.andymatuschak.org/xml-namespaces/sparkle}'

def release_config():
    script = Path(__file__).resolve().parents[1] / 'macos.py'
    spec = importlib.util.spec_from_file_location('tormie_mac_release', script)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module

def prepare(release_dir, sparkle, account, notes, output):
    receipt = json.loads((release_dir / 'RELEASE.json').read_text())
    version, build = receipt['appVersion'], receipt['build']
    if not re.fullmatch(r'[0-9]+(?:\.[0-9]+){1,3}', version) or not re.fullmatch(r'[0-9]+', build):
        raise ValueError('Use a numeric Mac app version and build.')
    name = f'Tormie-{version}-{build}-arm64.zip'
    if (receipt['archive'] != name or receipt['architecture'] != 'arm64'
            or not receipt.get('notaryID') or any(receipt.get(key) is not True for key in ('developerID','notarized','stapled'))):
        raise ValueError('Use the notarized Mac ZIP and its release receipt.')
    archive = release_dir / name
    if hashlib.sha256(archive.read_bytes()).hexdigest() != receipt['sha256']:
        raise ValueError('The update archive differs from its release receipt.')
    with ZipFile(archive) as zipped:
        info = plistlib.loads(zipped.read('Tormie.app/Contents/Info.plist'))
    bundle_id = 'com.cubxxw.tormie.pi-prototype'
    if (info['CFBundleIdentifier'] != bundle_id or info['CFBundleVersion'] != build
            or info['CFBundleShortVersionString'] != version or info['LSMinimumSystemVersion'] != '14.0'):
        raise ValueError('The archived app does not match this preview release.')
    feed = info['SUFeedURL']
    public = info['SUPublicEDKey']
    release = release_config()
    flags = release.update_info(feed, public)
    if any(info.get(key) != value for key,value in flags.items()):
        raise ValueError('The archived app is missing the required update security settings.')
    actual = subprocess.check_output([sparkle/'bin/generate_keys','--account',account,'-p'],text=True).strip()
    if actual != public:
        raise ValueError('The appcast signing key does not match the installed app configuration.')
    if output.exists():
        raise ValueError('The appcast staging directory must be new.')
    page = urljoin(feed,'index.html')
    with tempfile.TemporaryDirectory(dir=output.parent,prefix='.appcast-') as work:
        staged = Path(work)/'publish'
        staged.mkdir()
        shutil.copyfile(archive, staged/name)
        release.verify_archive_app(staged/name,work)
        entries = ''.join(f'<li>{escape(line.strip())}</li>' for line in notes.splitlines() if line.strip())
        if not entries:
            raise ValueError('Enter release notes for this build.')
        release_notes = f'<h2>Version {version}</h2><ul>{entries}</ul>'
        (staged / name.replace('.zip','.html')).write_text(release_notes,encoding='utf-8')
        subprocess.run([sparkle/'bin/generate_appcast','--account',account,'--download-url-prefix',urljoin(feed,'./'),
                        '--maximum-deltas','0','--embed-release-notes','--link',page,str(staged)],check=True)
        appcast = staged/'appcast.xml'
        enclosure = ET.parse(appcast).find('./channel/item/enclosure')
        if enclosure is None or enclosure.get('url') != urljoin(feed,name) or enclosure.get('length') != str(archive.stat().st_size):
            raise ValueError('The appcast enclosure does not match the verified archive.')
        signature = enclosure.get(SPARKLE+'edSignature')
        if not signature:
            raise ValueError('Sparkle did not sign the update archive.')
        verify = [sparkle/'bin/sign_update','--account',account,'--verify']
        subprocess.run([*verify,appcast],check=True)
        subprocess.run([*verify,staged/name,signature],check=True)
        (staged/name.replace('.zip','.html')).unlink()
        (staged/'index.html').write_text(f"""<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Tormie for Mac</title>
<style>
body{{margin:0;background:#f5f4ef;color:#252a28;font:17px/1.6 -apple-system,BlinkMacSystemFont,sans-serif}}
main{{max-width:38rem;margin:clamp(2rem,9vh,6rem) auto;padding:0 1.5rem}}
h1,h2{{line-height:1.15}}h1{{font-size:clamp(2.5rem,8vw,4rem);letter-spacing:-.035em;margin-bottom:.75rem}}
a{{color:#375a4b}}.download{{display:inline-block;background:#375a4b;color:#fffdf8;padding:.6rem 1rem;border-radius:.5rem;font-weight:600}}
section{{margin-top:2rem;border-top:1px solid #cfd6cc;padding-top:1rem}}
</style>
<main>
<h1>Tormie for Mac</h1>
<p>Private preview · Apple silicon · macOS 14 or later</p>
<a class="download" href="{name}" download>Download Tormie {version}</a>
<p>Build {build}. Signed and notarized by Apple.</p>
<section aria-label="Install and update">
<h2>Install and update</h2>
<p>Unzip the download and open Tormie. Quit your current copy first if it’s running. The installer keeps your desk and sign-in.</p>
<p>After this installation, choose <strong>Tormie → Check for Updates…</strong> to get newer versions.</p>
</section>
<section aria-label="Release notes">{release_notes}</section>
</main></html>
""",encoding='utf-8')
        staged.rename(output)

if __name__ == '__main__':
    parser = ArgumentParser(description=__doc__)
    parser.add_argument('--release',type=Path,required=True)
    parser.add_argument('--sparkle',type=Path,required=True)
    parser.add_argument('--account',required=True,help='Name of the Sparkle signing key in the login Keychain')
    parser.add_argument('--notes',type=Path,required=True,help='One plain-text release note per line')
    parser.add_argument('--output',type=Path,required=True)
    args = parser.parse_args()
    prepare(args.release.resolve(),args.sparkle.resolve(),args.account,args.notes.read_text(encoding='utf-8'),args.output.resolve())
