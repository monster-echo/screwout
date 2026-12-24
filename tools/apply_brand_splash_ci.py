#!/usr/bin/env python3
"""Self-contained studio splash screen patcher for Screw Out: Sweet Jam."""
import base64
import glob
import json
import os
import re
import shutil
import sys
from typing import Dict, List

DEFAULT_TOTAL_TIME = {
    "ios": 0,
    "android": 600,
    "web-mobile": 800,
    "web-desktop": 800,
    "wechatgame": 600,
    "bytedance-mini-game": 600,
}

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


def hex_to_rgba_norm(hex_str: str) -> Dict[str, float]:
    h = hex_str.strip().lstrip("#")
    if len(h) == 3:
        h = "".join(c * 2 for c in h)
    r = int(h[0:2], 16) / 255.0
    g = int(h[2:4], 16) / 255.0
    b = int(h[4:6], 16) / 255.0
    return {"x": round(r, 4), "y": round(g, 4), "z": round(b, 4), "w": 1.0}


def infer_platform_from_path(rel_path: str) -> str:
    low = rel_path.replace("\\", "/").lower()
    for plat in ("ios", "android", "wechatgame", "bytedance-mini-game", "web-mobile", "web-desktop"):
        if f"/{plat}/" in f"/{low}" or low.startswith(f"{plat}/"):
            return plat
    return "web-mobile"


def patch_web_shells(root: str, bg_hex: str, title: str) -> List[str]:
    """Update web-mobile/web-desktop background color and <title> so there is no #333 flash."""
    patched: List[str] = []
    for build_dir in glob.glob(os.path.join(root, "build*")):
        if not os.path.isdir(build_dir) or os.path.basename(build_dir) == "build-templates":
            continue
        for sub in ("web-mobile", "web-desktop"):
            web_dir = os.path.join(build_dir, sub)
            if not os.path.isdir(web_dir):
                continue

            css_candidates = glob.glob(os.path.join(web_dir, "style.css")) + glob.glob(os.path.join(web_dir, "style.*.css"))
            for css_path in sorted(set(css_candidates)):
                with open(css_path, "r", encoding="utf-8") as f:
                    css = f.read()
                new_css = re.sub(
                    r"(background-color:\s*)#[0-9a-fA-F]{3,6}(\s*;)",
                    rf"\g<1>{bg_hex}\g<2>",
                    css,
                    count=1,
                )
                if new_css != css:
                    with open(css_path, "w", encoding="utf-8") as f:
                        f.write(new_css)
                    patched.append(os.path.relpath(css_path, root))

            html_path = os.path.join(web_dir, "index.html")
            if os.path.isfile(html_path):
                with open(html_path, "r", encoding="utf-8") as f:
                    html = f.read()
                new_html = re.sub(
                    r"<title>.*?</title>",
                    f"<title>{title}</title>",
                    html,
                    count=1,
                    flags=re.DOTALL,
                )
                if new_html != html:
                    with open(html_path, "w", encoding="utf-8") as f:
                        f.write(new_html)
                    patched.append(os.path.relpath(html_path, root))
    return patched


def main() -> int:
    root = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else os.getcwd())
    brand_path = os.path.join(root, "brand.json")
    bg_hex = "#FFF5F7"
    title = "Screw Out"
    display_ratio = 0.68
    custom_total_time: Dict[str, int] = {}

    if os.path.isfile(brand_path):
        try:
            with open(brand_path, "r", encoding="utf-8") as f:
                cfg = json.load(f)
            bg_hex = cfg.get("bgColor") or cfg.get("bg") or bg_hex
            title = cfg.get("title") or title
            display_ratio = float(cfg.get("displayRatio", display_ratio))
            if isinstance(cfg.get("totalTime"), dict):
                custom_total_time = cfg["totalTime"]
        except Exception:
            pass

    logo_path = os.path.join(root, "settings", "splash_logo.png")
    logo_b64 = ""
    if os.path.isfile(logo_path):
        with open(logo_path, "rb") as f:
            logo_b64 = "data:image/png;base64," + base64.b64encode(f.read()).decode("ascii")

    # Sync committed LaunchScreenBackground*.png -> native/engine/ios/
    dst_ios = os.path.join(root, "native", "engine", "ios")
    if os.path.isdir(dst_ios):
        for src_dir in (os.path.join(root, "settings", "launch"), os.path.join(root, "native", "ios")):
            if not os.path.isdir(src_dir):
                continue
            for fn in ("LaunchScreenBackground.png", "LaunchScreenBackgroundPortrait.png", "LaunchScreenBackgroundLandscape.png"):
                sp = os.path.join(src_dir, fn)
                if os.path.isfile(sp):
                    shutil.copy2(sp, os.path.join(dst_ios, fn))

        storyboard = os.path.join(root, "native", "ios", "LaunchScreen.storyboard")
        if os.path.isfile(storyboard) and os.path.isdir(os.path.join(dst_ios, "Base.lproj")):
            shutil.copy2(storyboard, os.path.join(dst_ios, "Base.lproj", "LaunchScreen.storyboard"))

    # Patch build*/**/settings*.json (skipping proj/, .app/, .xcarchive/, /intermediates/)
    bg_norm = hex_to_rgba_norm(bg_hex)
    candidates: List[str] = []
    for build_dir in glob.glob(os.path.join(root, "build*")):
        if not os.path.isdir(build_dir) or os.path.basename(build_dir) == "build-templates":
            continue
        for pat in ("settings.json", "settings.*.json"):
            for sp in glob.glob(os.path.join(build_dir, "**", pat), recursive=True):
                if should_skip_build_path(sp):
                    continue
                candidates.append(sp)

    for sp in sorted(set(candidates)):
        rel = os.path.relpath(sp, root).replace("\\", "/")
        try:
            with open(sp, "r", encoding="utf-8") as f:
                data = json.load(f)
        except Exception:
            continue
        if not isinstance(data, dict) or ("CocosEngine" not in data and "splashScreen" not in data):
            continue

        plat = infer_platform_from_path(rel)
        total_time = int(custom_total_time.get(plat, DEFAULT_TOTAL_TIME.get(plat, 600)))
        data["splashScreen"] = {
            "displayRatio": display_ratio,
            "totalTime": total_time,
            "watermarkLocation": "default",
            "autoFit": True,
            "logo": {"type": "none"} if total_time == 0 else (
                {"type": "custom", "base64": logo_b64} if logo_b64 else {"type": "none"}
            ),
            "background": {
                "type": "color",
                "color": bg_norm,
            },
        }
        with open(sp, "w", encoding="utf-8") as f:
            json.dump(data, f, separators=(",", ":"))
        print(f"  [ci-splash] {rel} (totalTime={total_time}, bg={bg_hex})")

    for rel in patch_web_shells(root, bg_hex, title):
        print(f"  [ci-web]    {rel}")

    return 0


if __name__ == "__main__":
    sys.exit(main())
