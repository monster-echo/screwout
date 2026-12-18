#!/usr/bin/env python3
"""
Generate a self-contained interactive HTML inspection sheet for all 120 ScrewOut boards:
- Paired 3D Preview (frame + tinted icing + drop shadow) for all 60 board pairs
- All 120 individual raw PNGs (60 outer butter-cookie frames + 60 inner scalloped icing fills)
- Interactive background toggle (Patisserie / Dark / Light / Checker), pastel tint picker,
  shadow toggle, zoom slider, and filename/level search.
"""
import base64
import json
from pathlib import Path
from PIL import Image

ROOT = Path("/Users/echo/workspace/CocosGames/ScrewOut")
BOARDS_DIR = ROOT / "assets" / "resources" / "sprites" / "boards"
LEVELS_DIR = ROOT / "assets" / "resources" / "levels"
OUT_STORE = ROOT / "store_assets" / "board_sheet.html"
OUT_WEB = ROOT / "build" / "web-mobile" / "board_sheet.html"


def to_data_uri(path: Path) -> str:
    return "data:image/png;base64," + base64.b64encode(path.read_bytes()).decode("ascii")


def main():
    pairs = {}
    sprite_levels = {}
    frame_set = set()
    fill_set = set()

    for lp in sorted(LEVELS_DIR.glob("lv_*.json")):
        lv_num = lp.stem.replace("lv_", "")
        lv = json.loads(lp.read_text(encoding="utf-8"))
        for layer in lv.get("layers", []):
            for b in layer.get("boards", []):
                fs = b.get("frameSprite")
                bs = b.get("boardSprite")
                if fs:
                    frame_set.add(fs)
                    sprite_levels.setdefault(fs, set()).add(lv_num)
                if bs:
                    fill_set.add(bs)
                    sprite_levels.setdefault(bs, set()).add(lv_num)
                if fs and bs:
                    key = f"{fs}__{bs}"
                    if key not in pairs:
                        pairs[key] = {
                            "frame": fs,
                            "fill": bs,
                            "boardPos": b.get("boardPos", [0, 0]),
                            "size": b.get("size", [0, 0]),
                            "boardSize": b.get("boardSize", [0, 0]),
                            "boardAngle": b.get("boardAngle", 0),
                            "levels": set(),
                        }
                    pairs[key]["levels"].add(lv_num)

    # Load all PNGs in boards/
    sprites_data = {}
    total_bytes = 0
    for p in sorted(BOARDS_DIR.glob("b_*.png")):
        name = p.stem
        sz_bytes = p.stat().st_size
        total_bytes += sz_bytes
        with Image.open(p) as im:
            w, h = im.size
        role = "frame" if name in frame_set else ("fill" if name in fill_set else "other")
        sprites_data[name] = {
            "name": name,
            "role": role,
            "w": w,
            "h": h,
            "kb": round(sz_bytes / 1024.0, 1),
            "levels": sorted(sprite_levels.get(name, set()), key=lambda x: int(x) if x.isdigit() else 9999)[:8],
            "uri": to_data_uri(p),
        }

    pair_list = []
    for k, v in sorted(pairs.items()):
        if v["frame"] in sprites_data and v["fill"] in sprites_data:
            pair_list.append({
                "frame": v["frame"],
                "fill": v["fill"],
                "size": v["size"],
                "boardSize": v["boardSize"],
                "boardPos": v["boardPos"],
                "boardAngle": v["boardAngle"],
                "levels": sorted(v["levels"], key=lambda x: int(x) if x.isdigit() else 9999)[:8],
                "levelCount": len(v["levels"]),
            })

    payload = {
        "totalSprites": len(sprites_data),
        "frameCount": len(frame_set),
        "fillCount": len(fill_set),
        "pairCount": len(pair_list),
        "totalMB": round(total_bytes / (1024 * 1024), 2),
        "sprites": sprites_data,
        "pairs": pair_list,
    }

    html = f"""<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>ScrewOut Board Inspection Sheet ({len(sprites_data)} Sprites)</title>
<style>
  :root {{
    --bg: #fceef2;
    --card: #ffffff;
    --ink: #3b1c2a;
    --muted: #7c5667;
    --border: #ecd4dc;
    --accent: #e06a92;
  }}
  * {{ box-sizing: border-box; }}
  body {{
    margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    background: var(--bg); color: var(--ink);
  }}
  header {{
    position: sticky; top: 0; z-index: 20;
    background: rgba(255,255,255,0.94); backdrop-filter: blur(10px);
    border-bottom: 1px solid var(--border);
    padding: 12px 20px; display: flex; flex-wrap: wrap; gap: 12px; align-items: center; justify-content: space-between;
  }}
  h1 {{ margin: 0; font-size: 18px; }}
  .stats {{ font-size: 13px; color: var(--muted); }}
  .controls {{ display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }}
  button, select, input {{
    font-size: 13px; padding: 6px 10px; border-radius: 8px;
    border: 1px solid var(--border); background: #fff; color: var(--ink); cursor: pointer;
  }}
  button.active {{ background: var(--accent); color: #fff; border-color: var(--accent); font-weight: 600; }}
  .swatch {{
    width: 24px; height: 24px; border-radius: 50%; border: 2px solid #fff;
    box-shadow: 0 0 0 1px rgba(0,0,0,0.2); padding: 0;
  }}
  .swatch.active {{ box-shadow: 0 0 0 2px var(--ink); transform: scale(1.1); }}
  main {{ padding: 18px 20px 60px; }}
  .grid {{
    display: grid; grid-template-columns: repeat(auto-fill, minmax(var(--card-w, 220px), 1fr));
    gap: 14px;
  }}
  .card {{
    background: var(--card); border: 1px solid var(--border); border-radius: 14px;
    overflow: hidden; box-shadow: 0 2px 8px rgba(74, 21, 48, 0.06);
    display: flex; flex-direction: column;
  }}
  .stage {{
    height: var(--stage-h, 190px);
    display: flex; align-items: center; justify-content: center;
    position: relative; padding: 14px; overflow: hidden;
  }}
  .bg-patisserie .stage {{ background: #fceef2; }}
  .bg-dark .stage {{ background: #161820; }}
  .bg-white .stage {{ background: #ffffff; }}
  .bg-checker .stage {{
    background-image: linear-gradient(45deg, #e2e2e2 25%, transparent 25%),
      linear-gradient(-45deg, #e2e2e2 25%, transparent 25%),
      linear-gradient(45deg, transparent 75%, #e2e2e2 75%),
      linear-gradient(-45deg, transparent 75%, #e2e2e2 75%);
    background-size: 16px 16px;
    background-position: 0 0, 0 8px, 8px -8px, -8px 0;
    background-color: #f8f8f8;
  }}
  .stage img {{ max-width: 100%; max-height: 100%; object-fit: contain; display: block; }}
  .pair-wrap {{
    position: relative; width: 100%; height: 100%;
    display: flex; align-items: center; justify-content: center;
  }}
  .pair-wrap canvas {{ max-width: 100%; max-height: 100%; object-fit: contain; }}
  .meta {{
    padding: 8px 10px; border-top: 1px solid var(--border);
    font-size: 12px; line-height: 1.45;
  }}
  .meta .name {{ font-weight: 700; font-family: ui-monospace, SFMono-Regular, monospace; font-size: 12px; }}
  .meta .sub {{ color: var(--muted); display: flex; justify-content: space-between; gap: 6px; }}
  .badge {{
    display: inline-block; font-size: 10px; padding: 1px 6px; border-radius: 999px;
    font-weight: 600; text-transform: uppercase;
  }}
  .badge.frame {{ background: #f8e1c4; color: #7a3e0a; }}
  .badge.fill {{ background: #f8d8e6; color: #7e2049; }}
  .badge.pair {{ background: #d9f2e6; color: #165e3d; }}
</style>
</head>
<body class="bg-patisserie">
<header>
  <div>
    <h1>ScrewOut Board Inspection Sheet</h1>
    <div class="stats" id="stats"></div>
  </div>
  <div class="controls">
    <button id="btn-pairs" class="active" onclick="setMode('pairs')">组合效果 (60)</button>
    <button id="btn-frames" onclick="setMode('frames')">饼干外框 (60)</button>
    <button id="btn-fills" onclick="setMode('fills')">糖霜内层 (60)</button>
    <button id="btn-all" onclick="setMode('all')">全部 120 张</button>
    <select id="bg-sel" onchange="setBg(this.value)">
      <option value="bg-patisserie">甜品粉底</option>
      <option value="bg-dark">纯黑底（查白边）</option>
      <option value="bg-white">纯白底</option>
      <option value="bg-checker">透明棋盘格</option>
    </select>
    <label style="font-size:12px;display:flex;align-items:center;gap:4px;">
      <input type="checkbox" id="chk-shadow" checked onchange="render()" /> 3D投影
    </label>
    <div id="swatches" style="display:flex;gap:5px;align-items:center;" title="糖霜染色预览"></div>
    <input id="search" type="search" placeholder="搜索文件名或关卡..." oninput="render()" style="width:155px;" />
  </div>
</header>
<main>
  <div class="grid" id="grid"></div>
</main>
<script>
const DATA = {json.dumps(payload, ensure_ascii=False)};
const TINTS = [
  {{ name: '草莓粉', hex: '#F9A8C9' }},
  {{ name: '薄荷绿', hex: '#B4E6A8' }},
  {{ name: '天空蓝', hex: '#A8D8F8' }},
  {{ name: '奶油黄', hex: '#FCE39C' }},
  {{ name: '香芋紫', hex: '#D4B8F8' }},
  {{ name: '蜜桃橙', hex: '#FBC39C' }},
  {{ name: '原色白', hex: '#FFFFFF' }},
];
let mode = 'pairs';
let activeTint = TINTS[0].hex;
const imgCache = new Map();

function getImage(uri) {{
  if (imgCache.has(uri)) return imgCache.get(uri);
  const p = new Promise((res) => {{
    const im = new Image();
    im.onload = () => res(im);
    im.src = uri;
  }});
  imgCache.set(uri, p);
  return p;
}}

function hexToRgb(hex) {{
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}}

async function drawPairCanvas(canvas, pair, frameSp, fillSp, tintHex, withShadow) {{
  const [fIm, bIm] = await Promise.all([getImage(frameSp.uri), getImage(fillSp.uri)]);
  const fw = Math.round(pair.size?.[0] || fIm.width);
  const fh = Math.round(pair.size?.[1] || fIm.height);
  const bw = Math.round(pair.boardSize?.[0] || bIm.width);
  const bh = Math.round(pair.boardSize?.[1] || bIm.height);
  const bxOff = pair.boardPos?.[0] || 0;
  const byOff = -(pair.boardPos?.[1] || 0); // Cocos +Y is up, Canvas +Y is down
  const rad = -((pair.boardAngle || 0) * Math.PI) / 180; // Cocos +angle is CCW

  const pad = 24;
  const maxDim = Math.max(fw, fh, bw, bh);
  const w = Math.max(fw, Math.ceil(Math.abs(bw * Math.cos(rad)) + Math.abs(bh * Math.sin(rad)))) + pad * 2;
  const h = Math.max(fh, Math.ceil(Math.abs(bw * Math.sin(rad)) + Math.abs(bh * Math.cos(rad)))) + pad * 2;
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, w, h);

  const cx = w / 2;
  const cy = h / 2;

  if (withShadow) {{
    const sh = document.createElement('canvas');
    sh.width = fw; sh.height = fh;
    const sctx = sh.getContext('2d');
    sctx.drawImage(fIm, 0, 0, fw, fh);
    sctx.globalCompositeOperation = 'source-in';
    sctx.fillStyle = 'rgba(84, 36, 18, 0.34)';
    sctx.fillRect(0, 0, fw, fh);
    ctx.drawImage(sh, cx - fw / 2 + 6, cy - fh / 2 + 10);
  }}

  ctx.drawImage(fIm, cx - fw / 2, cy - fh / 2, fw, fh);

  // Tint inner fill (multiply like Cocos Sprite.color)
  const tintC = document.createElement('canvas');
  tintC.width = bIm.width; tintC.height = bIm.height;
  const tctx = tintC.getContext('2d');
  tctx.drawImage(bIm, 0, 0);
  if (tintHex !== '#FFFFFF') {{
    const [tr, tg, tb] = hexToRgb(tintHex);
    const id = tctx.getImageData(0, 0, tintC.width, tintC.height);
    const d = id.data;
    for (let i = 0; i < d.length; i += 4) {{
      if (d[i + 3] === 0) continue;
      d[i] = (d[i] * tr) / 255;
      d[i + 1] = (d[i + 1] * tg) / 255;
      d[i + 2] = (d[i + 2] * tb) / 255;
    }}
    tctx.putImageData(id, 0, 0);
  }}
  ctx.save();
  ctx.translate(cx + bxOff, cy + byOff);
  ctx.rotate(rad);
  ctx.drawImage(tintC, -bw / 2, -bh / 2, bw, bh);
  ctx.restore();
}}

function setMode(m) {{
  mode = m;
  for (const id of ['pairs', 'frames', 'fills', 'all']) {{
    document.getElementById('btn-' + id).classList.toggle('active', id === m);
  }}
  render();
}}

function setBg(cls) {{
  document.body.className = cls;
}}

function initSwatches() {{
  const box = document.getElementById('swatches');
  TINTS.forEach((t) => {{
    const b = document.createElement('button');
    b.className = 'swatch' + (t.hex === activeTint ? ' active' : '');
    b.style.background = t.hex;
    b.title = t.name;
    b.onclick = () => {{
      activeTint = t.hex;
      document.querySelectorAll('.swatch').forEach(el => el.classList.remove('active'));
      b.classList.add('active');
      if (mode !== 'pairs') setMode('pairs');
      else render();
    }};
    box.appendChild(b);
  }});
}}

function render() {{
  const q = document.getElementById('search').value.trim().toLowerCase();
  const withShadow = document.getElementById('chk-shadow').checked;
  const grid = document.getElementById('grid');
  grid.innerHTML = '';

  document.getElementById('stats').textContent =
    `共 ${{DATA.totalSprites}} 张图（${{DATA.frameCount}} 外框 + ${{DATA.fillCount}} 内层，${{DATA.pairCount}} 组配对）· 总磁盘占用 ${{DATA.totalMB}} MB`;

  if (mode === 'pairs') {{
    const list = DATA.pairs.filter(p => !q || p.frame.includes(q) || p.fill.includes(q) || p.levels.some(l => ('lv' + l).includes(q) || l === q));
    list.forEach((p, idx) => {{
      const fSp = DATA.sprites[p.frame];
      const bSp = DATA.sprites[p.fill];
      const card = document.createElement('div');
      card.className = 'card';
      card.innerHTML = `
        <div class="stage"><div class="pair-wrap"><canvas></canvas></div></div>
        <div class="meta">
          <div class="name">#${{idx + 1}} ${{p.frame}} + ${{p.fill}}</div>
          <div class="sub">
            <span><span class="badge pair">pair</span> ${{fSp.w}}×${{fSp.h}}</span>
            <span>${{(fSp.kb + bSp.kb).toFixed(1)}} KB · Lv ${{p.levels.slice(0,3).join(',')}}</span>
          </div>
        </div>`;
      grid.appendChild(card);
      drawPairCanvas(card.querySelector('canvas'), p, fSp, bSp, activeTint, withShadow);
    }});
    return;
  }}

  const all = Object.values(DATA.sprites).filter(s => {{
    if (mode === 'frames' && s.role !== 'frame') return false;
    if (mode === 'fills' && s.role !== 'fill') return false;
    if (q && !s.name.includes(q) && !s.levels.some(l => ('lv' + l).includes(q) || l === q)) return false;
    return true;
  }});

  all.forEach((s, idx) => {{
    const card = document.createElement('div');
    card.className = 'card';
    card.innerHTML = `
      <div class="stage"><img src="${{s.uri}}" alt="${{s.name}}" /></div>
      <div class="meta">
        <div class="name">#${{idx + 1}} ${{s.name}}.png</div>
        <div class="sub">
          <span><span class="badge ${{s.role}}">${{s.role}}</span> ${{s.w}}×${{s.h}}</span>
          <span>${{s.kb}} KB · Lv ${{s.levels.slice(0,3).join(',')}}</span>
        </div>
      </div>`;
    grid.appendChild(card);
  }});
}}

initSwatches();
render();
</script>
</body>
</html>
"""
    OUT_STORE.parent.mkdir(parents=True, exist_ok=True)
    OUT_STORE.write_text(html, encoding="utf-8")
    if OUT_WEB.parent.exists():
        OUT_WEB.write_text(html, encoding="utf-8")
    print(f"Generated board sheet HTML ({len(sprites_data)} sprites, {len(pair_list)} pairs, {payload['totalMB']} MB raw boards):")
    print(f"  -> {OUT_STORE} ({round(OUT_STORE.stat().st_size / 1024, 1)} KB)")
    if OUT_WEB.exists():
        print(f"  -> {OUT_WEB} ({round(OUT_WEB.stat().st_size / 1024, 1)} KB)")


if __name__ == "__main__":
    main()
