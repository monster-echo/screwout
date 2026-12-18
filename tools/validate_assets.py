#!/usr/bin/env python3
"""
Validate all Screw Out: Sweet Jam Flow-generated atlases, 9-slice invariants,
backgrounds, fonts, brand icons/covers/promos, Android Adaptive Icon safe zone,
and PromoVideo_9x16.mp4 media stream health.
"""
import colorsys
import json
import plistlib
import subprocess
import sys
from pathlib import Path
from PIL import Image

ROOT = Path("/Users/echo/workspace/CocosGames/ScrewOut")
ATLAS_DIR = ROOT / "assets" / "resources" / "sprites" / "atlases"
CONFIG_DIR = ROOT / "assets" / "resources" / "config"
BG_DIR = ROOT / "assets" / "resources" / "sprites" / "backgrounds"
BOARDS_DIR = ROOT / "assets" / "resources" / "sprites" / "boards"
FONTS_DIR = ROOT / "assets" / "resources" / "fonts"
STORE_BRAND = ROOT / "store_assets" / "flow_brand"
STORE_IOS = ROOT / "store_assets" / "ios"
STORE_ANDROID = ROOT / "store_assets" / "android"
ANDROID_RES = ROOT / "native" / "android" / "res"

EXPECTED_UI_FRAMES = {
    "ui_panel_cream": (240, 240),
    "ui_panel_tint": (180, 180),
    "ui_ribbon_header": (220, 64),
    "ui_top_deck": (360, 120),
    "ui_wood_frame": (240, 240),
    "ui_toast_pill": (140, 52),
    "ui_banner_melt": (120, 52),
    "ui_dimmer_2x2": (4, 4),
    "ui_gallery_tile_done": (116, 116),
    "ui_gallery_tile_active": (116, 116),
    "ui_gallery_tile_locked": (116, 116),
    "btn_play_cta": (220, 80),
    "btn_pill_green": (120, 52),
    "btn_pill_pink": (120, 52),
    "btn_pill_orange": (120, 52),
    "btn_pill_teal": (120, 52),
    "btn_pill_purple": (120, 52),
    "btn_pill_muted": (120, 52),
    "btn_skill_card": (120, 120),
    "ui_level_pill": (120, 52),
    "ui_progress_track": (120, 26),
    "ui_progress_fill": (48, 26),
    "icon_settings": None,
    "icon_pause": None,
    "icon_close": None,
    "icon_gallery": None,
    "icon_skill_slot": None,
    "icon_skill_clear": None,
    "icon_skill_melt": None,
    "icon_lock_mystery": None,
    "icon_ad_badge": None,
    "icon_count_badge": None,
    "icon_check_complete": None,
    "icon_sound_on": None,
    "icon_sound_off": None,
    "icon_haptic_on": None,
    "icon_haptic_off": None,
}

EXPECTED_GAMEPLAY_FRAMES = (
    [f"screw_{i}" for i in range(11)]
    + ["screw_shaft", "hole_socket", "board_hole"]
    + [f"box_open_{i}" for i in range(11)]
    + [f"box_cover_{i}" for i in range(1, 11)]
    + ["box_locked", "crate_back", "crate_front", "fly_gold", "fx_sparkle", "fx_ring", "fx_crumb_0", "fx_crumb_1", "sprinkle"]
)


def fail(errors, msg):
    errors.append(msg)
    print(f"[FAIL] {msg}")


def check_atlas(errors, name: str, expected_names, min_render_map=None):
    png_p = ATLAS_DIR / f"{name}.png"
    plist_p = ATLAS_DIR / f"{name}.plist"
    man_p = CONFIG_DIR / f"{name}_manifest.json"
    for p in (png_p, plist_p, man_p, Path(f"{png_p}.meta"), Path(f"{plist_p}.meta"), Path(f"{man_p}.meta")):
        if not p.exists() or p.stat().st_size == 0:
            fail(errors, f"Missing or empty atlas file: {p}")
            return

    im = Image.open(png_p)
    if im.mode != "RGBA":
        fail(errors, f"{png_p} mode is {im.mode}, expected RGBA")
        return
    aw, ah = im.size
    if aw > 2048 or ah > 2048:
        fail(errors, f"{png_p} size {aw}x{ah} exceeds 2048x2048")

    man = json.loads(man_p.read_text(encoding="utf-8"))
    frames = man.get("frames", {})
    with open(plist_p, "rb") as f:
        plist = plistlib.load(f)
    pframes = plist.get("frames", {})

    for fname in expected_names:
        if fname not in frames:
            fail(errors, f"{name} manifest missing frame '{fname}'")
        if f"{fname}.png" not in pframes and fname not in pframes:
            fail(errors, f"{name}.plist missing frame '{fname}'")

    rects = []
    for fname, fd in frames.items():
        x, y, w, h = fd["x"], fd["y"], fd["w"], fd["h"]
        if x < 0 or y < 0 or x + w > aw or y + h > ah or w <= 0 or h <= 0:
            fail(errors, f"{name}:{fname} out of bounds rect ({x},{y},{w},{h}) in {aw}x{ah}")
            continue
        rects.append((fname, x, y, x + w, y + h))

        crop = im.crop((x, y, x + w, y + h))
        bbox = crop.getbbox()
        if not bbox:
            fail(errors, f"{name}:{fname} has empty alpha bounding box")
            continue

        if fname != "ui_dimmer_2x2":
            # Verify all 4 corners are transparent (alpha == 0) -> no opaque background residue
            corners = [
                crop.getpixel((0, 0))[3],
                crop.getpixel((w - 1, 0))[3],
                crop.getpixel((0, h - 1))[3],
                crop.getpixel((w - 1, h - 1))[3],
            ]
            if any(a != 0 for a in corners):
                fail(errors, f"{name}:{fname} has opaque corner alpha {corners} (background residue)")

            # Verify 1px safety border has no clipped non-transparent pixels
            top_a = any(crop.getpixel((px, 0))[3] > 0 for px in range(w))
            bot_a = any(crop.getpixel((px, h - 1))[3] > 0 for px in range(w))
            left_a = any(crop.getpixel((0, py))[3] > 0 for py in range(h))
            right_a = any(crop.getpixel((w - 1, py))[3] > 0 for py in range(h))
            if top_a or bot_a or left_a or right_a:
                fail(errors, f"{name}:{fname} clips against 1px frame border (T={top_a},B={bot_a},L={left_a},R={right_a})")

        bt, bb, bl, br = fd["borderTop"], fd["borderBottom"], fd["borderLeft"], fd["borderRight"]
        if bl + br >= w or bt + bb >= h:
            fail(errors, f"{name}:{fname} 9-slice borders ({bl}+{br}>={w} or {bt}+{bb}>={h}) overflow frame")
        if min_render_map and min_render_map.get(fname):
            mrw, mrh = min_render_map[fname]
            if bl + br >= mrw or bt + bb >= mrh:
                fail(errors, f"{name}:{fname} 9-slice borders exceed minRendered {mrw}x{mrh}")

    # Overlap check
    for i in range(len(rects)):
        n1, x1a, y1a, x1b, y1b = rects[i]
        for j in range(i + 1, len(rects)):
            n2, x2a, y2a, x2b, y2b = rects[j]
            if x1a < x2b and x1b > x2a and y1a < y2b and y1b > y2a:
                fail(errors, f"{name} frame overlap between '{n1}' and '{n2}'")

    print(f"[OK] {name}: {aw}x{ah}, {len(frames)} frames validated")

    if name == "ui_sheet":
        # Verify ui_progress_track solid interior
        fd = frames["ui_progress_track"]
        crop = im.crop((fd["x"], fd["y"], fd["x"] + fd["w"], fd["y"] + fd["h"]))
        cw, ch = crop.size
        solid_cnt = 0
        tot_cnt = 0
        for yy in range(int(ch * 0.35), int(ch * 0.65)):
            for xx in range(int(cw * 0.15), int(cw * 0.85)):
                tot_cnt += 1
                if crop.getpixel((xx, yy))[3] >= 240:
                    solid_cnt += 1
        ratio = solid_cnt / max(1, tot_cnt)
        if ratio < 0.95:
            fail(errors, f"ui_progress_track interior opacity ratio {ratio:.2%} < 95%")
        else:
            print(f"[OK] ui_progress_track interior opacity: {ratio:.1%}")

    if name == "gameplay_sheet":
        # Verify crate_front upper-interior is transparent and lower front lip is solid
        fd = frames["crate_front"]
        crop = im.crop((fd["x"], fd["y"], fd["x"] + fd["w"], fd["y"] + fd["h"]))
        cw, ch = crop.size
        up_opaque = up_tot = 0
        for yy in range(int(ch * 0.25), int(ch * 0.45) + 1):
            for xx in range(int(cw * 0.35), int(cw * 0.65) + 1):
                up_tot += 1
                if crop.getpixel((xx, yy))[3] >= 32:
                    up_opaque += 1
        up_ratio = up_opaque / max(1, up_tot)
        lo_opaque = lo_tot = 0
        for yy in range(int(ch * 0.60), int(ch * 0.80)):
            for xx in range(int(cw * 0.30), int(cw * 0.70)):
                lo_tot += 1
                if crop.getpixel((xx, yy))[3] >= 220:
                    lo_opaque += 1
        lo_ratio = lo_opaque / max(1, lo_tot)
        if up_ratio >= 0.05:
            fail(errors, f"crate_front upper-interior opaque ratio {up_ratio:.2%} >= 5% (occludes screws)")
        elif lo_ratio < 0.90:
            fail(errors, f"crate_front lower front-lip opaque ratio {lo_ratio:.2%} < 90%")
        else:
            print(f"[OK] crate_front cutout: upper_opaque={up_ratio:.1%}, lower_rim_opaque={lo_ratio:.1%}")

        # Verify color 3 (Apple-Mint Green) vs color 8 (Mint-Teal Cyan) hue separation
        def mean_sat_hue(key):
            f_ = frames[key]
            c_ = im.crop((f_["x"], f_["y"], f_["x"] + f_["w"], f_["y"] + f_["h"]))
            hs = []
            for px in c_.tobytes()[i:i+4] if False else []:
                pass
            raw_b = c_.tobytes()
            for ii in range(0, len(raw_b), 4):
                if raw_b[ii + 3] > 200:
                    h_, s_, v_ = colorsys.rgb_to_hsv(raw_b[ii] / 255.0, raw_b[ii + 1] / 255.0, raw_b[ii + 2] / 255.0)
                    if s_ > 0.30 and v_ > 0.30:
                        hs.append(h_ * 360.0)
            return sum(hs) / max(1, len(hs))

        for prefix in ("box_open", "box_cover"):
            h3 = mean_sat_hue(f"{prefix}_3")
            h8 = mean_sat_hue(f"{prefix}_8")
            if abs(h8 - h3) < 40.0:
                fail(errors, f"{prefix}_3 ({h3:.1f} deg) too close to {prefix}_8 ({h8:.1f} deg)")
            else:
                print(f"[OK] {prefix}_3 ({h3:.1f} deg) vs {prefix}_8 ({h8:.1f} deg) separation = {abs(h8 - h3):.1f} deg")


def check_img(errors, p: Path, exp_size, exp_mode=None):
    if not p.exists() or p.stat().st_size == 0:
        fail(errors, f"Missing or empty image: {p}")
        return None
    im = Image.open(p)
    if exp_size and im.size != exp_size:
        fail(errors, f"{p} size {im.size} != expected {exp_size}")
    if exp_mode and im.mode != exp_mode:
        fail(errors, f"{p} mode {im.mode} != expected {exp_mode}")
    print(f"[OK] {p.relative_to(ROOT)}: {im.size} {im.mode} ({p.stat().st_size} bytes)")
    return im


def main():
    errors = []
    check_atlas(errors, "ui_sheet", EXPECTED_UI_FRAMES.keys(), EXPECTED_UI_FRAMES)
    check_atlas(errors, "gameplay_sheet", EXPECTED_GAMEPLAY_FRAMES)

    # Backgrounds & board atlas & font
    check_img(errors, BG_DIR / "bg_menu_patisserie.jpg", (1080, 1920), "RGB")
    check_img(errors, BG_DIR / "bg_game_patisserie.jpg", (1080, 1920), "RGB")
    check_img(errors, BG_DIR / "logo_screw_out.png", (980, 746), "RGBA")
    for p in (
        BG_DIR / "bg_menu_patisserie.jpg.meta",
        BG_DIR / "bg_game_patisserie.jpg.meta",
        BG_DIR / "logo_screw_out.png.meta",
        BOARDS_DIR / "boards-atlas.pac",
        BOARDS_DIR / "boards-atlas.pac.meta",
        FONTS_DIR / "candy_round.ttf",
        FONTS_DIR / "candy_round.ttf.meta",
    ):
        if not p.exists():
            fail(errors, f"Missing resource/meta: {p}")

    # Brand Logo, Icons, Covers, Promos
    logo_m = STORE_BRAND / "logo" / "logo_master_rgba.png"
    im_logo = check_img(errors, logo_m, None, "RGBA")
    if im_logo and im_logo.width < 1400:
        fail(errors, f"{logo_m} width {im_logo.width} < 1400")
    check_img(errors, ROOT / "store_assets" / "Logo_ScrewOut_SweetJam.png", (900, 300), "RGBA")

    check_img(errors, STORE_BRAND / "icons" / "AppIcon_1024x1024.png", (1024, 1024), "RGB")
    check_img(errors, STORE_IOS / "AppIcon_1024x1024.png", (1024, 1024), "RGB")
    check_img(errors, STORE_BRAND / "icons" / "PlayIcon_512x512.png", (512, 512), "RGB")
    check_img(errors, STORE_ANDROID / "PlayIcon_512x512.png", (512, 512), "RGB")

    fg = check_img(errors, STORE_BRAND / "icons" / "AdaptiveIcon_fg_432.png", (432, 432), "RGBA")
    check_img(errors, STORE_ANDROID / "AdaptiveIcon_fg_432.png", (432, 432), "RGBA")
    check_img(errors, STORE_BRAND / "icons" / "AdaptiveIcon_bg_432.png", (432, 432), "RGB")
    check_img(errors, STORE_ANDROID / "AdaptiveIcon_bg_432.png", (432, 432), "RGB")
    if fg:
        bbox = fg.getbbox()
        if not bbox:
            fail(errors, "AdaptiveIcon_fg_432.png has empty bbox")
        else:
            bx0, by0, bx1, by1 = bbox
            bw, bh = bx1 - bx0, by1 - by0
            ratio_w, ratio_h = bw / 432.0, bh / 432.0
            if bx0 < 70 or by0 < 70 or bx1 > 362 or by1 > 362 or max(ratio_w, ratio_h) > 0.67 or max(ratio_w, ratio_h) < 0.55:
                fail(errors, f"AdaptiveIcon_fg_432.png bbox {bbox} ({ratio_w:.2%}, {ratio_h:.2%}) outside 58%-66% safe zone")
            else:
                print(f"[OK] AdaptiveIcon safe zone: bbox={bbox} ({ratio_w:.1%} x {ratio_h:.1%})")

    for rp in (
        ANDROID_RES / "mipmap-anydpi-v26" / "ic_launcher.xml",
        ANDROID_RES / "mipmap-anydpi-v26" / "ic_launcher_round.xml",
        ANDROID_RES / "values" / "ic_launcher_background.xml",
        ANDROID_RES / "mipmap-xxxhdpi" / "ic_launcher_foreground.png",
    ):
        if not rp.exists() or rp.stat().st_size == 0:
            fail(errors, f"Missing Android Adaptive Icon res: {rp}")

    check_img(errors, STORE_BRAND / "covers" / "FeatureGraphic_1024x500.png", (1024, 500), "RGB")
    check_img(errors, STORE_ANDROID / "FeatureGraphic_1024x500.png", (1024, 500), "RGB")
    check_img(errors, STORE_BRAND / "covers" / "Cover_16x9_1920x1080.png", (1920, 1080), "RGB")
    check_img(errors, STORE_BRAND / "covers" / "Cover_9x16_1080x1920.png", (1080, 1920), "RGB")
    check_img(errors, STORE_BRAND / "covers" / "Cover_1x1_1080x1080.png", (1080, 1080), "RGB")
    check_img(errors, STORE_BRAND / "promo" / "Promo_Portrait_1080x1920.png", (1080, 1920), "RGB")
    check_img(errors, STORE_BRAND / "promo" / "Promo_Landscape_1920x1080.png", (1920, 1080), "RGB")
    check_img(errors, STORE_BRAND / "promo" / "Promo_Square_1080x1080.png", (1080, 1080), "RGB")

    # Promo Video ffprobe + ffmpeg decode check
    vid = STORE_BRAND / "video" / "PromoVideo_9x16.mp4"
    if not vid.exists() or vid.stat().st_size == 0:
        fail(errors, f"Missing or empty promo video: {vid}")
    else:
        probe = subprocess.run([
            "ffprobe", "-v", "error", "-select_streams", "v:0",
            "-show_entries", "stream=codec_name,width,height,nb_frames",
            "-show_entries", "format=duration", "-of", "json", str(vid)
        ], capture_output=True, text=True)
        if probe.returncode != 0:
            fail(errors, f"ffprobe failed on {vid}: {probe.stderr}")
        else:
            info = json.loads(probe.stdout)
            stream = (info.get("streams") or [{}])[0]
            dur = float((info.get("format") or {}).get("duration", 0))
            nb_frames = int(stream.get("nb_frames") or 0)
            w, h = int(stream.get("width") or 0), int(stream.get("height") or 0)
            if nb_frames <= 0 or dur < 4.0 or h <= w:
                fail(errors, f"Invalid promo video metrics: {w}x{h}, frames={nb_frames}, dur={dur:.2f}s")
            else:
                dec = subprocess.run(["ffmpeg", "-v", "error", "-i", str(vid), "-f", "null", "-"], capture_output=True, text=True)
                if dec.returncode != 0 or dec.stderr.strip():
                    fail(errors, f"ffmpeg decode check failed: {dec.stderr}")
                else:
                    print(f"[OK] {vid.relative_to(ROOT)}: {stream.get('codec_name')} {w}x{h}, {nb_frames} frames, {dur:.2f}s")

    if errors:
        print(f"\nVALIDATION FAILED: {len(errors)} error(s)")
        sys.exit(1)
    print("\nALL_ASSETS_VALIDATED_OK")


if __name__ == "__main__":
    main()
