import importlib.util,json,tempfile,unittest
from pathlib import Path
from unittest.mock import patch
from types import SimpleNamespace
spec=importlib.util.spec_from_file_location('mac_release',Path(__file__).resolve().parents[1]/'macos.py')
release=importlib.util.module_from_spec(spec);spec.loader.exec_module(release)
class ReleaseTests(unittest.TestCase):
 def test_dmg_uses_native_applications_alias_and_fixed_point_layout(self):
  s=release.dmg_settings(Path('/fixture/Tormie.app'),Path('/fixture/background.tiff'))
  self.assertEqual(s['symlinks'],{'Applications':'/Applications'})
  self.assertEqual(s['window_rect'][1],(680,430));self.assertEqual(s['icon_locations']['Applications'],(508,222))
  self.assertEqual(s['default_view'],'icon-view');self.assertFalse(s['show_toolbar'])
 def test_invalid_apple_receipt_is_not_accepted(self):
  with tempfile.TemporaryDirectory() as tmp:
   p=Path(tmp)
   with patch.object(release,'output',return_value=json.dumps({'key_file':'/fixture/key.p8','key_id':'fixture','issuer_id':'fixture'})),patch.object(release.subprocess,'run',return_value=SimpleNamespace(returncode=0,stdout='{"id":"fixture","status":"Invalid"}')):
    with self.assertRaisesRegex(RuntimeError,'Invalid'):release.notarize(p/'app.zip',p)
   self.assertEqual(json.loads((p/'app.zip.notary.json').read_text())['status'],'Invalid')
 def test_accepted_receipt_is_explicit_and_preserved(self):
  with tempfile.TemporaryDirectory() as tmp:
   p=Path(tmp)
   with patch.object(release,'output',return_value=json.dumps({'key_file':'/fixture/key.p8','key_id':'fixture','issuer_id':'fixture'})),patch.object(release.subprocess,'run',return_value=SimpleNamespace(returncode=0,stdout='{"id":"fixture","status":"Accepted"}')):
    self.assertEqual(release.notarize(p/'app.zip',p)['status'],'Accepted')
if __name__=='__main__':unittest.main()
