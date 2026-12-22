#!/usr/bin/env python3
"""Package only approved brand assets; no account data or demo originals."""
import json
from pathlib import Path
import shutil
import subprocess

IOS = Path(__file__).resolve().parent
SOURCE = IOS.parent.parent / "design" / "assets" / "tormie"
OUTPUT = IOS / "build" / "release-resources"
ARTWORK = ("app-icon", "idle", "wave", "listening", "thinking", "saved", "rest", "photo", "scan-seal")


def main():
    # This directory contains generated release resources only. Rebuild it so a
    # previous local build cannot smuggle extra files into the signed bundle.
    if OUTPUT.exists():
        shutil.rmtree(OUTPUT)
    destination = OUTPUT / "TormieAssets"
    destination.mkdir(parents=True, exist_ok=True)
    for name in ARTWORK:
        source = SOURCE / f"{name}.png"
        if not source.is_file():
            raise SystemExit(f"Missing brand asset: {name}")
        shutil.copy2(source, destination / source.name)
    portraits = destination / "Agents"
    portraits.mkdir()
    for name in ("pi", "codex", "claude"):
        source = IOS.parent / "website" / "public" / "assets" / "agents" / f"{name}.png"
        shutil.copy2(source, portraits / source.name)
    connectors = OUTPUT / "ConnectApps"
    connectors.mkdir()
    for name in ("github", "linear", "notion", "gmail", "context7", "deepwiki",
                 "skill-journal", "skill-enrich", "skill-audio", "skill-polish", "skill-clarity", "skill-writer"):
        shutil.copy2(IOS / "Resources" / "ConnectApps" / f"{name}.png", connectors / f"{name}.png")
    fonts = destination / "Fonts"
    fonts.mkdir()
    for source in (SOURCE.parent.parent / "fonts").iterdir():
        if source.suffix == ".ttf" or source.name.endswith("-OFL.txt"):
            shutil.copy2(source, fonts / source.name)
    catalog = OUTPUT / "Assets.xcassets"
    icon = catalog / "AppIcon.appiconset"
    icon.mkdir(parents=True, exist_ok=True)
    subprocess.run(["sips", "-z", "1024", "1024", str(SOURCE / "app-icon.png"),
                    "--out", str(icon / "AppIcon-1024.png")], check=True, capture_output=True)
    (icon / "Contents.json").write_text(json.dumps({
        "images": [{"filename": "AppIcon-1024.png", "idiom": "universal", "platform": "ios", "size": "1024x1024"}],
        "info": {"author": "xcode", "version": 1},
    }, indent=2) + "\n")
    accent = catalog / "AccentColor.colorset"
    accent.mkdir(parents=True, exist_ok=True)
    (accent / "Contents.json").write_text(json.dumps({
        "colors": [{"idiom": "universal", "color": {"color-space": "srgb", "components": {
            "red": "0.216", "green": "0.353", "blue": "0.294", "alpha": "1.000"}}}],
        "info": {"author": "xcode", "version": 1},
    }, indent=2) + "\n")
    (catalog / "Contents.json").write_text('{"info":{"author":"xcode","version":1}}\n')
    watch_catalog = OUTPUT / "WatchAssets.xcassets"
    watch_icon = watch_catalog / "AppIcon.appiconset"
    watch_icon.mkdir(parents=True, exist_ok=True)
    shutil.copy2(icon / "AppIcon-1024.png", watch_icon / "AppIcon-1024.png")
    (watch_icon / "Contents.json").write_text(json.dumps({
        "images": [{"filename": "AppIcon-1024.png", "idiom": "universal", "platform": "watchos", "size": "1024x1024"}],
        "info": {"author": "xcode", "version": 1},
    }, indent=2) + "\n")
    (watch_catalog / "Contents.json").write_text('{"info":{"author":"xcode","version":1}}\n')
    print("Prepared Tormie release artwork (brand assets only).")


if __name__ == "__main__":
    main()
