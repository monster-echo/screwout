#!/usr/bin/env python3
"""
Self-contained pre-release health check for Screw Out: Sweet Jam:
  1. brand.json configured
  2. Custom NORTHEND GAMES splash logo & LaunchScreen images present
  3. All built settings*.json use branded splashScreen (accepting iOS totalTime==0 & logo.type=='none')
  4. Runtime guards present (TransitionOverlay / SafeArea / EVENT_HIDE)

Usage:
  python3 tools/check_release.py [ProjectDir]
"""
import argparse
import glob
import json
import os
import sys

TOOLS_DIR = os.path.dirname(os.path.abspath(__file__))
DEFAULT_ROOT = os.path.dirname(TOOLS_DIR)

SKIP_PATH_FRAGMENTS = (
    "/proj/",
    "\\proj\\",
    ".app/",
    ".xcarchive/",
    "/intermediates/",
    "\\intermediates\\",
)


def should_skip_build_path(path_str: str) -> bool:
    norm = path_str.replace("\\", "/")
    return any(frag in norm for frag in SKIP_PATH_FRAGMENTS)


def infer_platform(rel_path: str) -> str:
    low = rel_path.replace("\\", "/").lower()
    for plat in ("ios", "android", "wechatgame", "bytedance-mini-game", "web-mobile", "web-desktop"):
        if f"/{plat}/" in f"/{low}" or low.startswith(f"{plat}/"):
            return plat
    return "web-mobile"


def check_project(project_dir: str) -> bool:
    root = os.path.abspath(project_dir)
    name = os.path.basename(root)

    has_brand = os.path.isfile(os.path.join(root, "brand.json"))
    has_splash_art = (
        os.path.isfile(os.path.join(root, "settings", "splash_logo.png"))
        and os.path.isfile(os.path.join(root, "settings", "launch", "LaunchScreenBackground.png"))
    )

    bad_builds = []
    checked_builds = 0
    for build_dir in glob.glob(os.path.join(root, "build*")):
        if not os.path.isdir(build_dir) or os.path.basename(build_dir) == "build-templates":
            continue
        for pat in ("settings.json", "settings.*.json"):
            for sp in glob.glob(os.path.join(build_dir, "**", pat), recursive=True):
                if should_skip_build_path(sp):
                    continue
                try:
                    with open(sp, encoding="utf-8") as f:
                        d = json.load(f)
                except Exception:
                    continue
                if not isinstance(d, dict) or ("CocosEngine" not in d and "splashScreen" not in d):
                    continue
                checked_builds += 1
                rel = os.path.relpath(sp, root)
                plat = infer_platform(rel)
                splash = d.get("splashScreen", {})
                total_time = splash.get("totalTime")
                logo_type = splash.get("logo", {}).get("type")

                if plat == "ios":
                    valid_ios = (total_time == 0 and logo_type == "none") or (logo_type == "custom")
                    if not valid_ios:
                        bad_builds.append(rel)
                else:
                    if logo_type != "custom":
                        bad_builds.append(rel)

    ts_files = glob.glob(os.path.join(root, "assets", "**", "*.ts"), recursive=True)
    corpus = ""
    for f in ts_files:
        try:
            with open(f, errors="ignore") as fp:
                corpus += fp.read() + "\n"
        except Exception:
            pass
    has_transition = "TransitionOverlay" in corpus
    has_safe_area = ("SafeArea" in corpus) or ("getSafeAreaRect" in corpus)
    has_lifecycle = "EVENT_HIDE" in corpus

    ok = lambda b: "OK" if b else "MISSING"
    build_str = f"OK ({checked_builds})" if not bad_builds else f"DEFAULT_SPLASH({len(bad_builds)})"
    print(
        f"{name:18s} | brand:{ok(has_brand):7s} | art:{ok(has_splash_art):7s} | "
        f"builds:{build_str:14s} | trans:{ok(has_transition):7s} | safe:{ok(has_safe_area):7s} | hide:{ok(has_lifecycle):7s}"
    )
    if bad_builds:
        for b in bad_builds:
            print(f"  [bad-splash] {b}", file=sys.stderr)
    return has_brand and has_splash_art and not bad_builds


def main() -> int:
    parser = argparse.ArgumentParser(description="Self-contained pre-release check for Screw Out.")
    parser.add_argument("project", nargs="?", default=DEFAULT_ROOT, help="Project directory")
    args = parser.parse_args()
    return 0 if check_project(args.project) else 1


if __name__ == "__main__":
    sys.exit(main())
