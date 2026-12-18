#!/usr/bin/env python3
"""Self-contained CI fallback for apply_brand_splash.py when ../shared is absent."""
import base64
import glob
import json
import os
import shutil
import sys

DEFAULT_TOTAL_TIME = {
    "ios": 0,
    "android": 600,
    "web-mobile": 800,
    "web-desktop": 800,
}


def hex_to_rgba_norm(hex_str: str):
    h = hex_str.lstrip("#")
    r = int(h[0:2], 16) / 255.0
    g = int(h[2:4], 16) / 255.0
    b = int(h[4:6], 16) / 255.0
    return {"x": round(r, 4), "y": round(g, 4), "z": round(b, 4), "w": 1}


def main():
    root = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else os.getcwd())
    brand_path = os.path.join(root, "brand.json")
    bg_hex = "#FFF5F7"
    if os.path.isfile(brand_path):
        try:
            cfg = json.load(open(brand_path, "r", encoding="utf-8"))
            bg_hex = cfg.get("bgColor") or cfg.get("bg") or bg_hex
        except Exception:
            pass

    logo_path = os.path.join(root, "settings", "splash_logo.png")
    logo_b64 = ""
    if os.path.isfile(logo_path):
        with open(logo_path, "rb") as f:
            logo_b64 = "data:image/png;base64," + base64.b64encode(f.read()).decode("ascii")

    # Sync committed native/ios LaunchScreenBackground*.png -> native/engine/ios/
    src_ios = os.path.join(root, "native", "ios")
    dst_ios = os.path.join(root, "native", "engine", "ios")
    if os.path.isdir(src_ios) and os.path.isdir(dst_ios):
        for fn in ("LaunchScreenBackground.png", "LaunchScreenBackgroundPortrait.png", "LaunchScreenBackgroundLandscape.png"):
            sp = os.path.join(src_ios, fn)
            if os.path.isfile(sp):
                shutil.copy2(sp, os.path.join(dst_ios, fn))

    # Patch build/**/src/settings.json
    bg_norm = hex_to_rgba_norm(bg_hex)
    for sp in sorted(glob.glob(os.path.join(root, "build", "**", "src", "settings.json"), recursive=True)):
        rel = os.path.relpath(sp, root).replace("\\", "/")
        plat = rel.split("/")[1] if len(rel.split("/")) > 1 else ""
        total_time = DEFAULT_TOTAL_TIME.get(plat, 600)
        try:
            data = json.load(open(sp, "r", encoding="utf-8"))
        except Exception:
            continue
        splash = data.setdefault("splashScreen", {})
        splash["totalTime"] = total_time
        splash["background"] = {"type": "color", "color": bg_norm}
        if total_time == 0:
            splash["logo"] = {"type": "none"}
        elif logo_b64:
            splash["logo"] = {"type": "custom", "base64": logo_b64}
        with open(sp, "w", encoding="utf-8") as f:
            json.dump(data, f, separators=(",", ":"))
        print(f"  [ci-splash] {rel} (totalTime={total_time}, bg={bg_hex})")


if __name__ == "__main__":
    main()
