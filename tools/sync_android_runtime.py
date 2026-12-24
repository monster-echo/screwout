"""Sync tracked Android template and generated Cocos project before Gradle."""
from pathlib import Path
import re
import shutil
import sys

ROOT = Path(__file__).resolve().parents[1]
ANDROIDX = {"androidx.activity:activity": "1.10.1", "androidx.fragment:fragment": "1.8.9"}


def sync(android):
    app = android / "app"
    gradle = app / "build.gradle"
    src = gradle.read_text()
    for dep, version in ANDROIDX.items():
        pattern = rf"""(?m)^(\s*implementation\s+['"]{re.escape(dep)}:)[^'"]+(['"])"""
        src, count = re.subn(pattern, lambda m: m[1] + version + m[2], src)
        if not count:
            anchor = "dependencies {"
            if src.count(anchor) != 1:
                raise ValueError(f"Unexpected dependencies block in {gradle}")
            src = src.replace(anchor, f"{anchor}\n    implementation '{dep}:{version}'")
    if gradle.read_text() != src:
        gradle.write_text(src)
    dest = app / "src/main/java/com/screwout/ads"
    dest.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(ROOT / "native/android/admob/AdMobBridge.java", dest / "AdMobBridge.java")
    shutil.copytree(ROOT / "native/android/res", android / "res", dirs_exist_ok=True)


if __name__ == "__main__":
    sync(Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "native/engine/android")
