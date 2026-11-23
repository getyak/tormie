"""Stamp build-time updater configuration into the unsigned Mac bundle."""
import importlib.util
import os
from pathlib import Path
import sys

if __name__ == '__main__':
    source = Path(__file__).resolve().parents[1] / 'macos.py'
    spec = importlib.util.spec_from_file_location('tormie_mac_release', source)
    release = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(release)
    release.configure_updater(Path(sys.argv[1]), os.environ['TORMIE_MAC_UPDATE_FEED'],
                             os.environ['TORMIE_MAC_UPDATE_PUBLIC_KEY'])
