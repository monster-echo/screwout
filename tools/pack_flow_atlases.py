#!/usr/bin/env python3
"""
Extract Flow-generated UI, Gameplay, Background, Logo, Icon, Cover, and Promo assets,
clean alpha & bleed transparent RGB, pack ui_sheet & gameplay_sheet atlases (.png + .plist +
config/*_manifest.json + Cocos 3.8.6 .meta files), and sync Store/Android Adaptive Icon assets.
"""
import colorsys
import glob
import json
import math
import os
import plistlib
import shutil
import subprocess
import uuid
from collections import deque
from pathlib import Path
from PIL import Image, ImageChops, ImageDraw, ImageEnhance, ImageFilter

ROOT = Path("/Users/echo/workspace/CocosGames/ScrewOut")
RAW = ROOT / "art_src" / "flow_raw"
ATLAS_DIR = ROOT / "assets" / "resources" / "sprites" / "atlases"
CONFIG_DIR = ROOT / "assets" / "resources" / "config"
BG_DIR = ROOT / "assets" / "resources" / "sprites" / "backgrounds"
BOARDS_DIR = ROOT / "assets" / "resources" / "sprites" / "boards"
LEVELS_DIR = ROOT / "assets" / "resources" / "levels"
STORE_BRAND = ROOT / "store_assets" / "flow_brand"
STORE_IOS = ROOT / "store_assets" / "ios"
STORE_ANDROID = ROOT / "store_assets" / "android"
ANDROID_RES = ROOT / "native" / "android" / "res"

UUID_NS = uuid.UUID("7f3c91e0-4c22-4a8e-9b11-5a72d019f400")


def det_uuid(name: str) -> str:
    return str(uuid.uuid5(UUID_NS, name))


def color_dist(c1, c2) -> float:
    dr = c1[0] - c2[0]
    dg = c1[1] - c2[1]
    db = c1[2] - c2[2]
    return math.sqrt(dr * dr + dg * dg + db * db)


def sample_border_bg(rgb_bytes: bytes, w: int, h: int, margin: int = 6):
    rs, gs, bs = [], [], []
    for x in range(0, w, 2):
        for y in (list(range(0, min(margin, h))) + list(range(max(0, h - margin), h))):
            i = (y * w + x) * 3
            rs.append(rgb_bytes[i])
            gs.append(rgb_bytes[i + 1])
            bs.append(rgb_bytes[i + 2])
    for y in range(0, h, 2):
        for x in (list(range(0, min(margin, w))) + list(range(max(0, w - margin), w))):
            i = (y * w + x) * 3
            rs.append(rgb_bytes[i])
            gs.append(rgb_bytes[i + 1])
            bs.append(rgb_bytes[i + 2])
    rs.sort(); gs.sort(); bs.sort()
    mid = len(rs) // 2
    return (rs[mid], gs[mid], bs[mid])


def extract_clean_rgba(
    img: Image.Image,
    crop_box=None,
    tol_bg: float = 34.0,
    check_holes: bool = False,
    tol_hole: float = 22.0,
    min_hole_px: int = 24,
    min_comp_px: int = 28,
    erode_fringe: bool = True,
    fill_interior: bool = False,
    auto_crop: bool = True,
    keep_largest_comp: bool = False,
) -> Image.Image:
    if crop_box is not None:
        cell = img.crop(crop_box).convert("RGB")
    else:
        cell = img.convert("RGB")
    w, h = cell.size
    rgb = cell.tobytes()
    bg = sample_border_bg(rgb, w, h)
    br, bgg, bb = bg

    visited = bytearray(w * h)
    q = deque()

    def try_seed(x: int, y: int, tol: float):
        idx = y * w + x
        if visited[idx]:
            return
        i3 = idx * 3
        dr = rgb[i3] - br
        dg = rgb[i3 + 1] - bgg
        db = rgb[i3 + 2] - bb
        if dr * dr + dg * dg + db * db <= tol * tol:
            visited[idx] = 1
            q.append(idx)

    for x in range(w):
        try_seed(x, 0, tol_bg)
        try_seed(x, h - 1, tol_bg)
    for y in range(h):
        try_seed(0, y, tol_bg)
        try_seed(w - 1, y, tol_bg)

    tol_sq = tol_bg * tol_bg
    while q:
        idx = q.popleft()
        x = idx % w
        y = idx // w
        if x > 0:
            n = idx - 1
            if not visited[n]:
                i3 = n * 3
                dr = rgb[i3] - br; dg = rgb[i3 + 1] - bgg; db = rgb[i3 + 2] - bb
                if dr * dr + dg * dg + db * db <= tol_sq:
                    visited[n] = 1; q.append(n)
        if x + 1 < w:
            n = idx + 1
            if not visited[n]:
                i3 = n * 3
                dr = rgb[i3] - br; dg = rgb[i3 + 1] - bgg; db = rgb[i3 + 2] - bb
                if dr * dr + dg * dg + db * db <= tol_sq:
                    visited[n] = 1; q.append(n)
        if y > 0:
            n = idx - w
            if not visited[n]:
                i3 = n * 3
                dr = rgb[i3] - br; dg = rgb[i3 + 1] - bgg; db = rgb[i3 + 2] - bb
                if dr * dr + dg * dg + db * db <= tol_sq:
                    visited[n] = 1; q.append(n)
        if y + 1 < h:
            n = idx + w
            if not visited[n]:
                i3 = n * 3
                dr = rgb[i3] - br; dg = rgb[i3 + 1] - bgg; db = rgb[i3 + 2] - bb
                if dr * dr + dg * dg + db * db <= tol_sq:
                    visited[n] = 1; q.append(n)

    if check_holes:
        hole_sq = tol_hole * tol_hole
        for idx in range(w * h):
            if visited[idx]:
                continue
            i3 = idx * 3
            dr = rgb[i3] - br; dg = rgb[i3 + 1] - bgg; db = rgb[i3 + 2] - bb
            if dr * dr + dg * dg + db * db <= hole_sq:
                # Flood this pocket and verify it's >= 24 px so specular highlights aren't punched
                pocket = [idx]
                visited[idx] = 2
                pq = deque([idx])
                while pq:
                    p = pq.popleft()
                    px = p % w; py = p // w
                    for nb in (
                        (p - 1 if px > 0 else -1),
                        (p + 1 if px + 1 < w else -1),
                        (p - w if py > 0 else -1),
                        (p + w if py + 1 < h else -1),
                    ):
                        if nb >= 0 and not visited[nb]:
                            j3 = nb * 3
                            hdr = rgb[j3] - br; hdg = rgb[j3 + 1] - bgg; hdb = rgb[j3 + 2] - bb
                            if hdr * hdr + hdg * hdg + hdb * hdb <= hole_sq:
                                visited[nb] = 2
                                pq.append(nb)
                                pocket.append(nb)
                if len(pocket) >= min_hole_px:
                    for p in pocket:
                        visited[p] = 1
                else:
                    for p in pocket:
                        visited[p] = 0

    # Build RGBA buffer with soft edge alpha + color decontamination
    rgba = bytearray(w * h * 4)
    low_d = tol_bg * 0.65
    high_d = tol_bg * 1.45

    for idx in range(w * h):
        i3 = idx * 3
        i4 = idx * 4
        r, g, b = rgb[i3], rgb[i3 + 1], rgb[i3 + 2]
        if visited[idx]:
            rgba[i4] = r; rgba[i4 + 1] = g; rgba[i4 + 2] = b; rgba[i4 + 3] = 0
            continue

        # Check if adjacent to background mask for edge AA/decontamination
        x = idx % w; y = idx // w
        near_bg = (
            (x > 0 and visited[idx - 1])
            or (x + 1 < w and visited[idx + 1])
            or (y > 0 and visited[idx - w])
            or (y + 1 < h and visited[idx + w])
        )
        if near_bg and erode_fringe:
            d = math.sqrt((r - br) ** 2 + (g - bgg) ** 2 + (b - bb) ** 2)
            if d < high_d:
                t = max(0.0, min(1.0, (d - low_d) / max(1.0, high_d - low_d)))
                a = int(round(t * 255))
                if a < 16:
                    rgba[i4] = r; rgba[i4 + 1] = g; rgba[i4 + 2] = b; rgba[i4 + 3] = 0
                    continue
                af = max(0.2, a / 255.0)
                dr = max(0, min(255, int(round((r - (1.0 - af) * br) / af))))
                dg = max(0, min(255, int(round((g - (1.0 - af) * bgg) / af))))
                db = max(0, min(255, int(round((b - (1.0 - af) * bb) / af))))
                rgba[i4] = dr; rgba[i4 + 1] = dg; rgba[i4 + 2] = db; rgba[i4 + 3] = a
                continue

        rgba[i4] = r; rgba[i4 + 1] = g; rgba[i4 + 2] = b; rgba[i4 + 3] = 255

    # Enforce fill_interior and alpha < 16 -> 0 BEFORE speckle/largest-component filtering
    for idx in range(w * h):
        if fill_interior and not visited[idx]:
            rgba[idx * 4 + 3] = 255
        elif rgba[idx * 4 + 3] < 16:
            rgba[idx * 4 + 3] = 0

    # Remove tiny isolated foreground speckles without breaking mid-BFS
    seen = bytearray(w * h)
    comps = []
    for idx in range(w * h):
        if rgba[idx * 4 + 3] == 0 or seen[idx]:
            continue
        comp = [idx]
        seen[idx] = 1
        cq = deque([idx])
        while cq:
            p = cq.popleft()
            px = p % w; py = p // w
            for nb in (
                (p - 1 if px > 0 else -1),
                (p + 1 if px + 1 < w else -1),
                (p - w if py > 0 else -1),
                (p + w if py + 1 < h else -1),
            ):
                if nb >= 0 and not seen[nb] and rgba[nb * 4 + 3] > 0:
                    seen[nb] = 1
                    cq.append(nb)
                    comp.append(nb)
        comps.append(comp)
    if keep_largest_comp and len(comps) > 1:
        comps.sort(key=len, reverse=True)
        for comp in comps[1:]:
            for p in comp:
                rgba[p * 4 + 3] = 0
    else:
        for comp in comps:
            if len(comp) <= min_comp_px:
                for p in comp:
                    rgba[p * 4 + 3] = 0

    # 4-pass RGB color bleeding into transparent border pixels
    rgba = bleed_transparent_rgb(rgba, w, h, passes=4)
    out = Image.frombytes("RGBA", (w, h), bytes(rgba))
    if auto_crop:
        bbox = out.getbbox()
        if bbox:
            out = out.crop(bbox)
    return out


def bleed_transparent_rgb(rgba: bytearray, w: int, h: int, passes: int = 4) -> bytearray:
    cur = bytearray(rgba)
    has_color = bytearray(1 if cur[i * 4 + 3] > 0 else 0 for i in range(w * h))
    for _ in range(passes):
        nxt = bytearray(cur)
        nxt_has = bytearray(has_color)
        for y in range(h):
            row = y * w
            for x in range(w):
                idx = row + x
                if has_color[idx]:
                    continue
                sr = sg = sb = cnt = 0
                for dy in (-1, 0, 1):
                    ny = y + dy
                    if ny < 0 or ny >= h:
                        continue
                    nrow = ny * w
                    for dx in (-1, 0, 1):
                        if dx == 0 and dy == 0:
                            continue
                        nx = x + dx
                        if 0 <= nx < w:
                            nidx = nrow + nx
                            if has_color[nidx]:
                                i4 = nidx * 4
                                sr += cur[i4]; sg += cur[i4 + 1]; sb += cur[i4 + 2]
                                cnt += 1
                if cnt > 0:
                    i4 = idx * 4
                    nxt[i4] = sr // cnt
                    nxt[i4 + 1] = sg // cnt
                    nxt[i4 + 2] = sb // cnt
                    nxt_has[idx] = 1
        cur = nxt
        has_color = nxt_has
    return cur


def despeckle_rgba_buf(buf: bytearray, w: int, h: int, min_comp_px: int = 16, alpha_thresh: int = 20):
    for i in range(w * h):
        if buf[i * 4 + 3] < alpha_thresh:
            buf[i * 4 + 3] = 0
    if min_comp_px <= 0:
        return
    seen = bytearray(w * h)
    for idx in range(w * h):
        if buf[idx * 4 + 3] == 0 or seen[idx]:
            continue
        comp = [idx]
        seen[idx] = 1
        cq = deque([idx])
        while cq:
            p = cq.popleft()
            px = p % w
            py = p // w
            for nb in (
                (p - 1 if px > 0 else -1),
                (p + 1 if px + 1 < w else -1),
                (p - w if py > 0 else -1),
                (p + w if py + 1 < h else -1),
            ):
                if nb >= 0 and not seen[nb] and buf[nb * 4 + 3] > 0:
                    seen[nb] = 1
                    cq.append(nb)
                    comp.append(nb)
        if len(comp) <= min_comp_px:
            for p in comp:
                buf[p * 4 + 3] = 0


def fit_to_box(im: Image.Image, tw: int, th: int, pad: int = 2, stretch: bool = False, min_comp_px: int = 16) -> Image.Image:
    inner_w = max(1, tw - pad * 2)
    inner_h = max(1, th - pad * 2)
    if stretch:
        resized = im.resize((inner_w, inner_h), Image.Resampling.LANCZOS)
        rw, rh = inner_w, inner_h
    else:
        scale = min(inner_w / im.width, inner_h / im.height)
        rw = max(1, int(round(im.width * scale)))
        rh = max(1, int(round(im.height * scale)))
        resized = im.resize((rw, rh), Image.Resampling.LANCZOS)
    canvas = Image.new("RGBA", (tw, th), (0, 0, 0, 0))
    ox = (tw - rw) // 2
    oy = (th - rh) // 2
    canvas.paste(resized, (ox, oy))
    buf = bytearray(canvas.tobytes())
    despeckle_rgba_buf(buf, tw, th, min_comp_px=min_comp_px, alpha_thresh=20)
    # Bleed after resize+despeckle so bilinear sampling in-engine is clean
    buf = bleed_transparent_rgb(buf, tw, th, passes=3)
    return Image.frombytes("RGBA", (tw, th), bytes(buf))


def clamp_byte(v: float, lo: int = 0, hi: int = 255) -> int:
    return max(lo, min(hi, int(round(v))))


GUMMY_SCREW_SPECS = {
    # (target_h_deg, sat_target, v_slot, v_dome, subsurf_amt)
    0:  (215.0, 0.04, 0.64, 0.96, 0.04),  # Pearl Neutral / Crystal Sugar
    1:  (356.0, 0.92, 0.48, 0.92, 0.10),  # Cherry Gummy Red
    2:  (47.0,  0.94, 0.56, 0.96, 0.08),  # Lemon-Honey Candy Yellow
    3:  (126.0, 0.88, 0.48, 0.91, 0.10),  # Apple-Mint Candy Green
    4:  (216.0, 0.88, 0.48, 0.92, 0.10),  # Blueberry Soda Blue
    5:  (275.0, 0.84, 0.46, 0.90, 0.10),  # Grape Gummy Purple
    6:  (25.0,  0.94, 0.52, 0.95, 0.08),  # Tangerine Candy Orange
    7:  (328.0, 0.74, 0.54, 0.95, 0.10),  # Strawberry Bubblegum Pink
    8:  (176.0, 0.86, 0.48, 0.92, 0.10),  # Mint-Teal Gummy Cyan
    9:  (38.0,  0.14, 0.64, 0.97, 0.05),  # Vanilla Cream Pearl
    10: (22.0,  0.66, 0.22, 0.58, 0.12),  # Rich Glossy Cocoa Chocolate
}


def upgrade_gummy_screw(extracted: Image.Image, color_id: int) -> Image.Image:
    """Transform extracted screw cap into a vivid, jewel-like 3D glossy gummy candy cap with crisp '+' slot."""
    side = max(extracted.width, extracted.height)
    sq = Image.new("RGBA", (side, side), (0, 0, 0, 0))
    sq.paste(extracted, ((side - extracted.width) // 2, (side - extracted.height) // 2), extracted)
    w, h = sq.size
    buf = bytearray(sq.tobytes())
    th_deg, sat_t, v_slot, v_dome, sub_amt = GUMMY_SCREW_SPECS[color_id]
    th = th_deg / 360.0

    # Measure luminance percentiles of this screw so '+' slot contrast stays crisp on every hue
    lums = []
    for idx in range(w * h):
        i4 = idx * 4
        if buf[i4 + 3] > 200:
            lums.append((0.299 * buf[i4] + 0.587 * buf[i4 + 1] + 0.114 * buf[i4 + 2]) / 255.0)
    lums.sort()
    n_l = len(lums)
    y_low = lums[max(0, int(n_l * 0.02))]
    y_mid = lums[max(0, int(n_l * 0.55))]
    y_high = lums[min(n_l - 1, int(n_l * 0.96))]

    cx = (w - 1) * 0.5
    cy = (h - 1) * 0.5
    R = side * 0.49

    for y in range(h):
        dy = (y - cy) / R
        row = y * w
        for x in range(w):
            i4 = (row + x) * 4
            a = buf[i4 + 3]
            if a == 0:
                continue
            dx = (x - cx) / R
            r_norm = math.sqrt(dx * dx + dy * dy)
            if r_norm >= 1.0:
                buf[i4 + 3] = 0
                continue
            if r_norm > 0.96:
                aa = clamp_byte((1.0 - r_norm) / 0.04 * 255.0)
                a = min(a, aa)
                buf[i4 + 3] = a
                if a == 0:
                    continue

            rf, gf, bf = buf[i4] / 255.0, buf[i4 + 1] / 255.0, buf[i4 + 2] / 255.0
            hh, ss, vv = colorsys.rgb_to_hsv(rf, gf, bf)
            lum = 0.299 * rf + 0.587 * gf + 0.114 * bf

            # Normalized 3D height from perceived luminance (0 = deep '+' floor, 0.55 = dome, 1 = highlight)
            if lum <= y_mid:
                t_dome = max(0.0, min(1.0, (lum - y_low) / max(0.04, y_mid - y_low)))
                v_base = v_slot + (v_dome - v_slot) * (t_dome ** 0.85)
                spec_blend = 0.0
            else:
                t_hi = max(0.0, min(1.0, (lum - y_mid) / max(0.05, y_high - y_mid)))
                v_base = v_dome + (1.0 - v_dome) * (t_hi ** 0.9)
                # Natural specular desaturation near peak highlights
                spec_blend = max(0.0, (t_hi - 0.35) / 0.65) ** 1.3 * 0.72

            in_cross = (abs(dx) < 0.54 and abs(dy) < 0.17) or (abs(dy) < 0.54 and abs(dx) < 0.17)
            subsurf = 0.0
            if not (in_cross and lum < y_mid * 0.98):
                subsurf = max(0.0, dx * 0.36 + dy * 0.52 + 0.12) * min(1.0, r_norm * 1.1) * sub_amt

            # Crisp 3D glossy curved specular arc on upper-left dome + pinpoint sparkle
            ang = math.atan2(dy, dx)
            arc_r = math.exp(-((r_norm - 0.68) / 0.075) ** 2)
            arc_a = math.exp(-(((ang + 2.32) + math.pi) % (2 * math.pi) - math.pi) ** 2 / 0.14)
            dot_spec = math.exp(-(((dx + 0.52) / 0.055) ** 2 + ((dy + 0.22) / 0.055) ** 2))
            gloss = min(1.0, (arc_r * arc_a * 0.75 + dot_spec * 0.60) * (0.30 if in_cross else 1.0))

            rim_dark = max(0.0, (r_norm - 0.91) / 0.08) * 0.14

            if color_id == 0:
                v_final = max(0.0, min(1.0, v_base * (1.0 - rim_dark) + subsurf * 0.4))
                s_final = max(0.02, (1.0 - v_final) * 0.10) * (1.0 - spec_blend)
                nr, ng, nb = colorsys.hsv_to_rgb(th, s_final, v_final)
            elif color_id == 9:
                v_final = max(0.0, min(1.0, v_base * (1.0 - rim_dark * 0.7) + subsurf * 0.3))
                s_final = max(0.04, min(0.38, (1.0 - v_final) * 0.52 + 0.06)) * (1.0 - spec_blend)
                nr, ng, nb = colorsys.hsv_to_rgb(th, s_final, v_final)
            elif color_id == 10:
                v_final = max(0.0, min(1.0, v_base * (1.0 - rim_dark) + subsurf))
                s_final = sat_t * (1.0 - spec_blend * 0.75)
                nr, ng, nb = colorsys.hsv_to_rgb(th, s_final, v_final)
            else:
                v_final = max(0.0, min(1.0, v_base * (1.0 - rim_dark) + subsurf))
                # Deeper saturation inside '+' recess, crisp white desaturation on peak highlights
                s_final = min(1.0, sat_t * (1.06 if lum < y_mid else 1.0)) * (1.0 - spec_blend)
                nr, ng, nb = colorsys.hsv_to_rgb(th, s_final, v_final)

            nr = nr * (1.0 - gloss) + 1.0 * gloss
            ng = ng * (1.0 - gloss) + 1.0 * gloss
            nb = nb * (1.0 - gloss) + 1.0 * gloss

            buf[i4] = clamp_byte(nr * 255)
            buf[i4 + 1] = clamp_byte(ng * 255)
            buf[i4 + 2] = clamp_byte(nb * 255)

    buf = bleed_transparent_rgb(buf, w, h, passes=4)
    return Image.frombytes("RGBA", (w, h), bytes(buf))


def upgrade_candy_screw_shaft(extracted: Image.Image) -> Image.Image:
    """Convert cool-gray metallic shaft into bright neutral-white glossy candy shaft for clean tinting."""
    w, h = extracted.size
    buf = bytearray(extracted.tobytes())
    for i in range(w * h):
        i4 = i * 4
        if buf[i4 + 3] == 0:
            continue
        r, g, b = buf[i4], buf[i4 + 1], buf[i4 + 2]
        lum = 0.299 * r + 0.587 * g + 0.114 * b
        # Remap [110..250] -> bright [175..255] neutral white so Sprite.color tint stays vivid
        t = max(0.0, min(1.0, (lum - 110.0) / 140.0))
        nl = clamp_byte(175.0 + (t ** 0.72) * 80.0, 168, 255)
        buf[i4] = nl
        buf[i4 + 1] = nl
        buf[i4 + 2] = nl
    buf = bleed_transparent_rgb(buf, w, h, passes=3)
    return Image.frombytes("RGBA", (w, h), bytes(buf))


def draw_cookie_socket_hole(size: int = 68) -> Image.Image:
    """4x-supersampled deep baked-cookie recessed screw hole with soft feathered bevel lip."""
    S = size * 4
    im = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    px = im.load()
    cx = cy = (S - 1) * 0.5
    R = S * 0.47

    for y in range(S):
        dy = (y - cy) / R
        for x in range(S):
            dx = (x - cx) / R
            r = math.sqrt(dx * dx + dy * dy)
            if r > 1.02:
                continue
            if r <= 0.72:
                # Deep recessed baked-caramel cavity with upper-left cast shadow & lower-right bounce
                t = r / 0.72
                shadow = max(0.0, (-dx * 0.55 - dy * 0.70 + 0.35)) * (0.45 + 0.55 * (t ** 1.4))
                bounce = max(0.0, (dx * 0.50 + dy * 0.60)) * (t ** 1.5)
                cr = clamp_byte(104 - 52 * shadow + 56 * bounce)
                cg = clamp_byte(52 - 30 * shadow + 38 * bounce)
                cb = clamp_byte(26 - 16 * shadow + 22 * bounce)
                px[x, y] = (cr, cg, cb, 255)
            else:
                # Soft feathered beveled lip blending naturally into the cookie/icing surface
                u = (r - 0.72) / 0.30
                fade = max(0.0, 1.0 - u) ** 1.45
                dir_dot = dx * 0.55 + dy * 0.65
                if dir_dot > 0:
                    # Subtle warm glossy catchlight on lower-right rim
                    cr = clamp_byte(252 - 20 * u)
                    cg = clamp_byte(236 - 26 * u)
                    cb = clamp_byte(214 - 30 * u)
                    a = clamp_byte(fade * (165 + 75 * min(1.0, dir_dot)))
                else:
                    # Soft toasted shadow bevel on upper-left rim
                    cr = clamp_byte(132 + 24 * u)
                    cg = clamp_byte(76 + 18 * u)
                    cb = clamp_byte(44 + 14 * u)
                    a = clamp_byte(fade * (185 + 55 * min(1.0, -dir_dot)))
                if a > 0:
                    px[x, y] = (cr, cg, cb, a)
    out = im.resize((size, size), Image.Resampling.LANCZOS)
    buf = bleed_transparent_rgb(bytearray(out.tobytes()), size, size, passes=3)
    return Image.frombytes("RGBA", (size, size), bytes(buf))


def draw_sugar_sprinkle(w: int = 60, h: int = 32) -> Image.Image:
    """4x-supersampled bright white glossy 3D rod-shaped sugar sprinkle for Sprite.color tinting."""
    S = 4
    W, H = w * S, h * S
    im = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    px = im.load()
    rad = H * 0.42
    x_left = rad + 6.0
    x_right = W - rad - 6.0
    cy = (H - 1) * 0.5

    for y in range(H):
        for x in range(W):
            # Distance to horizontal capsule segment [x_left..x_right, cy]
            qx = max(x_left, min(x_right, float(x)))
            dx = x - qx
            dy = y - cy
            dist = math.sqrt(dx * dx + dy * dy) / rad
            if dist > 1.04:
                continue
            a = 255 if dist <= 0.96 else clamp_byte((1.04 - dist) / 0.08 * 255)
            if a == 0:
                continue
            ny = dy / rad  # -1 top .. +1 bottom
            nx = dx / rad
            # 3D glossy cylindrical pill lighting (light from top-left)
            dome = math.sqrt(max(0.0, 1.0 - min(1.0, dist) ** 2))
            light = max(0.0, -ny * 0.72 - nx * 0.35 + dome * 0.35)
            spec = math.exp(-((ny + 0.42) / 0.22) ** 2) * (1.0 - 0.35 * (abs(nx) ** 2))
            lum = clamp_byte(206 + 34 * light + 36 * spec - 16 * max(0.0, ny), 192, 255)
            px[x, y] = (lum, lum, lum, a)
    out = im.resize((w, h), Image.Resampling.LANCZOS)
    buf = bleed_transparent_rgb(bytearray(out.tobytes()), w, h, passes=3)
    return Image.frombytes("RGBA", (w, h), bytes(buf))


def draw_matching_box_socket(size: int, floor_rgb: tuple) -> Image.Image:
    """4x-supersampled subtle recessed enamel socket matching the box's interior floor tone."""
    S = size * 4
    im = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    px = im.load()
    cx = cy = (S - 1) * 0.5
    R = S * 0.46
    fr, fg, fb = floor_rgb

    for y in range(S):
        dy = (y - cy) / R
        for x in range(S):
            dx = (x - cx) / R
            r = math.sqrt(dx * dx + dy * dy)
            if r > 1.0:
                continue
            if r >= 0.76:
                t = (r - 0.76) / 0.24
                a = clamp_byte(math.sin(t * math.pi) * 210)
                if r > 0.94:
                    a = clamp_byte(a * max(0.0, (1.0 - r) / 0.06))
                # Soft beveled rim highlight on bottom-right, subtle shadow on top-left
                rim = (dx * 0.45 + dy * 0.65)
                gain = 1.0 + 0.14 * rim - 0.10 * (1.0 - t)
                px[x, y] = (clamp_byte(fr * gain), clamp_byte(fg * gain), clamp_byte(fb * gain), a)
            else:
                t = r / 0.76
                # Recessed interior socket cup (darker at top-left inner wall, bounced light at bottom-right)
                ao = max(0.0, (-dx * 0.45 - dy * 0.65 + 0.30)) * (t ** 1.3)
                bounce = max(0.0, (dx * 0.45 + dy * 0.55)) * (t ** 1.2)
                gain = 0.72 - 0.22 * ao + 0.16 * bounce
                a = clamp_byte(215 + 30 * (1.0 - t))
                px[x, y] = (clamp_byte(fr * gain), clamp_byte(fg * gain), clamp_byte(fb * gain), a)
    return im.resize((size, size), Image.Resampling.LANCZOS)


def clean_and_align_open_box(extracted: Image.Image) -> Image.Image:
    """Inpaint the 5 mismatched X-pattern dots on the box floor and place 3 sockets matching TargetBox.ts."""
    im = fit_to_box(extracted, 164, 212, pad=2, min_comp_px=24)
    w, h = im.size
    px = im.load()

    # 1) Erase the 5 legacy X-pattern dots by smooth IDW interpolation from surrounding floor ring
    old_dots = [(54, 79), (106, 79), (80, 113), (53, 152), (108, 151)]
    r_erase = 10.5
    r_blend = 12.5
    orig = im.copy()
    opx = orig.load()

    for (dcx, dcy) in old_dots:
        # Collect clean ring samples outside r_erase inside interior floor bounds
        ring_samples = []
        for ang_i in range(24):
            ang = ang_i * (2.0 * math.pi / 24.0)
            for rr in (12.0, 14.5):
                sx = int(round(dcx + math.cos(ang) * rr))
                sy = int(round(dcy + math.sin(ang) * rr))
                if 45 <= sx <= 120 and 74 <= sy <= 156:
                    # Skip if sample falls near another old dot
                    if any((sx - ox) ** 2 + (sy - oy) ** 2 < 11.0 ** 2 for (ox, oy) in old_dots):
                        continue
                    sr, sg, sb, sa = opx[sx, sy]
                    if sa > 240:
                        ring_samples.append((sx, sy, sr, sg, sb))
        if not ring_samples:
            continue
        # Filter out outlier dark/shadow samples (keep brightest 75% median band)
        ring_samples.sort(key=lambda s: 0.299 * s[2] + 0.587 * s[3] + 0.114 * s[4])
        ring_samples = ring_samples[len(ring_samples) // 5:]

        x0 = max(44, int(dcx - r_blend - 1))
        x1 = min(121, int(dcx + r_blend + 1))
        y0 = max(72, int(dcy - r_blend - 1))
        y1 = min(157, int(dcy + r_blend + 1))
        for y in range(y0, y1 + 1):
            for x in range(x0, x1 + 1):
                d = math.sqrt((x - dcx) ** 2 + (y - dcy) ** 2)
                if d > r_blend:
                    continue
                sw_r = sw_g = sw_b = w_sum = 0.0
                for (sx, sy, sr, sg, sb) in ring_samples:
                    wt = 1.0 / ((x - sx) ** 2 + (y - sy) ** 2 + 4.0)
                    sw_r += sr * wt
                    sw_g += sg * wt
                    sw_b += sb * wt
                    w_sum += wt
                ir, ig, ib = sw_r / w_sum, sw_g / w_sum, sw_b / w_sum
                cr, cg, cb, ca = px[x, y]
                if d <= r_erase:
                    t = 1.0
                else:
                    t = max(0.0, min(1.0, (r_blend - d) / (r_blend - r_erase)))
                px[x, y] = (
                    clamp_byte(cr * (1.0 - t) + ir * t),
                    clamp_byte(cg * (1.0 - t) + ig * t),
                    clamp_byte(cb * (1.0 - t) + ib * t),
                    ca,
                )

    # 2) Sample clean tray floor RGB around center and composite 3 sockets aligned with TargetBox.ts
    # TargetBox.ts slotPositions: [0, 14], [-27, -34], [27, -34] in 156x204 -> (82,92), (54,141), (110,141) in 164x212
    rs, gs, bs = [], [], []
    for sy in range(96, 128, 4):
        for sx in range(66, 98, 4):
            r, g, b, a = px[sx, sy]
            if a > 240:
                rs.append(r); gs.append(g); bs.append(b)
    rs.sort(); gs.sort(); bs.sort()
    mid = len(rs) // 2
    floor_rgb = (rs[mid], gs[mid], bs[mid])
    sock = draw_matching_box_socket(34, floor_rgb)
    for (sx, sy) in ((82, 92), (54, 141), (110, 141)):
        im.alpha_composite(sock, (sx - 17, sy - 17))
    return im


def shift_green_to_apple_mint(im: Image.Image) -> Image.Image:
    """Shift seafoam/teal body of box_open_3 / box_cover_3 to vivid Apple-Mint Green (~112 deg) matching screw_3."""
    w, h = im.size
    buf = bytearray(im.tobytes())
    target_h = 112.0 / 360.0
    for i in range(w * h):
        i4 = i * 4
        if buf[i4 + 3] == 0:
            continue
        r, g, b = buf[i4] / 255.0, buf[i4 + 1] / 255.0, buf[i4 + 2] / 255.0
        hh, ss, vv = colorsys.rgb_to_hsv(r, g, b)
        # Shift only green/teal box body (120..200 deg, sat >= 0.13), leave cream piping/gold intact
        if 0.33 <= hh <= 0.56 and ss >= 0.13:
            new_h = target_h + (hh - 0.43) * 0.18
            new_s = min(0.84, ss * 1.42)
            new_v = min(0.95, vv * 1.03)
            nr, ng, nb = colorsys.hsv_to_rgb(new_h, new_s, new_v)
            buf[i4] = max(0, min(255, int(round(nr * 255))))
            buf[i4 + 1] = max(0, min(255, int(round(ng * 255))))
            buf[i4 + 2] = max(0, min(255, int(round(nb * 255))))
    return Image.frombytes("RGBA", (w, h), bytes(buf))


def cutout_crate_front_lip(im: Image.Image) -> Image.Image:
    """
    Remove the upper interior cavity & back wall of crate_front while keeping the
    3D scalloped front wall & cream-piped front lip intact, preserving exact canvas
    alignment with crate_back.
    """
    w, h = im.size
    buf = bytearray(im.tobytes())
    for y in range(h):
        for x in range(w):
            i4 = (y * w + x) * 4
            if buf[i4 + 3] == 0:
                continue
            u = (x / max(1, w - 1)) * 2.0 - 1.0
            # Keep lower front wall & scalloped cream rim; clear upper cavity (esp x: 35..65%, y: 25..45%)
            # Center dips to 0.555*h, edges rise gently to 0.45*h along side front lip
            y_lip = h * (0.555 - 0.105 * min(1.0, (abs(u) / 0.88) ** 2.2))
            if y < y_lip - 4.0:
                buf[i4 + 3] = 0
            elif y < y_lip:
                t = (y - (y_lip - 4.0)) / 4.0
                buf[i4 + 3] = int(round(buf[i4 + 3] * max(0.0, min(1.0, t))))
    buf = bleed_transparent_rgb(buf, w, h, passes=3)
    return Image.frombytes("RGBA", (w, h), bytes(buf))


def pack_atlas(frames_dict: dict, atlas_name: str, out_dir: Path, config_dir: Path, max_w: int = 2048, pad: int = 6):
    # Sort descending by height then width for clean shelf packing
    items = sorted(frames_dict.items(), key=lambda kv: (-kv[1]["img"].height, -kv[1]["img"].width, kv[0]))

    def try_pack(atlas_w: int):
        x, y, shelf_h = pad, pad, 0
        placed = {}
        for name, info in items:
            im = info["img"]
            w, h = im.size
            if x + w + pad > atlas_w:
                x = pad
                y += shelf_h + pad
                shelf_h = 0
            if y + h + pad > max_w:
                return None
            placed[name] = (x, y, w, h)
            x += w + pad
            shelf_h = max(shelf_h, h)
        total_h = y + shelf_h + pad
        # Next power of 2 or clean multiple of 4 (<= 2048)
        pow_h = 1
        while pow_h < total_h:
            pow_h *= 2
        final_h = min(max_w, max(64, pow_h))
        if total_h > final_h:
            return None
        return atlas_w, final_h, placed

    packed = None
    for cand_w in (1024, 2048):
        packed = try_pack(cand_w)
        if packed is not None:
            break
    if packed is None:
        raise RuntimeError(f"Failed to pack {atlas_name} within {max_w}x{max_w}")

    aw, ah, placed = packed
    sheet = Image.new("RGBA", (aw, ah), (0, 0, 0, 0))
    for name, (x, y, w, h) in placed.items():
        sheet.paste(frames_dict[name]["img"], (x, y))

    out_dir.mkdir(parents=True, exist_ok=True)
    config_dir.mkdir(parents=True, exist_ok=True)

    png_path = out_dir / f"{atlas_name}.png"
    plist_path = out_dir / f"{atlas_name}.plist"
    manifest_path = config_dir / f"{atlas_name}_manifest.json"

    sheet.save(png_path, "PNG")

    # Cocos TexturePacker Format 2 plist
    plist_frames = {}
    manifest_frames = {}
    png_uuid = det_uuid(f"{atlas_name}.png")
    plist_uuid = det_uuid(f"{atlas_name}.plist")
    sub_metas = {}

    for name in sorted(frames_dict.keys()):
        x, y, w, h = placed[name]
        b_top, b_bot, b_left, b_right = frames_dict[name]["borders"]
        # Validate 9-slice invariant against both frame size and minRenderedSize
        min_rw, min_rh = frames_dict[name].get("min_render", (w, h))
        assert b_left + b_right < w and b_top + b_bot < h, f"{name} borders exceed frame {w}x{h}"
        assert b_left + b_right < min_rw and b_top + b_bot < min_rh, f"{name} borders exceed min render {min_rw}x{min_rh}"

        plist_frames[f"{name}.png"] = {
            "frame": f"{{{{{x},{y}}},{{{w},{h}}}}}",
            "offset": "{0,0}",
            "rotated": False,
            "sourceColorRect": f"{{{{0,0}},{{{w},{h}}}}}",
            "sourceSize": f"{{{w},{h}}}",
        }
        manifest_frames[name] = {
            "x": x,
            "y": y,
            "w": w,
            "h": h,
            "sourceW": w,
            "sourceH": h,
            "pivotX": 0.5,
            "pivotY": 0.5,
            "borderTop": b_top,
            "borderBottom": b_bot,
            "borderLeft": b_left,
            "borderRight": b_right,
        }
        sub_id = det_uuid(f"{atlas_name}:{name}")[:5]
        while sub_id in sub_metas:
            sub_id = det_uuid(f"{atlas_name}:{name}:{sub_id}")[:5]
        sub_metas[sub_id] = {
            "importer": "sprite-frame",
            "uuid": f"{plist_uuid}@{sub_id}",
            "displayName": "",
            "id": sub_id,
            "name": name,
            "userData": {
                "trimThreshold": 1,
                "rotated": False,
                "offsetX": 0,
                "offsetY": 0,
                "trimX": x,
                "trimY": y,
                "width": w,
                "height": h,
                "rawWidth": w,
                "rawHeight": h,
                "borderTop": b_top,
                "borderBottom": b_bot,
                "borderLeft": b_left,
                "borderRight": b_right,
                "packable": True,
                "pixelsToUnit": 100,
                "pivotX": 0.5,
                "pivotY": 0.5,
                "meshType": 0,
                "vertices": {"rawPosition": [], "indexes": [], "uv": [], "nuv": [], "minPos": [], "maxPos": []},
                "isUuid": True,
                "imageUuidOrDatabaseUri": f"{png_uuid}@6c48a",
                "atlasUuid": plist_uuid,
                "trimType": "auto",
            },
            "ver": "1.0.12",
            "imported": True,
            "files": [".json"],
            "subMetas": {},
        }

    plist_obj = {
        "frames": plist_frames,
        "metadata": {
            "format": 2,
            "realTextureFileName": f"{atlas_name}.png",
            "size": f"{{{aw},{ah}}}",
            "textureFileName": f"{atlas_name}.png",
        },
    }
    with open(plist_path, "wb") as f:
        plistlib.dump(plist_obj, f)

    manifest_obj = {
        "atlas": f"sprites/atlases/{atlas_name}",
        "texture": f"{atlas_name}.png",
        "width": aw,
        "height": ah,
        "frames": manifest_frames,
    }
    manifest_path.write_text(json.dumps(manifest_obj, indent=2) + "\n", encoding="utf-8")

    # Cocos .png.meta (type: texture)
    png_meta = {
        "ver": "1.0.27",
        "importer": "image",
        "imported": True,
        "uuid": png_uuid,
        "files": [".json", ".png"],
        "subMetas": {
            "6c48a": {
                "importer": "texture",
                "uuid": f"{png_uuid}@6c48a",
                "displayName": atlas_name,
                "id": "6c48a",
                "name": "texture",
                "userData": {
                    "wrapModeS": "clamp",
                    "wrapModeT": "clamp",
                    "minfilter": "linear",
                    "magfilter": "linear",
                    "mipfilter": "none",
                    "anisotropy": 0,
                    "isUuid": True,
                    "imageUuidOrDatabaseUri": png_uuid,
                    "visible": False,
                },
                "ver": "1.0.22",
                "imported": True,
                "files": [".json"],
                "subMetas": {},
            }
        },
        "userData": {
            "type": "texture",
            "hasAlpha": True,
            "fixAlphaTransparencyArtifacts": False,
            "redirect": f"{png_uuid}@6c48a",
        },
    }
    (out_dir / f"{atlas_name}.png.meta").write_text(json.dumps(png_meta, indent=2) + "\n", encoding="utf-8")

    plist_meta = {
        "ver": "1.0.8",
        "importer": "sprite-atlas",
        "imported": True,
        "uuid": plist_uuid,
        "files": [".json"],
        "subMetas": sub_metas,
        "userData": {},
    }
    (out_dir / f"{atlas_name}.plist.meta").write_text(json.dumps(plist_meta, indent=2) + "\n", encoding="utf-8")

    manifest_meta = {
        "ver": "2.0.1",
        "importer": "json",
        "imported": True,
        "uuid": det_uuid(f"{atlas_name}_manifest.json"),
        "files": [".json"],
        "subMetas": {},
        "userData": {},
    }
    (config_dir / f"{atlas_name}_manifest.json.meta").write_text(json.dumps(manifest_meta, indent=2) + "\n", encoding="utf-8")
    print(f"Packed {atlas_name}: {aw}x{ah}, {len(frames_dict)} frames -> {png_path}")


def write_spriteframe_meta(img_path: Path, ext: str, has_alpha: bool):
    im = Image.open(img_path)
    w, h = im.size
    uid = det_uuid(f"bg:{img_path.name}")
    name = img_path.stem
    hw, hh = w / 2.0, h / 2.0
    meta = {
        "ver": "1.0.27",
        "importer": "image",
        "imported": True,
        "uuid": uid,
        "files": [".json", ext],
        "subMetas": {
            "6c48a": {
                "importer": "texture",
                "uuid": f"{uid}@6c48a",
                "displayName": name,
                "id": "6c48a",
                "name": "texture",
                "userData": {
                    "wrapModeS": "clamp",
                    "wrapModeT": "clamp",
                    "minfilter": "linear",
                    "magfilter": "linear",
                    "mipfilter": "none",
                    "anisotropy": 0,
                    "isUuid": True,
                    "imageUuidOrDatabaseUri": uid,
                    "visible": False,
                },
                "ver": "1.0.22",
                "imported": True,
                "files": [".json"],
                "subMetas": {},
            },
            "f9941": {
                "importer": "sprite-frame",
                "uuid": f"{uid}@f9941",
                "displayName": name,
                "id": "f9941",
                "name": "spriteFrame",
                "userData": {
                    "trimThreshold": 1,
                    "rotated": False,
                    "offsetX": 0,
                    "offsetY": 0,
                    "trimX": 0,
                    "trimY": 0,
                    "width": w,
                    "height": h,
                    "rawWidth": w,
                    "rawHeight": h,
                    "borderTop": 0,
                    "borderBottom": 0,
                    "borderLeft": 0,
                    "borderRight": 0,
                    "packable": False,
                    "pixelsToUnit": 100,
                    "pivotX": 0.5,
                    "pivotY": 0.5,
                    "meshType": 0,
                    "vertices": {
                        "rawPosition": [-hw, -hh, 0, hw, -hh, 0, -hw, hh, 0, hw, hh, 0],
                        "indexes": [0, 1, 2, 2, 1, 3],
                        "uv": [0, h, w, h, 0, 0, w, 0],
                        "nuv": [0, 0, 1, 0, 0, 1, 1, 1],
                        "minPos": [-hw, -hh, 0],
                        "maxPos": [hw, hh, 0],
                    },
                    "isUuid": True,
                    "imageUuidOrDatabaseUri": f"{uid}@6c48a",
                    "atlasUuid": "",
                    "trimType": "none",
                },
                "ver": "1.0.12",
                "imported": True,
                "files": [".json"],
                "subMetas": {},
            },
        },
        "userData": {
            "type": "sprite-frame",
            "hasAlpha": has_alpha,
            "fixAlphaTransparencyArtifacts": False,
            "redirect": f"{uid}@6c48a",
        },
    }
    Path(str(img_path) + ".meta").write_text(json.dumps(meta, indent=2) + "\n", encoding="utf-8")


def build_ui_sheet():
    ui_dir = RAW / "ui_sheets"
    panels = Image.open(ui_dir / "ui_panels_1.jpg")
    deck = Image.open(ui_dir / "ui_deck_tiles.jpg")
    btns_a = Image.open(ui_dir / "ui_buttons_a.jpg")
    btns_b = Image.open(ui_dir / "ui_buttons_b.jpg")
    icons = Image.open(ui_dir / "ui_icons.jpg")

    pw, ph = panels.size
    dw, dh = deck.size
    aw, ah = btns_a.size
    bw, bh = btns_b.size
    iw, ih = icons.size

    frames = {}

    def add_ui(name, src_img, box, target_size, borders, min_render=None, check_holes=False, tol_bg=34.0, stretch=False, min_comp_px=28, fill_interior=False):
        extracted = extract_clean_rgba(src_img, box, tol_bg=tol_bg, check_holes=check_holes, min_comp_px=min_comp_px, fill_interior=fill_interior)
        final_im = fit_to_box(extracted, target_size[0], target_size[1], pad=2, stretch=stretch, min_comp_px=4 if min_comp_px < 16 else 16)
        frames[name] = {
            "img": final_im,
            "borders": borders,
            "min_render": min_render or target_size,
        }

    def add_ui_trimmed(name, src_img, box, target_h, borders, min_render=None, check_holes=False, tol_bg=34.0, min_comp_px=28, fill_interior=False):
        extracted = extract_clean_rgba(src_img, box, tol_bg=tol_bg, check_holes=check_holes, min_comp_px=min_comp_px, fill_interior=fill_interior)
        inner_h = max(1, target_h - 4)
        rw = max(1, int(round(extracted.width * (inner_h / max(1, extracted.height)))))
        tw = rw + 4
        final_im = fit_to_box(extracted, tw, target_h, pad=2, stretch=False, min_comp_px=4 if min_comp_px < 16 else 16)
        frames[name] = {
            "img": final_im,
            "borders": borders,
            "min_render": min_render or (tw, target_h),
        }

    # ui_panels_1 (2x2)
    add_ui("ui_panel_cream", panels, (0, 0, pw // 2, ph // 2), (240, 240), (32, 32, 32, 32), (240, 240), tol_bg=28.0, fill_interior=True)
    add_ui("ui_panel_tint", panels, (pw // 2, 0, pw, ph // 2), (180, 180), (22, 22, 22, 22), (180, 180), tol_bg=28.0, fill_interior=True)
    add_ui("ui_wood_frame", panels, (0, ph // 2 + 16, pw // 2, ph), (240, 240), (36, 36, 36, 36), (240, 240), check_holes=True, tol_bg=32.0)
    add_ui("ui_ribbon_header", panels, (pw // 2, ph // 2, pw, ph), (320, 112), (18, 18, 48, 48), (220, 64), fill_interior=True)

    # ui_deck_tiles (3 rows)
    add_ui("ui_top_deck", deck, (0, 0, dw, int(dh * 0.34)), (460, 220), (32, 40, 48, 48), (360, 120), tol_bg=28.0, fill_interior=True)
    y_r2a, y_r2b = int(dh * 0.34), int(dh * 0.70)
    add_ui("ui_gallery_tile_done", deck, (0, y_r2a, dw // 3, y_r2b), (168, 168), (16, 16, 16, 16), (116, 116), tol_bg=12.0, fill_interior=True)
    add_ui("ui_gallery_tile_active", deck, (dw // 3, y_r2a, (dw * 2) // 3, y_r2b), (168, 168), (16, 16, 16, 16), (116, 116), tol_bg=26.0, fill_interior=True)
    add_ui("ui_gallery_tile_locked", deck, ((dw * 2) // 3, y_r2a, dw, y_r2b), (168, 168), (16, 16, 16, 16), (116, 116), tol_bg=12.0, fill_interior=True)

    y_r3a = int(dh * 0.70)
    add_ui("ui_toast_pill", deck, (0, y_r3a, dw // 3, dh), (220, 72), (14, 14, 28, 28), (140, 52), fill_interior=True)
    add_ui("ui_banner_melt", deck, (dw // 3, y_r3a, (dw * 2) // 3, dh), (220, 72), (14, 14, 28, 28), (140, 52), fill_interior=True)
    add_ui("ui_level_pill", deck, ((dw * 2) // 3, y_r3a, dw, dh), (220, 72), (16, 16, 32, 32), (120, 52), tol_bg=28.0, fill_interior=True)

    # ui_dimmer_2x2 (4x4 pure white RGBA)
    frames["ui_dimmer_2x2"] = {
        "img": Image.new("RGBA", (4, 4), (255, 255, 255, 255)),
        "borders": (0, 0, 0, 0),
        "min_render": (4, 4),
    }

    # ui_buttons_a (aspect-ratio-preserving horizontal trim, pad=2, NO stretch=True)
    add_ui_trimmed("btn_play_cta", btns_a, (0, 0, aw, int(ah * 0.38)), 112, (24, 24, 48, 48), (220, 80), fill_interior=True)
    y_ba1, y_ba2 = int(ah * 0.38), int(ah * 0.62)
    add_ui_trimmed("btn_pill_green", btns_a, (0, y_ba1, aw // 3, y_ba2), 72, (14, 14, 34, 34), (120, 52), fill_interior=True)
    add_ui_trimmed("btn_pill_pink", btns_a, (aw // 3, y_ba1, (aw * 2) // 3, y_ba2), 72, (14, 14, 34, 34), (120, 52), fill_interior=True)
    add_ui_trimmed("btn_pill_orange", btns_a, ((aw * 2) // 3, y_ba1, aw, y_ba2), 72, (14, 14, 34, 34), (120, 52), fill_interior=True)
    add_ui("btn_skill_card", btns_a, (0, y_ba2, aw, ah), (168, 168), (28, 28, 28, 28), (120, 120), tol_bg=28.0, fill_interior=True)

    # ui_buttons_b (aspect-ratio-preserving horizontal trim, pad=2, NO stretch=True)
    y_bb1 = int(bh * 0.39)
    add_ui_trimmed("btn_pill_teal", btns_b, (0, 0, int(bw * 0.335), y_bb1), 72, (14, 14, 34, 34), (120, 52), fill_interior=True)
    add_ui_trimmed("btn_pill_purple", btns_b, (int(bw * 0.34), 0, int(bw * 0.66), y_bb1), 72, (14, 14, 34, 34), (120, 52), fill_interior=True)
    add_ui_trimmed("btn_pill_muted", btns_b, (int(bw * 0.665), 0, bw, y_bb1), 72, (14, 14, 34, 34), (120, 52), fill_interior=True)
    add_ui_trimmed("ui_progress_track", btns_b, (0, y_bb1, bw, int(bh * 0.65)), 44, (10, 10, 18, 18), (120, 26), tol_bg=9.0, fill_interior=True)
    add_ui_trimmed("ui_progress_fill", btns_b, (0, int(bh * 0.65), bw, bh), 44, (10, 10, 18, 18), (48, 26), tol_bg=28.0, fill_interior=True)

    # ui_icons (4x4 grid)
    icon_names = [
        ("icon_settings", True),
        ("icon_pause", False),
        ("icon_close", False),
        ("icon_gallery", False),
        ("icon_skill_slot", False),
        ("icon_skill_clear", False),
        ("icon_skill_melt", False),
        ("icon_lock_mystery", True),
        ("icon_ad_badge", False),
        ("icon_count_badge", False),
        ("icon_check_complete", False),
        ("icon_sound_on", False),
        ("icon_sound_off", False),
        ("icon_haptic_on", False),
        ("icon_haptic_off", False),
    ]
    cw, ch = iw // 4, ih // 4
    for idx, (iname, holes) in enumerate(icon_names):
        r = idx // 4
        c = idx % 4
        mc = 4 if iname in ("icon_skill_clear", "icon_sound_on", "icon_haptic_on") else 28
        add_ui(iname, icons, (c * cw, r * ch, (c + 1) * cw, (r + 1) * ch), (104, 104), (0, 0, 0, 0), check_holes=holes, tol_bg=32.0, min_comp_px=mc)

    pack_atlas(frames, "ui_sheet", ATLAS_DIR, CONFIG_DIR)


def build_gameplay_sheet():
    gp_dir = RAW / "gameplay_sheets"
    screws_im = Image.open(gp_dir / "gp_screws_11.jpg")
    boxes_a = Image.open(gp_dir / "gp_boxes_open_a.jpg")
    boxes_b = Image.open(gp_dir / "gp_boxes_open_b.jpg")
    covers_a = Image.open(gp_dir / "gp_boxes_covers_a.jpg")
    covers_b = Image.open(gp_dir / "gp_boxes_covers_b.jpg")
    parts_im = Image.open(gp_dir / "gp_parts_fx.jpg")

    frames = {}

    def add_gp(name, src_img, box, target_size, check_holes=False, tol_bg=32.0, min_comp_px=36, fill_interior=False, post_fn=None, post_fit_fn=None, keep_largest_comp=False):
        extracted = extract_clean_rgba(src_img, box, tol_bg=tol_bg, check_holes=check_holes, min_comp_px=min_comp_px, fill_interior=fill_interior, keep_largest_comp=keep_largest_comp)
        if post_fn is not None:
            extracted = post_fn(extracted)
        final_im = fit_to_box(extracted, target_size[0], target_size[1], pad=2, min_comp_px=4 if min_comp_px < 16 else 24)
        if post_fit_fn is not None:
            final_im = post_fit_fn(final_im)
        frames[name] = {"img": final_im, "borders": (0, 0, 0, 0), "min_render": target_size}

    # Screws 0..10 (4x3 grid using true inter-column gap midpoints, upgraded to 3D glossy gummy candy caps)
    sw, sh = screws_im.size
    col_bounds = [0, int(sw * 0.279), int(sw * 0.500), int(sw * 0.721), sw]
    ch = sh // 3
    for i in range(11):
        r, c = i // 4, i % 4
        tol = 10.0 if i == 0 else (24.0 if i == 9 else 32.0)
        add_gp(
            f"screw_{i}",
            screws_im,
            (col_bounds[c], r * ch, col_bounds[c + 1], (r + 1) * ch),
            (128, 128),
            tol_bg=tol,
            fill_interior=False,
            keep_largest_comp=True,
            post_fn=lambda im, cid=i: upgrade_gummy_screw(im, cid),
        )

    # Open boxes 0..5 (3x2 grid) with cleaned interior & 3 sockets aligned to TargetBox.ts
    bw, bh = boxes_a.size
    bcw, bch = bw // 3, bh // 2
    for i in range(6):
        r, c = i // 3, i % 3
        tol = 24.0 if i == 0 else 32.0
        pfn = shift_green_to_apple_mint if i == 3 else None
        add_gp(
            f"box_open_{i}",
            boxes_a,
            (c * bcw, r * bch, (c + 1) * bcw, (r + 1) * bch),
            (164, 212),
            tol_bg=tol,
            fill_interior=True,
            post_fn=pfn,
            post_fit_fn=clean_and_align_open_box,
        )

    # Open boxes 6..10 + box_locked (3x2 grid)
    bw, bh = boxes_b.size
    bcw, bch = bw // 3, bh // 2
    b_names = ["box_open_6", "box_open_7", "box_open_8", "box_open_9", "box_open_10", "box_locked"]
    for i, bname in enumerate(b_names):
        r, c = i // 3, i % 3
        tol = 22.0 if bname in ("box_open_9", "box_locked") else 32.0
        pf_fn = clean_and_align_open_box if bname.startswith("box_open_") else None
        add_gp(bname, boxes_b, (c * bcw, r * bch, (c + 1) * bcw, (r + 1) * bch), (164, 212), tol_bg=tol, fill_interior=True, post_fit_fn=pf_fn)

    # Covers 1..5 (3x2 grid)
    cw_a, ch_a = covers_a.size
    ccw, cch = cw_a // 3, ch_a // 2
    for i in range(5):
        r, c = i // 3, i % 3
        pfn = shift_green_to_apple_mint if (i + 1) == 3 else None
        add_gp(f"box_cover_{i + 1}", covers_a, (c * ccw, r * cch, (c + 1) * ccw, (r + 1) * cch), (164, 212), tol_bg=32.0, fill_interior=True, post_fn=pfn)

    # Covers 6..10 (3x2 grid)
    cw_b, ch_b = covers_b.size
    ccw, cch = cw_b // 3, ch_b // 2
    for i in range(5):
        r, c = i // 3, i % 3
        tol = 24.0 if (i + 6) == 9 else 32.0
        add_gp(f"box_cover_{i + 6}", covers_b, (c * ccw, r * cch, (c + 1) * ccw, (r + 1) * cch), (164, 212), tol_bg=tol, fill_interior=True)

    # Parts & FX (3x3 grid)
    pw, ph = parts_im.size
    pcw, pch = pw // 3, ph // 3
    parts_spec = [
        ("screw_shaft", (48, 112), False, 24.0, True, upgrade_candy_screw_shaft),
        ("hole_socket", (96, 96), True, 30.0, False, None),
        ("crate_back", (128, 108), False, 30.0, True, None),
        ("crate_front", (128, 108), False, 30.0, True, cutout_crate_front_lip),
        ("fly_gold", (96, 96), False, 30.0, True, None),
        ("fx_sparkle", (72, 72), False, 24.0, False, None),
        ("fx_ring", (84, 84), True, 24.0, False, None),
        ("fx_crumb_0", (64, 64), False, 28.0, False, None),
        ("fx_crumb_1", (64, 64), False, 28.0, True, None),
    ]
    for i, (pname, tsize, holes, tol, fill_in, pfn) in enumerate(parts_spec):
        r, c = i // 3, i % 3
        mc = 4 if pname.startswith("fx_") else 36
        add_gp(pname, parts_im, (c * pcw, r * pch, (c + 1) * pcw, (r + 1) * pch), tsize, check_holes=holes, tol_bg=tol, min_comp_px=mc, fill_interior=fill_in, post_fn=pfn)

    # New clean cookie board hole socket & rod-shaped sugar sprinkle
    bh_im = draw_cookie_socket_hole(68)
    frames["board_hole"] = {
        "img": fit_to_box(bh_im, 72, 72, pad=2, min_comp_px=16),
        "borders": (0, 0, 0, 0),
        "min_render": (72, 72),
    }
    sp_im = draw_sugar_sprinkle(60, 32)
    frames["sprinkle"] = {
        "img": fit_to_box(sp_im, 64, 36, pad=2, min_comp_px=8),
        "borders": (0, 0, 0, 0),
        "min_render": (64, 36),
    }

    pack_atlas(frames, "gameplay_sheet", ATLAS_DIR, CONFIG_DIR)


def cover_crop_resize(src: Path, dst: Path, tw: int, th: int, mode: str = "RGB"):
    im = Image.open(src).convert(mode)
    sw, sh = im.size
    target_ar = tw / th
    src_ar = sw / sh
    if src_ar > target_ar:
        # wider than target -> crop width
        nw = int(round(sh * target_ar))
        x0 = (sw - nw) // 2
        im = im.crop((x0, 0, x0 + nw, sh))
    else:
        nh = int(round(sw / target_ar))
        y0 = (sh - nh) // 2
        im = im.crop((0, y0, sw, y0 + nh))
    out = im.resize((tw, th), Image.Resampling.LANCZOS)
    dst.parent.mkdir(parents=True, exist_ok=True)
    if dst.suffix.lower() in (".jpg", ".jpeg"):
        out.save(dst, "JPEG", quality=93, subsampling=0)
    else:
        out.save(dst, "PNG")


def extract_logo_rgba(img: Image.Image) -> Image.Image:
    """Studio-grade trimap alpha matting & decontamination for the master logo.

    Eliminates outer JPEG halo fringes, enclosed background pockets (e.g. between
    OUT and SWEET JAM), and narrow background notches (e.g. S-O crease) while
    preserving warm cream letters and pink specular highlights.
    """
    cell = img.convert("RGB")
    w, h = cell.size
    rgb = cell.tobytes()
    br, bgg, bb = sample_border_bg(rgb, w, h)

    def dist_sq(i3: int) -> int:
        dr = rgb[i3] - br
        dg = rgb[i3 + 1] - bgg
        db = rgb[i3 + 2] - bb
        return dr * dr + dg * dg + db * db

    # 1. Outer background flood-fill
    tol_bg_sq = 36 * 36
    visited = bytearray(w * h)
    q = deque()
    for x in range(w):
        for y in (0, h - 1):
            idx = y * w + x
            if not visited[idx] and dist_sq(idx * 3) <= tol_bg_sq:
                visited[idx] = 1
                q.append(idx)
    for y in range(h):
        for x in (0, w - 1):
            idx = y * w + x
            if not visited[idx] and dist_sq(idx * 3) <= tol_bg_sq:
                visited[idx] = 1
                q.append(idx)

    while q:
        idx = q.popleft()
        x = idx % w
        y = idx // w
        for nb in (
            idx - 1 if x > 0 else -1,
            idx + 1 if x + 1 < w else -1,
            idx - w if y > 0 else -1,
            idx + w if y + 1 < h else -1,
        ):
            if nb >= 0 and not visited[nb] and dist_sq(nb * 3) <= tol_bg_sq:
                visited[nb] = 1
                q.append(nb)

    # 2. Secondary flood-fill into narrow pinched notches connected to outer bg
    notch_q = deque()
    tol_notch_sq = 62 * 62
    for idx in range(w * h):
        if visited[idx]:
            x = idx % w
            y = idx // w
            for nb in (
                idx - 1 if x > 0 else -1,
                idx + 1 if x + 1 < w else -1,
                idx - w if y > 0 else -1,
                idx + w if y + 1 < h else -1,
            ):
                if nb >= 0 and not visited[nb]:
                    n3 = nb * 3
                    r, g, b = rgb[n3], rgb[n3 + 1], rgb[n3 + 2]
                    if r >= 180 and g >= 180 and b >= 180 and dist_sq(n3) <= tol_notch_sq:
                        visited[nb] = 1
                        notch_q.append(nb)
    while notch_q:
        idx = notch_q.popleft()
        x = idx % w
        y = idx // w
        for nb in (
            idx - 1 if x > 0 else -1,
            idx + 1 if x + 1 < w else -1,
            idx - w if y > 0 else -1,
            idx + w if y + 1 < h else -1,
        ):
            if nb >= 0 and not visited[nb]:
                n3 = nb * 3
                r, g, b = rgb[n3], rgb[n3 + 1], rgb[n3 + 2]
                if r >= 180 and g >= 180 and b >= 180 and dist_sq(n3) <= tol_notch_sq:
                    visited[nb] = 1
                    notch_q.append(nb)

    # 3. Enclosed cool-gray background pockets (e.g. between OUT and SWEET JAM)
    tol_hole_sq = 40 * 40
    for idx in range(w * h):
        if visited[idx]:
            continue
        i3 = idx * 3
        if dist_sq(i3) <= tol_hole_sq and rgb[i3 + 2] >= rgb[i3] - 6:
            pocket = [idx]
            visited[idx] = 2
            pq = deque([idx])
            cool_cnt = 0
            while pq:
                p = pq.popleft()
                p3 = p * 3
                if rgb[p3 + 2] >= rgb[p3]:
                    cool_cnt += 1
                px = p % w
                py = p // w
                for nb in (
                    p - 1 if px > 0 else -1,
                    p + 1 if px + 1 < w else -1,
                    p - w if py > 0 else -1,
                    p + w if py + 1 < h else -1,
                ):
                    if nb >= 0 and not visited[nb] and dist_sq(nb * 3) <= tol_hole_sq:
                        visited[nb] = 2
                        pq.append(nb)
                        pocket.append(nb)
            if len(pocket) >= 40 and cool_cnt >= len(pocket) * 0.5:
                for p in pocket:
                    visited[p] = 1
            else:
                for p in pocket:
                    visited[p] = 0

    # 4. Distance transform into foreground (1..6 px) to build trimap unknown band
    fg_dist = bytearray(w * h)
    bfs = deque()
    for idx in range(w * h):
        if not visited[idx]:
            fg_dist[idx] = 7
    for idx in range(w * h):
        if visited[idx]:
            x = idx % w
            y = idx // w
            for nb in (
                idx - 1 if x > 0 else -1,
                idx + 1 if x + 1 < w else -1,
                idx - w if y > 0 else -1,
                idx + w if y + 1 < h else -1,
            ):
                if nb >= 0 and not visited[nb] and fg_dist[nb] == 7:
                    fg_dist[nb] = 1
                    bfs.append(nb)
    while bfs:
        idx = bfs.popleft()
        d = fg_dist[idx]
        if d >= 6:
            continue
        x = idx % w
        y = idx // w
        for nb in (
            idx - 1 if x > 0 else -1,
            idx + 1 if x + 1 < w else -1,
            idx - w if y > 0 else -1,
            idx + w if y + 1 < h else -1,
        ):
            if nb >= 0 and fg_dist[nb] == 7:
                fg_dist[nb] = d + 1
                bfs.append(nb)

    # 5. Linear alpha matting & full color decontamination on 4px edge band
    band = 4
    rgba = bytearray(w * h * 4)
    for idx in range(w * h):
        i3 = idx * 3
        i4 = idx * 4
        d = fg_dist[idx]
        if d == 0:
            continue
        if d > band:
            rgba[i4] = rgb[i3]
            rgba[i4 + 1] = rgb[i3 + 1]
            rgba[i4 + 2] = rgb[i3 + 2]
            rgba[i4 + 3] = 255
            continue

        x = idx % w
        y = idx // w
        sr = sg = sb = cnt = 0
        for dy in range(-5, 6):
            ny = y + dy
            if ny < 0 or ny >= h:
                continue
            row = ny * w
            for dx in range(-5, 6):
                nx = x + dx
                if nx < 0 or nx >= w:
                    continue
                nidx = row + nx
                if fg_dist[nidx] > band:
                    n3 = nidx * 3
                    sr += rgb[n3]
                    sg += rgb[n3 + 1]
                    sb += rgb[n3 + 2]
                    cnt += 1

        r, g, b = rgb[i3], rgb[i3 + 1], rgb[i3 + 2]
        if cnt == 0:
            if dist_sq(i3) >= 60 * 60:
                rgba[i4] = r
                rgba[i4 + 1] = g
                rgba[i4 + 2] = b
                rgba[i4 + 3] = 255
            continue

        fr = sr / cnt
        fg = sg / cnt
        fb = sb / cnt
        vx = fr - br
        vy = fg - bgg
        vz = fb - bb
        denom = vx * vx + vy * vy + vz * vz
        if denom < 100.0:
            alpha_f = 1.0 if d >= 3 else 0.0
        else:
            t = ((r - br) * vx + (g - bgg) * vy + (b - bb) * vz) / denom
            if d == 1:
                t = (t - 0.28) / 0.72
            elif d == 2:
                t = (t - 0.12) / 0.88
            alpha_f = max(0.0, min(1.0, t))

        a = int(round(alpha_f * 255))
        if a < 10:
            continue
        if a >= 250 and d > 2:
            rgba[i4] = r
            rgba[i4 + 1] = g
            rgba[i4 + 2] = b
            rgba[i4 + 3] = 255
        else:
            rgba[i4] = int(round(fr))
            rgba[i4 + 1] = int(round(fg))
            rgba[i4 + 2] = int(round(fb))
            rgba[i4 + 3] = 255 if a >= 250 else a

    out = Image.frombytes("RGBA", (w, h), bytes(rgba))
    bbox = out.getbbox()
    if bbox:
        out = out.crop(bbox)
    return out


def apply_patisserie_bg_filter(
    src: Path,
    dst: Path,
    tw: int,
    th: int,
    blur_radius: float = 3.5,
    sat_factor: float = 0.80,
    contrast_factor: float = 0.84,
    haze_alpha: float = 0.18,
    center_veil: float = 0.16,
    haze_rgb=(253, 240, 243),
):
    """Apply shallow-DOF bokeh blur, soft desaturation/contrast compression, and a gentle
    center radial cream veil so decorative patisserie borders stay atmospheric without
    competing with foreground boards and UI."""
    im = Image.open(src).convert("RGB")
    sw, sh = im.size
    target_ar = tw / th
    src_ar = sw / sh
    if src_ar > target_ar:
        nw = int(round(sh * target_ar))
        x0 = (sw - nw) // 2
        im = im.crop((x0, 0, x0 + nw, sh))
    else:
        nh = int(round(sw / target_ar))
        y0 = (sh - nh) // 2
        im = im.crop((0, y0, sw, y0 + nh))
    im = im.resize((tw, th), Image.Resampling.LANCZOS)

    if blur_radius > 0:
        im = im.filter(ImageFilter.GaussianBlur(radius=blur_radius))
    im = ImageEnhance.Color(im).enhance(sat_factor)
    im = ImageEnhance.Contrast(im).enhance(contrast_factor)

    if haze_alpha > 0:
        veil = Image.new("RGB", (tw, th), haze_rgb)
        im = Image.blend(im, veil, haze_alpha)

    if center_veil > 0:
        # Soft elliptical radial mask peaking in the central playfield (y ~ 54%)
        mw, mh = 180, 320
        mask = Image.new("L", (mw, mh), 0)
        mpx = mask.load()
        cx, cy = mw * 0.5, mh * 0.54
        rx, ry = mw * 0.48, mh * 0.42
        for y in range(mh):
            dy = (y - cy) / ry
            for x in range(mw):
                dx = (x - cx) / rx
                d2 = dx * dx + dy * dy
                if d2 < 1.0:
                    w_val = ((1.0 - d2) ** 1.6) * center_veil
                    mpx[x, y] = clamp_byte(w_val * 255.0)
        mask_full = mask.resize((tw, th), Image.Resampling.BILINEAR)
        center_col = Image.new("RGB", (tw, th), (255, 246, 248))
        im = Image.composite(center_col, im, mask_full)

    dst.parent.mkdir(parents=True, exist_ok=True)
    im.save(dst, "JPEG", quality=93, subsampling=0)


def build_brand_and_backgrounds():
    # 1. Backgrounds (soft-focus patisserie depth-of-field filter so foreground UI & boards pop)
    BG_DIR.mkdir(parents=True, exist_ok=True)
    bg_menu_dst = BG_DIR / "bg_menu_patisserie.jpg"
    bg_game_dst = BG_DIR / "bg_game_patisserie.jpg"
    apply_patisserie_bg_filter(
        RAW / "backgrounds" / "bg_menu_patisserie_raw.jpg",
        bg_menu_dst, 1080, 1920,
        blur_radius=2.0, sat_factor=0.86, contrast_factor=0.88, haze_alpha=0.12, center_veil=0.12,
    )
    apply_patisserie_bg_filter(
        RAW / "backgrounds" / "bg_game_patisserie_raw.jpg",
        bg_game_dst, 1080, 1920,
        blur_radius=4.2, sat_factor=0.76, contrast_factor=0.80, haze_alpha=0.22, center_veil=0.18,
    )
    write_spriteframe_meta(bg_menu_dst, ".jpg", False)
    write_spriteframe_meta(bg_game_dst, ".jpg", False)

    # 2. Logo Master RGBA (>= 1400px wide) + Cocos logo_screw_out.png (980x360) + store Logo
    logo_raw = Image.open(RAW / "logo" / "logo_master_raw.jpg")
    logo_rgba = extract_logo_rgba(logo_raw)
    if logo_rgba.width != 1480:
        scale = 1480 / logo_rgba.width
        logo_rgba = logo_rgba.resize((1480, int(round(logo_rgba.height * scale))), Image.Resampling.LANCZOS)
    logo_master_path = STORE_BRAND / "logo" / "logo_master_rgba.png"
    logo_master_path.parent.mkdir(parents=True, exist_ok=True)
    logo_rgba.save(logo_master_path, "PNG")

    logo_game_path = BG_DIR / "logo_screw_out.png"
    fit_to_box(logo_rgba, 980, 746, pad=2).save(logo_game_path, "PNG")
    write_spriteframe_meta(logo_game_path, ".png", True)

    logo_store_path = ROOT / "store_assets" / "Logo_ScrewOut_SweetJam.png"
    fit_to_box(logo_rgba, 900, 300, pad=6).save(logo_store_path, "PNG")

    # 3. Icons (iOS 1024x1024 RGB no alpha; Play 512x512 RGB; Android Adaptive Icon fg 432x432 RGBA inside 58-66% safe zone + bg 432x432 RGB)
    app_icon_raw = RAW / "icons" / "AppIcon_1024_raw.jpg"
    app_icon_brand = STORE_BRAND / "icons" / "AppIcon_1024x1024.png"
    cover_crop_resize(app_icon_raw, app_icon_brand, 1024, 1024, "RGB")
    STORE_IOS.mkdir(parents=True, exist_ok=True)
    shutil.copy2(app_icon_brand, STORE_IOS / "AppIcon_1024x1024.png")

    play_icon_brand = STORE_BRAND / "icons" / "PlayIcon_512x512.png"
    cover_crop_resize(app_icon_raw, play_icon_brand, 512, 512, "RGB")
    STORE_ANDROID.mkdir(parents=True, exist_ok=True)
    shutil.copy2(play_icon_brand, STORE_ANDROID / "PlayIcon_512x512.png")

    # Adaptive Icon fg (432x432 RGBA with opaque bbox strictly within 58%-66% = 74..358px, i.e., ~270x270 centered = 62.5%)
    fg_raw = Image.open(RAW / "icons" / "AdaptiveIcon_fg_raw.jpg")
    fg_clean = extract_clean_rgba(fg_raw, None, tol_bg=28.0, check_holes=False)
    fg_432 = fit_to_box(fg_clean, 432, 432, pad=82)  # 432 - 164 = 268px => 62.0% safe zone!
    fg_brand = STORE_BRAND / "icons" / "AdaptiveIcon_fg_432.png"
    fg_432.save(fg_brand, "PNG")
    shutil.copy2(fg_brand, STORE_ANDROID / "AdaptiveIcon_fg_432.png")

    # Adaptive Icon bg (432x432 warm pastel rose-strawberry solid/soft gradient RGB)
    bg_432 = Image.new("RGB", (432, 432), (255, 224, 235))
    bg_brand = STORE_BRAND / "icons" / "AdaptiveIcon_bg_432.png"
    bg_432.save(bg_brand, "PNG")
    shutil.copy2(bg_brand, STORE_ANDROID / "AdaptiveIcon_bg_432.png")

    # Android Adaptive Icon XMLs + mipmap density foregrounds
    (ANDROID_RES / "mipmap-anydpi-v26").mkdir(parents=True, exist_ok=True)
    (ANDROID_RES / "values").mkdir(parents=True, exist_ok=True)
    adaptive_xml = """<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@color/ic_launcher_background" />
    <foreground android:drawable="@mipmap/ic_launcher_foreground" />
</adaptive-icon>
"""
    (ANDROID_RES / "mipmap-anydpi-v26" / "ic_launcher.xml").write_text(adaptive_xml, encoding="utf-8")
    (ANDROID_RES / "mipmap-anydpi-v26" / "ic_launcher_round.xml").write_text(adaptive_xml, encoding="utf-8")
    bg_xml = """<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="ic_launcher_background">#FFE0EB</color>
</resources>
"""
    (ANDROID_RES / "values" / "ic_launcher_background.xml").write_text(bg_xml, encoding="utf-8")

    # Composite legacy ic_launcher.png + foreground per density
    comp_432 = bg_432.convert("RGBA")
    comp_432.alpha_composite(fg_432)
    comp_432_rgb = comp_432.convert("RGB")
    densities = [
        ("mipmap-xxxhdpi", 432, 192),
        ("mipmap-xxhdpi", 324, 144),
        ("mipmap-xhdpi", 216, 96),
        ("mipmap-hdpi", 162, 72),
        ("mipmap-mdpi", 108, 48),
    ]
    for mdir, fg_sz, leg_sz in densities:
        d = ANDROID_RES / mdir
        d.mkdir(parents=True, exist_ok=True)
        fg_432.resize((fg_sz, fg_sz), Image.Resampling.LANCZOS).save(d / "ic_launcher_foreground.png", "PNG")
        comp_432_rgb.resize((leg_sz, leg_sz), Image.Resampling.LANCZOS).save(d / "ic_launcher.png", "PNG")
        comp_432_rgb.resize((leg_sz, leg_sz), Image.Resampling.LANCZOS).save(d / "ic_launcher_round.png", "PNG")

    # 4. Covers & Promos
    cover_crop_resize(RAW / "covers" / "FeatureGraphic_raw.jpg", STORE_BRAND / "covers" / "FeatureGraphic_1024x500.png", 1024, 500, "RGB")
    shutil.copy2(STORE_BRAND / "covers" / "FeatureGraphic_1024x500.png", STORE_ANDROID / "FeatureGraphic_1024x500.png")

    cover_crop_resize(RAW / "covers" / "Cover_16x9_raw.jpg", STORE_BRAND / "covers" / "Cover_16x9_1920x1080.png", 1920, 1080, "RGB")
    cover_crop_resize(RAW / "covers" / "Cover_9x16_raw.jpg", STORE_BRAND / "covers" / "Cover_9x16_1080x1920.png", 1080, 1920, "RGB")
    cover_crop_resize(RAW / "covers" / "Cover_1x1_raw.jpg", STORE_BRAND / "covers" / "Cover_1x1_1080x1080.png", 1080, 1080, "RGB")

    cover_crop_resize(RAW / "promo" / "Promo_Portrait_raw.jpg", STORE_BRAND / "promo" / "Promo_Portrait_1080x1920.png", 1080, 1920, "RGB")
    cover_crop_resize(RAW / "promo" / "Promo_Landscape_raw.jpg", STORE_BRAND / "promo" / "Promo_Landscape_1920x1080.png", 1920, 1080, "RGB")
    cover_crop_resize(RAW / "promo" / "Promo_Square_raw.jpg", STORE_BRAND / "promo" / "Promo_Square_1080x1080.png", 1080, 1080, "RGB")

    # 5. Normalize PromoVideo_9x16.mp4 if raw exists
    raw_vid = RAW / "video" / "PromoVideo_9x16_raw.mp4"
    out_vid = STORE_BRAND / "video" / "PromoVideo_9x16.mp4"
    if raw_vid.exists() and raw_vid.stat().st_size > 10000:
        out_vid.parent.mkdir(parents=True, exist_ok=True)
        subprocess.run([
            "ffmpeg", "-y", "-i", str(raw_vid),
            "-vf", "scale=720:1280:force_original_aspect_ratio=increase,crop=720:1280,setsar=1",
            "-c:v", "libx264", "-pix_fmt", "yuv420p", "-profile:v", "high", "-crf", "20",
            "-movflags", "+faststart",
            "-c:a", "aac", "-b:a", "128k",
            str(out_vid),
        ], check=True)
        print(f"Normalized PromoVideo -> {out_vid}")


def chamfer_distance_field(alpha_bytes: bytes, w: int, h: int, thresh: int = 20) -> list:
    """Fast 2-pass Chamfer (3,4) Euclidean-approximated distance transform inside alpha >= thresh."""
    INF = 999999
    dist = [0 if alpha_bytes[i] < thresh else INF for i in range(w * h)]
    # Clamp image border to max 1px inside so boundary edges are always counted
    for x in range(w):
        if dist[x] > 3:
            dist[x] = 3
        bi = (h - 1) * w + x
        if dist[bi] > 3:
            dist[bi] = 3
    for y in range(h):
        li = y * w
        if dist[li] > 3:
            dist[li] = 3
        ri = li + w - 1
        if dist[ri] > 3:
            dist[ri] = 3

    for y in range(1, h):
        row = y * w
        prow = (y - 1) * w
        for x in range(1, w - 1):
            idx = row + x
            d = dist[idx]
            if d == 0:
                continue
            c1 = dist[idx - 1] + 3
            c2 = dist[prow + x] + 3
            c3 = dist[prow + x - 1] + 4
            c4 = dist[prow + x + 1] + 4
            m = c1 if c1 < c2 else c2
            if c3 < m:
                m = c3
            if c4 < m:
                m = c4
            if m < d:
                dist[idx] = m

    for y in range(h - 2, -1, -1):
        row = y * w
        nrow = (y + 1) * w
        for x in range(w - 2, 0, -1):
            idx = row + x
            d = dist[idx]
            if d == 0:
                continue
            c1 = dist[idx + 1] + 3
            c2 = dist[nrow + x] + 3
            c3 = dist[nrow + x + 1] + 4
            c4 = dist[nrow + x - 1] + 4
            m = c1 if c1 < c2 else c2
            if c3 < m:
                m = c3
            if c4 < m:
                m = c4
            if m < d:
                dist[idx] = m

    return [d / 3.0 for d in dist]


def _hash_noise(x: int, y: int) -> float:
    n = (x * 374761393 + y * 668265263) ^ 0x5BF03635
    n = (n ^ (n >> 13)) * 1274126177
    n = n ^ (n >> 16)
    return ((n & 0xFFFF) / 65535.0) * 2.0 - 1.0


def _save_quantized_rgba_png(im: Image.Image, path: Path, colors: int = 256):
    """Save RGBA image as visually lossless 256-color indexed RGBA PNG (~60% smaller than 32-bit)."""
    q = im.quantize(colors=colors, method=Image.Quantize.FASTOCTREE, dither=Image.Dither.FLOYDSTEINBERG)
    q.save(path, "PNG", optimize=True)


def bake_frosted_cookie_boards():
    """
    Re-bake all 120 board sprites (60 outer frames + 60 inner fills) using seamless AI-generated
    baked butter-cookie & royal-icing textures, sculpted 3D biscuit walls, and signature raised
    glossy scalloped royal-icing piping borders, quantized to keep total disk size <= 3.5 MB.
    """
    frame_names = set()
    fill_names = set()
    for lp in sorted(LEVELS_DIR.glob("lv_*.json")):
        lv = json.loads(lp.read_text(encoding="utf-8"))
        for layer in lv.get("layers", []):
            for b in layer.get("boards", []):
                if b.get("frameSprite"):
                    frame_names.add(b["frameSprite"])
                if b.get("boardSprite"):
                    fill_names.add(b["boardSprite"])

    # Load seamless AI textures (tiled cleanly at 512x512 for crisp biscuit pores & satin icing)
    tex_cookie_path = RAW / "boards" / "tex_butter_cookie.jpg"
    tex_icing_path = RAW / "boards" / "tex_royal_icing.jpg"
    tc_sz = 512
    ti_sz = 512
    tc_rgb = None
    ti_rgb = None
    if tex_cookie_path.exists():
        tc_im = Image.open(tex_cookie_path).convert("RGB").resize((tc_sz, tc_sz), Image.Resampling.LANCZOS)
        tc_rgb = tc_im.tobytes()
    if tex_icing_path.exists():
        ti_im = Image.open(tex_icing_path).convert("RGB").resize((ti_sz, ti_sz), Image.Resampling.LANCZOS)
        ti_rgb = ti_im.tobytes()

    # 1) 60 outer frame sprites -> authentic 3D toasted French butter-cookie crust with thick wall
    f_cnt = 0
    for name in sorted(frame_names):
        path = BOARDS_DIR / f"{name}.png"
        if not path.exists():
            continue
        im = Image.open(path).convert("RGBA")
        w, h = im.size
        alpha = im.getchannel("A")
        ab = alpha.tobytes()
        df = chamfer_distance_field(ab, w, h, thresh=18)
        max_d = max(4.0, max(df))

        # Smooth height field for 3D normal lighting
        h_bytes = bytes(clamp_byte(math.sin(min(1.0, df[i] / max_d) * math.pi * 0.5) * 255) for i in range(w * h))
        h_img = Image.frombytes("L", (w, h), h_bytes).filter(ImageFilter.GaussianBlur(1.8))
        hb = h_img.tobytes()

        out_buf = bytearray(w * h * 4)
        for y in range(h):
            ym = max(0, y - 2)
            yp = min(h - 1, y + 2)
            ty = y / max(1, h - 1)
            row = y * w
            tcy = (y % tc_sz) * tc_sz
            for x in range(w):
                idx = row + x
                a = ab[idx]
                i4 = idx * 4
                if a < 18:
                    out_buf[i4] = 200; out_buf[i4 + 1] = 126; out_buf[i4 + 2] = 48; out_buf[i4 + 3] = 0
                    continue
                xm = max(0, x - 2)
                xp = min(w - 1, x + 2)
                gx = (hb[row + xp] - hb[row + xm]) / 255.0
                gy = (hb[yp * w + x] - hb[ym * w + x]) / 255.0
                ndotl = max(-1.0, min(1.0, gx * 0.62 + gy * 0.78))

                d = df[idx]
                crown = math.sin(min(1.0, d / min(10.0, max_d)) * math.pi * 0.5)
                outer_rim = max(0.0, (3.4 - d) / 3.4)
                lower_right_bias = max(0.0, -ndotl)

                # Sample real AI baked butter-cookie texture for authentic biscuit pores & caramel grain
                if tc_rgb is not None:
                    ti3 = (tcy + (x % tc_sz)) * 3
                    tr, tg, tb = tc_rgb[ti3], tc_rgb[ti3 + 1], tc_rgb[ti3 + 2]
                    # Blend 55% real cookie texture with 45% golden sculpted base
                    base_r = tr * 0.55 + 244 * 0.45
                    base_g = tg * 0.55 + 174 * 0.45
                    base_b = tb * 0.55 + 84 * 0.45
                else:
                    grain = _hash_noise(x, y) * 4.5 + _hash_noise(x >> 2, y >> 2) * 6.5
                    base_r = 244 + grain
                    base_g = 174 + grain * 0.80
                    base_b = 84 + grain * 0.50

                diag = (x / max(1, w - 1)) * 0.36 + ty * 0.64
                # Thick 3D toasted biscuit wall & golden caramel rim
                r = base_r + 16 * crown + 26 * max(0.0, ndotl) - 52 * lower_right_bias - 20 * diag - 74 * outer_rim
                g = base_g + 20 * crown + 24 * max(0.0, ndotl) - 52 * lower_right_bias - 34 * diag - 78 * outer_rim
                b = base_b + 16 * crown + 16 * max(0.0, ndotl) - 38 * lower_right_bias - 28 * diag - 50 * outer_rim

                # Subtle creamy buttercream sandwich glint along lower-right cookie wall
                if lower_right_bias > 0.25 and 2.5 <= d <= 5.5:
                    cream_k = (lower_right_bias - 0.25) * 0.35
                    r += 42 * cream_k
                    g += 38 * cream_k
                    b += 30 * cream_k

                out_buf[i4] = clamp_byte(r)
                out_buf[i4 + 1] = clamp_byte(g)
                out_buf[i4 + 2] = clamp_byte(b)
                out_buf[i4 + 3] = a

        out_buf = bleed_transparent_rgb(out_buf, w, h, passes=3)
        _save_quantized_rgba_png(Image.frombytes("RGBA", (w, h), bytes(out_buf)), path, colors=256)
        f_cnt += 1

    # 2) 60 inner fill sprites -> plush 3D fondant glaze + signature raised scalloped royal-icing piping
    b_cnt = 0
    for name in sorted(fill_names - frame_names):
        path = BOARDS_DIR / f"{name}.png"
        if not path.exists():
            continue
        im = Image.open(path).convert("RGBA")
        w, h = im.size
        alpha = im.getchannel("A")
        ab = alpha.tobytes()
        df = chamfer_distance_field(ab, w, h, thresh=18)

        bevel_w = min(32.0, max(15.0, min(w, h) * 0.20))
        h_bytes = bytearray(w * h)
        for i in range(w * h):
            if ab[i] < 18:
                continue
            u = min(1.0, df[i] / bevel_w)
            prof = math.sqrt(max(0.0, 1.0 - (1.0 - u) ** 2))
            h_bytes[i] = clamp_byte(prof * 255.0)
        h_img = Image.frombytes("L", (w, h), bytes(h_bytes)).filter(ImageFilter.GaussianBlur(2.6))
        hb = h_img.tobytes()

        out_buf = bytearray(w * h * 4)
        for y in range(h):
            ym = max(0, y - 3)
            yp = min(h - 1, y + 3)
            ty = y / max(1, h - 1)
            row = y * w
            tiy = (y % ti_sz) * ti_sz
            for x in range(w):
                idx = row + x
                a = ab[idx]
                i4 = idx * 4
                if a < 18:
                    out_buf[i4] = 248; out_buf[i4 + 1] = 246; out_buf[i4 + 2] = 244; out_buf[i4 + 3] = 0
                    continue
                xm = max(0, x - 3)
                xp = min(w - 1, x + 3)
                gx = (hb[row + xp] - hb[row + xm]) / 255.0
                gy = (hb[yp * w + x] - hb[ym * w + x]) / 255.0
                ndotl = max(-1.0, min(1.0, gx * 0.62 + gy * 0.78))

                d = df[idx]
                depth = min(1.0, d / bevel_w)
                diag = (x / max(1, w - 1)) * 0.34 + ty * 0.66
                edge_lip = max(0.0, (3.2 - d) / 3.2)

                # Subtle satin royal-icing micro-texture from AI texture
                tex_delta = 0.0
                if ti_rgb is not None:
                    ti3 = (tiy + (x % ti_sz)) * 3
                    tlum = (ti_rgb[ti3] * 0.3 + ti_rgb[ti3 + 1] * 0.59 + ti_rgb[ti3 + 2] * 0.11)
                    tex_delta = (tlum - 246.0) * 0.45

                # Signature raised scalloped royal-icing piping border (inset ~8.5..12.5px from edge)
                # Gently scalloped bead wave along contour so it reads as authentic hand-piped icing
                scallop = math.sin((x * 0.34 + y * 0.34)) * 0.5 + math.cos((x * 0.34 - y * 0.34)) * 0.5
                pipe_center = 9.8 + scallop * 1.15
                pipe_dist = abs(d - pipe_center)
                piping = max(0.0, 1.0 - pipe_dist / 2.9) ** 1.45
                # Crisp recessed cast-shadow groove just inside/below the raised piping bead
                groove_dist = abs(d - (pipe_center + 2.8))
                groove = max(0.0, 1.0 - groove_dist / 2.2) ** 1.5

                # Deep 3D fondant dome base
                v = 230.0 - 20.0 * diag + 16.0 * depth + tex_delta
                if ndotl > 0.04:
                    v += (ndotl ** 1.15) * 46.0
                    if 4.5 <= d <= 16.0 and ndotl > 0.28:
                        spec = ((ndotl - 0.28) / 0.72) ** 1.35
                        v += spec * 34.0
                else:
                    v += ndotl * 64.0
                    if 4.0 <= d <= 9.0:
                        v += 11.0

                # Apply 3D relief for the raised royal-icing piping & its subtle shadow groove
                v += piping * (34.0 if ndotl >= -0.25 else 22.0)
                v -= groove * 18.0
                v -= 32.0 * edge_lip

                vi = clamp_byte(v, 148, 255)
                if vi >= 250:
                    out_buf[i4] = 255; out_buf[i4 + 1] = 255; out_buf[i4 + 2] = 255
                else:
                    out_buf[i4] = vi; out_buf[i4 + 1] = clamp_byte(vi - 1); out_buf[i4 + 2] = clamp_byte(vi - 2)
                out_buf[i4 + 3] = a

        out_buf = bleed_transparent_rgb(out_buf, w, h, passes=3)
        _save_quantized_rgba_png(Image.frombytes("RGBA", (w, h), bytes(out_buf)), path, colors=256)
        b_cnt += 1

    print(f"Baked {f_cnt} golden butter-cookie frames + {b_cnt} scalloped royal-icing fills (quantized RGBA).")


if __name__ == "__main__":
    build_ui_sheet()
    build_gameplay_sheet()
    build_brand_and_backgrounds()
    bake_frosted_cookie_boards()
    print("PACK_FLOW_ATLASES_COMPLETE")
