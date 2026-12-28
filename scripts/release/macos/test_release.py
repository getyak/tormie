import base64,importlib.util,json,os,plistlib,subprocess,tempfile,unittest
from pathlib import Path
from unittest.mock import patch
from types import SimpleNamespace
from zipfile import ZipFile
spec=importlib.util.spec_from_file_location('mac_release',Path(__file__).resolve().parents[1]/'macos.py')
release=importlib.util.module_from_spec(spec);spec.loader.exec_module(release)
stage_spec=importlib.util.spec_from_file_location('stage_preview',Path(__file__).with_name('prepare_appcast.py'))
stage=importlib.util.module_from_spec(stage_spec);stage_spec.loader.exec_module(stage)
class ReleaseTests(unittest.TestCase):
 def test_terminal_components_match_the_candidate_and_are_static_in_archives(self):
  with tempfile.TemporaryDirectory() as tmp:
   app=Path(tmp)/'Tormie.app'
   launcher=app/'Contents/MacOS/tormie'
   resources=app/'Contents/Resources/cli'
   version=resources/'version'
   skill=resources/'skills/tormie-cli/SKILL.md'
   mcp=app/'Contents/Resources/prototype/cli/mcp.mjs'
   mcp.parent.mkdir(parents=True)
   mcp.write_text('// Synthetic module')
   skill.parent.mkdir(parents=True)
   launcher.parent.mkdir(parents=True)
   launcher.write_text('synthetic binary')
   launcher.chmod(0o755)
   skill.write_text('---\nname: tormie-cli\ndescription: Synthetic Skill\n---\n\nInstructions')
   with patch.object(release,'run',return_value=SimpleNamespace(stdout='tormie 0.4.0\n')) as probe:
    release.validate_terminal_tools(app,local_candidate=False) # historical signed archive
    with self.assertRaisesRegex(ValueError,'version'):
     release.validate_terminal_tools(app,local_candidate=True)
    version.write_text('0.4.0\n')
    release.validate_terminal_tools(app,local_candidate=False)
    probe.assert_not_called()
    release.validate_terminal_tools(app,local_candidate=True)
    probe.assert_called_once_with([launcher.resolve(),'--version'],env={},stdin=subprocess.DEVNULL,
                                  capture_output=True,text=True,timeout=5)
    version.write_text('0.3.0')
    with self.assertRaisesRegex(ValueError,'differs'):
     release.validate_terminal_tools(app,local_candidate=True)
    version.write_text('0.4')
    with self.assertRaisesRegex(ValueError,'version'):
     release.validate_terminal_tools(app,local_candidate=False)
    version.write_text('0.4.0')
    skill.write_text('---\nname: another-skill\n---')
    with self.assertRaisesRegex(ValueError,'Skill'):
     release.validate_terminal_tools(app,local_candidate=True)
    skill.unlink()
    with self.assertRaisesRegex(ValueError,'SKILL.md'):
     release.validate_terminal_tools(app,local_candidate=True)
    skill.symlink_to(launcher)
    with self.assertRaisesRegex(ValueError,'linked'):
     release.validate_terminal_tools(app,local_candidate=False)
    self.assertEqual(probe.call_count,2)

 def test_download_defaults_to_pkg_while_appcast_uses_zip(self):
  with tempfile.TemporaryDirectory() as tmp:
   root=Path(tmp);output=root/'publish'
   version,build='0.2.99','19'
   archive=root/f'Tormie-{version}-{build}-arm64.zip'
   installer=archive.with_suffix('.pkg')
   public=base64.b64encode(bytes(range(32))).decode()
   feed='https://preview.example.test/tormie/appcast.xml'
   info={'CFBundleIdentifier':release.BUNDLE_ID,'CFBundleVersion':build,
         'CFBundleShortVersionString':version,'LSMinimumSystemVersion':'14.0',**release.update_info(feed,public)}
   with ZipFile(archive,'w') as zipped:
    zipped.writestr('Tormie.app/Contents/Info.plist',plistlib.dumps(info))
   receipt={'appVersion':version,'build':build,'architecture':'arm64','archive':archive.name,
            'sha256':release.file_sha256(archive),'notaryID':'app-receipt','developerID':True,'notarized':True,'stapled':True}
   receipt_path=root/'RELEASE.json'
   receipt_path.write_text(json.dumps(receipt))
   with self.assertRaisesRegex(ValueError,'installer'):
    stage.prepare(root,root,'fixture','Test release',output)
   installer.write_bytes(b'fixture package')
   receipt.update(installer=installer.name,installerSHA256=release.file_sha256(installer),installerNotaryID='pkg-receipt')
   receipt_path.write_text(json.dumps(receipt))
   def fake_sparkle(args,**_):
    if Path(args[0]).name=='generate_appcast':
     (Path(args[-1])/'appcast.xml').write_text(
      f'<rss xmlns:s="{stage.SPARKLE[1:-1]}"><channel><item><enclosure '
      f'url="https://preview.example.test/tormie/{archive.name}" length="{archive.stat().st_size}" s:edSignature="fixture"/>'
      '</item></channel></rss>')
   with patch.object(stage,'release_config',return_value=release), \
        patch.object(release,'verify_installer'), patch.object(release,'verify_archive_app',return_value=root/'Tormie.app'), \
        patch.object(release,'verify_installer_payload') as verify_payload, \
        patch.object(stage.subprocess,'check_output',return_value=public), patch.object(stage.subprocess,'run',side_effect=fake_sparkle):
    stage.prepare(root,root,'fixture','Test release',output)
   self.assertIn(f'href="{installer.name}" download',(output/'index.html').read_text())
   self.assertIn(archive.name,(output/'appcast.xml').read_text())
   self.assertEqual((output/installer.name).read_bytes(),installer.read_bytes())
   self.assertEqual(verify_payload.call_count,1)

 def test_installer_signing_identity_must_be_the_release_teams_installer_key(self):
  with patch.object(release,'output',return_value=(
   '  1) ' + 'B'*40 + ' "Developer ID Application: Fixture (6RG2F8YY59)"\n'
   '  2) ' + 'C'*40 + ' "Developer ID Installer: Other Team (AAAAAAAAAA)"\n'
   '  3) ' + 'D'*40 + ' "Developer ID Installer: Fixture (6RG2F8YY59)"\n'
  )):
   self.assertEqual(release.installer_signing_identity(),'Developer ID Installer: Fixture (6RG2F8YY59)')
  with patch.object(release,'output',return_value=''):
   with self.assertRaisesRegex(RuntimeError,'Developer ID Installer'):
    release.installer_signing_identity()

 def test_package_install_upgrade_and_uninstall_manage_only_their_own_paths(self):
  lifecycle=Path(__file__).with_name('pkg-lifecycle.sh')
  with tempfile.TemporaryDirectory() as tmp:
   root=Path(tmp)
   app=root/'Applications/Tormie.app'
   command=root/'usr/local/bin/tormie'
   data=root/'Users/fixture/Library/Application Support/Tormie'
   command.parent.mkdir(parents=True);data.mkdir(parents=True)
   (data/'original').write_text('keep this')
   runtime=root/'incoming.json'
   runtime.write_text('{"service":"https://example.test"}')
   def apply(action,build='10'):
    return subprocess.run(['/bin/sh','-c',
     '. "$1"; is_tormie_app() { test -f "$1/trusted-build"; }; '
     'app_build() { cat "$1/trusted-build"; }; '
     'check_runtime_migration() { cmp -s "$app/Contents/Resources/runtime.json" "$1"; }; '
     '"$2" "$3" "$4" "$5"',
     'fixture',str(lifecycle),action,tmp,build,str(runtime)],capture_output=True,text=True)
   self.assertEqual(apply('pkg_preinstall').returncode,0)
   app.mkdir(parents=True)
   (app/'trusted-build').write_text('10')
   old_runtime=app/'Contents/Resources/runtime.json'
   old_runtime.parent.mkdir(parents=True)
   old_runtime.write_text('{"data":"a different workspace"}')
   self.assertNotEqual(apply('pkg_preinstall').returncode,0)
   old_runtime.write_bytes(runtime.read_bytes())
   command.write_text('existing command')
   self.assertNotEqual(apply('pkg_preinstall').returncode,0)
   self.assertEqual(command.read_text(),'existing command')
   command.unlink()
   self.assertNotEqual(apply('pkg_preinstall','9').returncode,0)
   self.assertEqual(apply('pkg_preinstall').returncode,0)
   cli=app/'Contents/MacOS/tormie'
   cli.parent.mkdir(parents=True)
   cli.write_text('#!/bin/sh\necho 10\n');cli.chmod(0o755)
   self.assertEqual(apply('pkg_postinstall').returncode,0)
   self.assertEqual(os.readlink(command),'/Applications/Tormie.app/Contents/MacOS/tormie')
   number=command.lstat().st_ino
   (app/'trusted-build').write_text('11')
   self.assertEqual(apply('pkg_preinstall','11').returncode,0)
   self.assertEqual(apply('pkg_postinstall','11').returncode,0)
   self.assertEqual(command.lstat().st_ino,number)
   command.unlink();command.symlink_to('/unrelated/tormie')
   self.assertEqual(apply('pkg_uninstall').returncode,0)
   self.assertFalse(app.exists())
   self.assertEqual(os.readlink(command),'/unrelated/tormie')
   self.assertEqual((data/'original').read_text(),'keep this')
   app.mkdir()
   (app/'trusted-build').write_text('11')
   command.unlink();command.symlink_to('/Applications/Tormie.app/Contents/MacOS/tormie')
   self.assertEqual(apply('pkg_uninstall').returncode,0)
   self.assertFalse(command.is_symlink())

 def test_updater_requires_an_https_feed_and_exact_ed25519_public_key(self):
  import base64
  public=base64.b64encode(bytes(range(32))).decode()
  for feed,key in [('http://example.test/appcast.xml',public),('https://name@example.test/appcast.xml',public),('https://example.test/appcast.xml?channel=preview',public),('https://example.test/appcast.xml','not-a-key')]:
   with self.subTest(feed=feed,key=key),self.assertRaises(ValueError):
    release.update_info(feed,key)
  expected=release.update_info('https://example.test/preview/appcast.xml',public)
  self.assertTrue(expected['SURequireSignedFeed'])
  self.assertEqual(expected['SUSignedFeedFailureExpirationInterval'],0)
  self.assertTrue(expected['SUVerifyUpdateBeforeExtraction'])
  self.assertFalse(expected['SUEnableAutomaticChecks'])
  self.assertFalse(expected['SUAllowsAutomaticUpdates'])
 def test_dmg_uses_native_applications_alias_and_fixed_point_layout(self):
  s=release.dmg_settings(Path('/fixture/Tormie.app'),Path('/fixture/background.tiff'))
  self.assertEqual(s['symlinks'],{'Applications':'/Applications'})
  self.assertEqual(s['window_rect'][1],(680,518));self.assertEqual(s['icon_locations']['Applications'],(508,222))
  self.assertEqual(s['default_view'],'icon-view');self.assertFalse(s['show_toolbar']);self.assertNotIn('hide_extensions',s)
 def test_invalid_apple_receipt_is_not_accepted(self):
  with tempfile.TemporaryDirectory() as tmp:
   p=Path(tmp);(p/'app.zip').write_bytes(b'synthetic signed archive')
   with patch.object(release,'output',return_value=json.dumps({'key_file':'/fixture/key.p8','key_id':'fixture','issuer_id':'fixture'})),patch.object(release.subprocess,'run',return_value=SimpleNamespace(returncode=0,stdout='{"id":"fixture","status":"Invalid"}')):
    with self.assertRaisesRegex(RuntimeError,'Invalid'):release.notarize(p/'app.zip',p)
   self.assertEqual(json.loads((p/'app.zip.notary.json').read_text())['status'],'Invalid')
 def test_accepted_receipt_is_explicit_and_preserved(self):
  with tempfile.TemporaryDirectory() as tmp:
   p=Path(tmp);(p/'app.zip').write_bytes(b'synthetic signed archive')
   with patch.object(release,'output',return_value=json.dumps({'key_file':'/fixture/key.p8','key_id':'fixture','issuer_id':'fixture'})),patch.object(release.subprocess,'run',return_value=SimpleNamespace(returncode=0,stdout='{"id":"fixture","status":"Accepted"}')):
    self.assertEqual(release.notarize(p/'app.zip',p)['status'],'Accepted')
 def test_timestamp_signing_retries_but_verification_failure_does_not(self):
  import subprocess
  failure=subprocess.CalledProcessError(1,['codesign'])
  with patch.object(release.subprocess,'run',side_effect=[failure,SimpleNamespace(returncode=0)]) as call:
   release.run(['codesign','--timestamp','/fixture/app']);self.assertEqual(call.call_count,2)
  with patch.object(release.subprocess,'run',side_effect=failure) as call:
   with self.assertRaises(subprocess.CalledProcessError):release.run(['codesign','--verify','/fixture/app'])
   self.assertEqual(call.call_count,1)
 def test_pending_receipt_resumes_after_a_temporary_empty_apple_response(self):
  with tempfile.TemporaryDirectory() as tmp:
   p=Path(tmp);(p/'app.zip').write_bytes(b'synthetic signed archive')
   responses=[SimpleNamespace(stdout='{"id":"fixture","status":"In Progress"}'),SimpleNamespace(stdout=''),SimpleNamespace(stdout='{"id":"fixture","status":"Accepted"}')]
   with patch.object(release,'output',return_value=json.dumps({'key_file':'/fixture/key.p8','key_id':'fixture','issuer_id':'fixture'})),patch.object(release.subprocess,'run',side_effect=responses) as call,patch.object(release.time,'sleep'):
    self.assertEqual(release.notarize(p/'app.zip',p)['status'],'Accepted');self.assertEqual(call.call_count,3)
   self.assertEqual(json.loads((p/'app.zip.notary.json').read_text())['id'],'fixture')
if __name__=='__main__':unittest.main()
