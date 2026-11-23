import importlib.util,json,tempfile,unittest
from pathlib import Path
from unittest.mock import patch
from types import SimpleNamespace
spec=importlib.util.spec_from_file_location('mac_release',Path(__file__).resolve().parents[1]/'macos.py')
release=importlib.util.module_from_spec(spec);spec.loader.exec_module(release)
class ReleaseTests(unittest.TestCase):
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
