#!/usr/bin/env node
/**
 * Multi-Viewport E2E Playtest, Boot Splash Trace, Zero-Flash & Scene-Graph QA for ScrewOut: Sweet Jam.
 *
 * Verifies across 9:16 (750x1334, 390x844), 19.5:9 (412x915), and 3:4 (768x1024):
 *   - HTTP 204 for /favicon.ico (zero >= 400 HTTP responses)
 *   - Zero console.error and zero pageerror
 *   - Boot splash trace from initial navigation (before __gameReady): NORTHEND GAMES displays ONCE (never 0x or 2x)
 *   - Continuous screencast frame capture across Home -> Settings -> Close -> Gallery -> Close ->
 *     Play -> Pause -> Resume -> Win -> Crafting -> Hold-to-Shoot (until btn_next active) -> Next Level:
 *     ZERO intermediate white/cream (#FFF5F7) or solid black/navy (#0F172A) flash frames
 *   - Scene-graph checks on every screen:
 *     * Every active Label with configured UITransform width > 95 preserves actualFontSize >= fontSize * 0.85
 *     * game_logo aspect ratio matches spriteFrame.originalSize within 1%, no wood_frame overlap or top clipping
 *     * Pill button icon & label rects do not overlap and stay cleanly inside pill bounds
 *     * MY ART icon & label rects do not overlap (MenuScreen & PaintScreen)
 *   - Deterministic Tray-Full Lose -> Free Revive (Ad) -> Resume -> Try Again Restart
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');
const BUILD_DIR = path.join(PROJECT_ROOT, 'build', 'web-mobile');
const OUT_DIR = path.join(PROJECT_ROOT, 'store_assets', 'qa_playtest');
const REPORT_PATH = path.join(OUT_DIR, 'qa_report.json');

const require = createRequire(import.meta.url);
const puppeteer = require('/Users/echo/workspace/CocosGames/Liquid1024/node_modules/puppeteer-core');
const CHROME_PATH = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

const VIEWPORTS = [
    { id: '9_16', label: '750x1334 (9:16)', width: 750, height: 1334, deviceScaleFactor: 1, isMobile: true, hasTouch: true },
    { id: '9_16_mobile', label: '390x844 (9:16 mobile)', width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
    { id: '19_5_9', label: '412x915 (19.5:9)', width: 412, height: 915, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
    { id: '3_4', label: '768x1024 (3:4)', width: 768, height: 1024, deviceScaleFactor: 1, isMobile: true, hasTouch: true },
];

const MIME = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.mjs': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.mp3': 'audio/mpeg',
    '.wasm': 'application/wasm',
    '.atlas': 'text/plain; charset=utf-8',
    '.ttf': 'font/ttf',
    '.plist': 'application/xml; charset=utf-8',
};

function startServer(rootDir) {
    return new Promise((resolve, reject) => {
        const server = http.createServer((req, res) => {
            const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
            if (urlPath === '/favicon.ico') {
                res.writeHead(204);
                res.end();
                return;
            }
            const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
            const full = path.join(rootDir, rel);
            if (!full.startsWith(rootDir) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
                res.writeHead(404);
                res.end('Not Found');
                return;
            }
            res.writeHead(200, { 'Content-Type': MIME[path.extname(full).toLowerCase()] || 'application/octet-stream' });
            fs.createReadStream(full).pipe(res);
        });
        server.on('error', reject);
        server.listen(0, '127.0.0.1', () => {
            const addr = server.address();
            resolve({ server, url: `http://127.0.0.1:${addr.port}/` });
        });
    });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function assert(cond, msg) {
    if (!cond) throw new Error(msg);
}

function decodePngPixels(buf) {
    let off = 8;
    let width = 0;
    let height = 0;
    let colorType = 6;
    const idat = [];
    while (off < buf.length) {
        const len = buf.readUInt32BE(off);
        const type = buf.subarray(off + 4, off + 8).toString('ascii');
        const data = buf.subarray(off + 8, off + 8 + len);
        off += 12 + len;
        if (type === 'IHDR') {
            width = data.readUInt32BE(0);
            height = data.readUInt32BE(4);
            colorType = data[9];
        } else if (type === 'IDAT') {
            idat.push(data);
        } else if (type === 'IEND') {
            break;
        }
    }
    const bpp = colorType === 2 ? 3 : 4;
    const raw = zlib.inflateSync(Buffer.concat(idat));
    const stride = width * bpp;
    const px = Buffer.alloc(height * stride);
    const paeth = (a, b, c) => {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        if (pa <= pb && pa <= pc) return a;
        if (pb <= pc) return b;
        return c;
    };
    for (let y = 0; y < height; y++) {
        const ft = raw[y * (stride + 1)];
        const rIn = y * (stride + 1) + 1;
        const rOut = y * stride;
        for (let x = 0; x < stride; x++) {
            const v = raw[rIn + x];
            const a = x >= bpp ? px[rOut + x - bpp] : 0;
            const b = y > 0 ? px[rOut - stride + x] : 0;
            const c = (x >= bpp && y > 0) ? px[rOut - stride + x - bpp] : 0;
            if (ft === 1) px[rOut + x] = (v + a) & 255;
            else if (ft === 2) px[rOut + x] = (v + b) & 255;
            else if (ft === 3) px[rOut + x] = (v + ((a + b) >> 1)) & 255;
            else if (ft === 4) px[rOut + x] = (v + paeth(a, b, c)) & 255;
            else px[rOut + x] = v;
        }
    }
    return { width, height, bpp, px };
}

function analyzeFramePixels(buf) {
    const { width, height, bpp, px } = decodePngPixels(buf);

    // Center 60%x60% region for flash & splash logo detection
    let crimson = 0;
    let centerCream = 0;
    let centerDark = 0;
    let centerCount = 0;
    let lumaSum = 0;
    let lumaSqSum = 0;

    const x0 = Math.floor(width * 0.20);
    const x1 = Math.floor(width * 0.80);
    const y0 = Math.floor(height * 0.20);
    const y1 = Math.floor(height * 0.80);
    const step = Math.max(2, Math.floor(Math.min(width, height) / 140));

    for (let y = y0; y < y1; y += step) {
        for (let x = x0; x < x1; x += step) {
            const i = (y * width + x) * bpp;
            const r = px[i];
            const g = px[i + 1];
            const b = px[i + 2];
            centerCount++;
            if (r > 180 && g < 80 && b < 90) crimson++;
            if (r >= 242 && g >= 232 && b >= 234) centerCream++;
            if (r <= 28 && g <= 34 && b <= 54) centerDark++;
            const luma = 0.299 * r + 0.587 * g + 0.114 * b;
            lumaSum += luma;
            lumaSqSum += luma * luma;
        }
    }

    // Top band (4%..18% height) for splash background check (#FFF5F7)
    let topCream = 0;
    let topCount = 0;
    for (let y = Math.floor(height * 0.04); y < Math.floor(height * 0.18); y += step) {
        for (let x = Math.floor(width * 0.15); x < Math.floor(width * 0.85); x += step) {
            const i = (y * width + x) * bpp;
            topCount++;
            if (px[i] >= 242 && px[i + 1] >= 232 && px[i + 2] >= 234) topCream++;
        }
    }

    const meanLuma = lumaSum / Math.max(1, centerCount);
    const variance = Math.max(0, lumaSqSum / Math.max(1, centerCount) - meanLuma * meanLuma);
    const lumaStdDev = Math.sqrt(variance);

    return {
        crimsonPct: (crimson * 100) / Math.max(1, centerCount),
        centerCreamPct: (centerCream * 100) / Math.max(1, centerCount),
        centerDarkPct: (centerDark * 100) / Math.max(1, centerCount),
        topCreamPct: (topCream * 100) / Math.max(1, topCount),
        lumaStdDev,
    };
}

function countSplashSegments(bootFrames) {
    // A splash frame shows NORTHEND crimson capsule centered on clean #FFF5F7 background
    const isSplash = (f) => f.crimsonPct >= 2.0 && f.topCreamPct >= 92.0;
    const segments = [];
    let current = null;
    for (let i = 0; i < bootFrames.length; i++) {
        if (isSplash(bootFrames[i])) {
            if (!current) current = { startIdx: i, endIdx: i, count: 1, maxCrimsonPct: bootFrames[i].crimsonPct };
            else {
                current.endIdx = i;
                current.count++;
                current.maxCrimsonPct = Math.max(current.maxCrimsonPct, bootFrames[i].crimsonPct);
            }
        } else if (current) {
            if (current.count >= 2) segments.push(current);
            current = null;
        }
    }
    if (current && current.count >= 2) segments.push(current);
    return segments;
}

async function getCanvasRect(page) {
    const rect = await page.evaluate(() => {
        const c = document.querySelector('canvas');
        if (!c) return null;
        const r = c.getBoundingClientRect();
        return { left: r.left, top: r.top, width: r.width, height: r.height };
    });
    assert(rect && rect.width > 0 && rect.height > 0, 'Canvas bounding rect missing or zero-sized');
    return rect;
}

function toClientPoint(canvasRect, nx, ny) {
    return {
        x: canvasRect.left + nx * canvasRect.width,
        y: canvasRect.top + (1 - ny) * canvasRect.height,
    };
}

async function resolveUiTarget(page, aliases) {
    const list = Array.isArray(aliases) ? aliases : [aliases];
    const result = await page.evaluate((names) => {
        const api = window.__SCREW_OUT__;
        if (!api || typeof api.getUiTarget !== 'function') return { error: 'getUiTarget unavailable' };
        for (const name of names) {
            const t = api.getUiTarget(name);
            if (t && typeof t.nx === 'number' && typeof t.ny === 'number') {
                return { name, target: t };
            }
        }
        return { error: `No UI target found for [${names.join(', ')}]` };
    }, list);

    if (result.error) throw new Error(result.error);
    const { nx, ny } = result.target;
    assert(
        nx >= 0.01 && nx <= 0.99 && ny >= 0.01 && ny <= 0.99,
        `Target '${result.name}' out of visible viewport bounds: nx=${nx.toFixed(3)}, ny=${ny.toFixed(3)}`,
    );
    return result;
}

async function clickUiTarget(page, aliases, delayAfterMs = 350) {
    const resolved = await resolveUiTarget(page, aliases);
    const rect = await getCanvasRect(page);
    const pt = toClientPoint(rect, resolved.target.nx, resolved.target.ny);
    await page.mouse.click(pt.x, pt.y);
    if (delayAfterMs > 0) await sleep(delayAfterMs);
    return { ...resolved, clientPoint: pt };
}

async function readStoredSave(page) {
    return page.evaluate(() => {
        const rawV2 = localStorage.getItem('screw_out_save_v2');
        if (rawV2) {
            try {
                const parsed = JSON.parse(rawV2);
                return { key: 'screw_out_save_v2', raw: parsed, data: parsed?.data || parsed };
            } catch {
                return { key: 'screw_out_save_v2', raw: rawV2, data: null };
            }
        }
        const rawV1 = localStorage.getItem('screw_out_clean_v1');
        if (rawV1) {
            try {
                return { key: 'screw_out_clean_v1', raw: JSON.parse(rawV1), data: JSON.parse(rawV1) };
            } catch {
                return { key: 'screw_out_clean_v1', raw: rawV1, data: null };
            }
        }
        return null;
    });
}

async function waitForReady(page, errors = []) {
    const deadline = Date.now() + 35000;
    while (Date.now() < deadline) {
        if (errors.length > 0) {
            throw new Error(`Runtime errors before ready: ${errors.join('; ')}`);
        }
        const ok = await page.evaluate(
            () => window.__gameReady === true && Boolean(window.__SCREW_OUT__ && window.__SCREW_OUT__.ready === true),
        );
        if (ok) {
            await sleep(450);
            return;
        }
        await sleep(120);
    }
    throw new Error(`Timed out after 35000ms waiting for __gameReady && __SCREW_OUT__.ready (errors=${errors.join('; ')})`);
}

async function assertSceneGraphHealth(page, vpId, screenTag, options = {}) {
    const check = await page.evaluate((opts) => {
        const cc = window.cc;
        if (!cc || !cc.director) return { error: 'cc.director unavailable' };
        const scene = cc.director.getScene();
        if (!scene) return { error: 'No active scene' };

        const canvasNode = scene.getChildByName('Canvas');
        const canvasUi = canvasNode?.getComponent('cc.UITransform');
        const canvasBox = canvasUi ? canvasUi.getBoundingBoxToWorld() : { x: 0, y: 0, width: 750, height: 1334 };

        const isEffectivelyVisible = (node) => {
            if (!node || !node.isValid || !node.activeInHierarchy) return false;
            if (Math.abs(node.worldScale.x) <= 0.01 || Math.abs(node.worldScale.y) <= 0.01) return false;
            let cur = node;
            while (cur) {
                const op = cur.getComponent('cc.UIOpacity');
                if (op && op.enabled && op.opacity <= 5) return false;
                cur = cur.parent;
            }
            return true;
        };

        const rectsOverlap = (a, b, pad = 0.5) => (
            a.x + pad < b.x + b.width &&
            a.x + a.width - pad > b.x &&
            a.y + pad < b.y + b.height &&
            a.y + a.height - pad > b.y
        );

        const rectInside = (inner, outer, tol = 1.5) => (
            inner.x >= outer.x - tol &&
            inner.x + inner.width <= outer.x + outer.width + tol &&
            inner.y >= outer.y - tol &&
            inner.y + inner.height <= outer.y + outer.height + tol
        );

        const failures = [];
        const labelChecks = [];

        // 1. Check every active Label with configured width > 95 preserves actualFontSize >= fontSize * 0.85
        const walkLabels = (node) => {
            if (!node.activeInHierarchy) return;
            const lbl = node.getComponent('cc.Label');
            const ui = node.getComponent('cc.UITransform');
            if (lbl && ui && isEffectivelyVisible(node)) {
                const text = (lbl.string || '').trim();
                if (text.length > 0 && ui.width > 95) {
                    const ratio = lbl.actualFontSize / Math.max(1, lbl.fontSize);
                    labelChecks.push({
                        path: `${node.parent?.name || ''}/${node.name}`,
                        text,
                        w: Math.round(ui.width * 100) / 100,
                        h: Math.round(ui.height * 100) / 100,
                        fontSize: lbl.fontSize,
                        actualFontSize: Math.round(lbl.actualFontSize * 100) / 100,
                    });
                    if (lbl.actualFontSize < lbl.fontSize * 0.85) {
                        failures.push(
                            `Label '${node.parent?.name}/${node.name}' ("${text}") shrunk: actualFontSize=${lbl.actualFontSize.toFixed(2)} < 0.85*${lbl.fontSize} (ui=${ui.width.toFixed(1)}x${ui.height.toFixed(1)})`,
                        );
                    }
                }
            }
            for (const c of node.children) walkLabels(c);
        };
        walkLabels(scene);

        // 2. Check pill buttons (icon & label non-overlapping and inside pill bounds)
        const pillButtonChecks = [];
        const inspectPillButton = (btnNode) => {
            if (!btnNode || !isEffectivelyVisible(btnNode)) return;
            const visualNode = btnNode.getChildByName('bg') || btnNode;
            const pillUi = visualNode.getComponent('cc.UITransform');
            const lblNode = visualNode.getChildByName('label');
            const lblUi = lblNode?.getComponent('cc.UITransform');
            if (!pillUi || !lblUi || !isEffectivelyVisible(lblNode)) return;

            const pillBox = pillUi.getBoundingBoxToWorld();
            const lblBox = lblUi.getBoundingBoxToWorld();
            const iconNode = visualNode.getChildByName('icon');
            const iconUi = iconNode && isEffectivelyVisible(iconNode) ? iconNode.getComponent('cc.UITransform') : null;
            const iconBox = iconUi ? iconUi.getBoundingBoxToWorld() : null;

            if (!rectInside(lblBox, pillBox, 2.0)) {
                failures.push(`Pill '${btnNode.name}' label escapes pill bounds: lbl=${JSON.stringify(lblBox)} pill=${JSON.stringify(pillBox)}`);
            }
            if (iconBox) {
                if (!rectInside(iconBox, pillBox, 0.5)) {
                    failures.push(`Pill '${btnNode.name}' icon escapes pill bounds: icon=${JSON.stringify(iconBox)} pill=${JSON.stringify(pillBox)}`);
                }
                if (rectsOverlap(iconBox, lblBox, 0.5)) {
                    failures.push(`Pill '${btnNode.name}' icon overlaps label: icon=${JSON.stringify(iconBox)} lbl=${JSON.stringify(lblBox)}`);
                }
            }
            pillButtonChecks.push({ name: btnNode.name, hasIcon: Boolean(iconBox) });
        };

        const uiRoot = canvasNode?.getChildByName('AppRoot')?.getChildByName('UI');
        const scanButtons = (node) => {
            if (!node || !node.activeInHierarchy) return;
            const visual = node.getChildByName('bg') || node;
            const sp = visual.getComponent('cc.Sprite');
            const sfName = sp?.spriteFrame?.name || '';
            if (sfName.startsWith('btn_pill_') || sfName === 'btn_play_cta') {
                inspectPillButton(node);
            }
            for (const c of node.children) scanButtons(c);
        };
        if (uiRoot) scanButtons(uiRoot);

        // 3. MenuScreen checks: game_logo aspect ratio, no overlap with wood_frame, no top clipping, MY ART icon/label non-overlap
        let logoCheck = null;
        if (opts.checkMenu) {
            const menu = uiRoot?.getChildByName('GbzMenuLayer');
            if (!menu || !isEffectivelyVisible(menu)) {
                failures.push('MenuScreen GbzMenuLayer not visible');
            } else {
                const logo = menu.getChildByName('game_logo');
                const wood = menu.getChildByName('wood_frame');
                const logoUi = logo?.getComponent('cc.UITransform');
                const logoSp = logo?.getComponent('cc.Sprite');
                const woodUi = wood?.getComponent('cc.UITransform');
                if (!logoUi || !logoSp?.spriteFrame || !woodUi) {
                    failures.push('Missing game_logo or wood_frame components');
                } else {
                    const origW = logoSp.spriteFrame.originalSize.width;
                    const origH = logoSp.spriteFrame.originalSize.height;
                    const origAspect = origW / Math.max(1, origH);
                    const renAspect = logoUi.width / Math.max(1, logoUi.height);
                    const aspectDiff = Math.abs(renAspect - origAspect) / Math.max(0.0001, origAspect);
                    if (aspectDiff > 0.01) {
                        failures.push(`game_logo aspect diff ${(aspectDiff * 100).toFixed(2)}% > 1% (${logoUi.width}x${logoUi.height} vs ${origW}x${origH})`);
                    }
                    const logoBox = logoUi.getBoundingBoxToWorld();
                    const woodBox = woodUi.getBoundingBoxToWorld();
                    if (rectsOverlap(logoBox, woodBox, 0.5)) {
                        failures.push(`game_logo overlaps wood_frame: logo=${JSON.stringify(logoBox)} wood=${JSON.stringify(woodBox)}`);
                    }
                    if (logoBox.y + logoBox.height > canvasBox.y + canvasBox.height + 0.5) {
                        failures.push(`game_logo clips viewport top: logoTop=${(logoBox.y + logoBox.height).toFixed(1)} > canvasTop=${(canvasBox.y + canvasBox.height).toFixed(1)}`);
                    }
                    logoCheck = {
                        w: logoUi.width,
                        h: logoUi.height,
                        origW,
                        origH,
                        aspectDiffPct: +(aspectDiff * 100).toFixed(3),
                        gapToWood: +(logoBox.y - (woodBox.y + woodBox.height)).toFixed(1),
                        topMargin: +((canvasBox.y + canvasBox.height) - (logoBox.y + logoBox.height)).toFixed(1),
                    };
                }

                const galBtn = menu.getChildByName('bottom_row')?.getChildByName('btn_gallery');
                const galIconBox = galBtn?.getChildByName('icon')?.getComponent('cc.UITransform')?.getBoundingBoxToWorld();
                const galLblBox = galBtn?.getChildByName('g_lbl')?.getComponent('cc.UITransform')?.getBoundingBoxToWorld();
                if (!galIconBox || !galLblBox) {
                    failures.push('MenuScreen MY ART icon/label missing');
                } else if (rectsOverlap(galIconBox, galLblBox, 0.0)) {
                    failures.push(`MenuScreen MY ART icon overlaps label: icon=${JSON.stringify(galIconBox)} lbl=${JSON.stringify(galLblBox)}`);
                }
            }
        }

        // 4. PaintScreen MY ART icon/label non-overlap
        if (opts.checkPaint) {
            const paint = uiRoot?.getChildByName('GbzPaintLayer');
            if (!paint || !isEffectivelyVisible(paint)) {
                failures.push('PaintScreen GbzPaintLayer not visible');
            } else {
                const pGal = paint.getChildByName('paint_gallery');
                const pIconBox = pGal?.getChildByName('icon')?.getComponent('cc.UITransform')?.getBoundingBoxToWorld();
                const pLblBox = pGal?.getChildByName('gl')?.getComponent('cc.UITransform')?.getBoundingBoxToWorld();
                if (!pIconBox || !pLblBox) {
                    failures.push('PaintScreen MY ART icon/label missing');
                } else if (rectsOverlap(pIconBox, pLblBox, 0.0)) {
                    failures.push(`PaintScreen MY ART icon overlaps label: icon=${JSON.stringify(pIconBox)} lbl=${JSON.stringify(pLblBox)}`);
                }
            }
        }

        return {
            failures,
            labelCount: labelChecks.length,
            pillButtonCount: pillButtonChecks.length,
            logoCheck,
        };
    }, options);

    if (check.error) {
        throw new Error(`[${vpId}:${screenTag}] Scene-graph inspect error: ${check.error}`);
    }
    assert(
        check.failures.length === 0,
        `[${vpId}:${screenTag}] Scene-graph layout failures:\n  - ${check.failures.join('\n  - ')}`,
    );
    return check;
}

async function triggerDeterministicLose(page) {
    // Load Level 4 (dense multi-color top layer where non-matching unblocked screws are plentiful)
    await page.evaluate(() => window.__SCREW_OUT__.startLevel(4));
    await sleep(950);

    const rect = await getCanvasRect(page);
    const t0 = Date.now();

    while (Date.now() - t0 < 60000) {
        const st = await page.evaluate(() => window.__SCREW_OUT__.getState());
        if (st?.status === 'LOSE') return true;
        if (st?.trayFull) {
            await sleep(700);
            const afterFlight = await page.evaluate(() => window.__SCREW_OUT__.getState());
            if (afterFlight?.status === 'LOSE') return true;
        }
        if (st?.status === 'WIN') {
            await page.evaluate(() => window.__SCREW_OUT__.startLevel(4));
            await sleep(950);
            continue;
        }

        const explicitNonMatch = await page.evaluate(() => {
            const api = window.__SCREW_OUT__;
            if (typeof api.getNonMatchingMove === 'function') return api.getNonMatchingMove();
            if (typeof api.getBestMove === 'function') {
                const mv = api.getBestMove();
                if (mv && mv.reason === 'tray') return mv;
            }
            return null;
        });

        if (explicitNonMatch) {
            const pt = toClientPoint(rect, explicitNonMatch.nx, explicitNonMatch.ny);
            await page.mouse.click(pt.x, pt.y);
            await sleep(420);
            continue;
        }

        const boxMove = await page.evaluate(() => window.__SCREW_OUT__.getBestMove());
        let foundTrayDrop = false;
        const beforeTray = st?.trayEmpty ?? 5;

        const cols = [0.16, 0.27, 0.38, 0.50, 0.62, 0.73, 0.84];
        const rows = [0.20, 0.27, 0.34, 0.41, 0.48, 0.55, 0.62];
        for (const ny of rows) {
            for (const nx of cols) {
                if (boxMove && Math.hypot(nx - boxMove.nx, ny - boxMove.ny) < 0.065) {
                    continue;
                }
                const pt = toClientPoint(rect, nx, ny);
                await page.mouse.click(pt.x, pt.y);
                await sleep(55);

                const cur = await page.evaluate(() => window.__SCREW_OUT__.getState());
                if (cur?.status === 'LOSE') return true;
                if (cur?.trayFull) {
                    await sleep(700);
                    const afterFlight = await page.evaluate(() => window.__SCREW_OUT__.getState());
                    if (afterFlight?.status === 'LOSE') return true;
                }
                if ((cur?.trayEmpty ?? 5) < beforeTray) {
                    foundTrayDrop = true;
                    await sleep(320);
                    break;
                }
            }
            if (foundTrayDrop) break;
        }

        if (!foundTrayDrop) {
            if (boxMove) {
                const pt = toClientPoint(rect, boxMove.nx, boxMove.ny);
                await page.mouse.click(pt.x, pt.y);
                await sleep(500);
            } else {
                await sleep(300);
            }
        }
    }

    const finalSt = await page.evaluate(() => window.__SCREW_OUT__.getState());
    return finalSt?.status === 'LOSE';
}

async function runViewportQA(browser, baseUrl, vp) {
    const errors = [];
    const failedRequests = [];
    const shot = (name) => path.join(OUT_DIR, `${vp.id}_${name}.png`);

    const context = await browser.createBrowserContext();
    const page = await context.newPage();
    await page.setViewport({
        width: vp.width,
        height: vp.height,
        deviceScaleFactor: vp.deviceScaleFactor,
        isMobile: vp.isMobile,
        hasTouch: vp.hasTouch,
    });

    page.on('pageerror', (e) => errors.push(`PAGEERROR: ${e.message}`));
    page.on('console', (msg) => {
        if (msg.type() === 'error') errors.push(`CONSOLE_ERR: ${msg.text()}`);
    });
    page.on('response', (res) => {
        if (res.status() >= 400) {
            failedRequests.push(`${res.status()} ${res.url()}`);
        }
    });

    const cdp = await page.createCDPSession();
    const bootFrames = [];
    const transitionFrames = [];
    let capturePhase = 'boot'; // 'boot' | 'transitions' | 'done'
    let currentStepTag = 'boot';
    let screencastActive = false;

    cdp.on('Page.screencastFrame', (ev) => {
        try {
            const buf = Buffer.from(ev.data, 'base64');
            const stats = analyzeFramePixels(buf);
            if (capturePhase === 'boot') {
                bootFrames.push({ ...stats, ts: ev.metadata?.timestamp || 0 });
            } else if (capturePhase === 'transitions') {
                transitionFrames.push({ tag: currentStepTag, ...stats });
            }
        } catch {
            // ignore transient frame decode error on resize
        } finally {
            cdp.send('Page.screencastFrameAck', { sessionId: ev.sessionId }).catch(() => {});
        }
    });

    try {
        // Clear any prior storage before traced boot
        await page.goto(baseUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
        await page.evaluate(() => localStorage.clear());

        // Start screencast BEFORE reload to trace boot splash from first frame through __gameReady
        await cdp.send('Page.startScreencast', { format: 'png', maxWidth: 360, maxHeight: 640, everyNthFrame: 1 });
        screencastActive = true;
        capturePhase = 'boot';

        await page.reload({ waitUntil: 'domcontentloaded', timeout: 30000 });
        await waitForReady(page, errors);

        // Verify boot splash appeared ONCE (never 0x, never 2x), and __NorthendStudioSplash__ wasn't double-played
        if (screencastActive) {
            await cdp.send('Page.stopScreencast');
            screencastActive = false;
        }
        const studioSplashActiveCount = await page.evaluate(() => {
            const cc = window.cc;
            const s = cc?.director?.getScene();
            if (!s) return 0;
            let cnt = 0;
            const walk = (n) => {
                if (n.name === '__NorthendStudioSplash__') cnt++;
                for (const c of n.children) walk(c);
            };
            walk(s);
            return cnt;
        });
        assert(studioSplashActiveCount === 0, `[${vp.id}] Lingering __NorthendStudioSplash__ node found after boot`);

        const splashSegments = countSplashSegments(bootFrames);
        assert(
            splashSegments.length === 1,
            `[${vp.id}] Expected exactly 1 NORTHEND GAMES boot splash sequence, observed ${splashSegments.length} across ${bootFrames.length} boot frames (segments=${JSON.stringify(splashSegments)})`,
        );

        // 1. Home Menu
        currentStepTag = 'menu';
        const menuCheck = await assertSceneGraphHealth(page, vp.id, '01_menu', { checkMenu: true });
        await page.screenshot({ path: shot('01_menu') });

        // Start clean zero-flash screencast monitoring across all interactive UI transitions
        await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
        capturePhase = 'transitions';
        await cdp.send('Page.startScreencast', { format: 'png', maxWidth: 360, maxHeight: 640, everyNthFrame: 1 });
        screencastActive = true;

        // 2. Settings + toggle Sound & Haptics + verify persistence
        currentStepTag = 'settings_open';
        await clickUiTarget(page, ['settings', 'btn_settings'], 450);
        await assertSceneGraphHealth(page, vp.id, '02_settings');
        await page.screenshot({ path: shot('02_settings') });

        const beforeSave = await readStoredSave(page);
        await clickUiTarget(page, ['sound', 'btn_sound', 'settings_sound'], 220);
        await clickUiTarget(page, ['haptics', 'vibrate', 'btn_haptics', 'settings_haptics'], 220);
        const toggledSave = await readStoredSave(page);
        assert(toggledSave?.data, 'Save data must exist in localStorage after toggling Settings');
        if (beforeSave?.data) {
            assert(toggledSave.data.sound === !beforeSave.data.sound, 'Sound toggle did not persist to save');
            assert(toggledSave.data.vibrate === !beforeSave.data.vibrate, 'Haptics toggle did not persist to save');
        } else {
            assert(toggledSave.data.sound === false && toggledSave.data.vibrate === false, 'Toggled settings should become false');
        }

        if (vp.id === '9_16') {
            // Pause zero-flash trace during intentional full browser reload, then resume
            capturePhase = 'reload_pause';
            if (screencastActive) {
                await cdp.send('Page.stopScreencast');
                screencastActive = false;
            }
            await page.reload({ waitUntil: 'networkidle2', timeout: 30000 });
            await waitForReady(page, errors);
            await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
            capturePhase = 'transitions';
            await cdp.send('Page.startScreencast', { format: 'png', maxWidth: 360, maxHeight: 640, everyNthFrame: 1 });
            screencastActive = true;
            const afterReload = await readStoredSave(page);
            assert(afterReload?.data?.sound === false && afterReload?.data?.vibrate === false, 'Settings toggles did not survive page reload');
            await clickUiTarget(page, ['settings', 'btn_settings'], 400);
        }

        // Toggle Sound & Haptics back on and close Settings
        await clickUiTarget(page, ['sound', 'btn_sound', 'settings_sound'], 180);
        await clickUiTarget(page, ['haptics', 'vibrate', 'btn_haptics', 'settings_haptics'], 180);
        currentStepTag = 'settings_close';
        await clickUiTarget(page, ['settings_close', 'close_settings', 'close'], 350);

        // 3. Gallery
        currentStepTag = 'gallery_open';
        await clickUiTarget(page, ['gallery', 'my_art', 'btn_gallery'], 450);
        await assertSceneGraphHealth(page, vp.id, '03_gallery');
        await page.screenshot({ path: shot('03_gallery') });
        currentStepTag = 'gallery_close';
        await clickUiTarget(page, ['gallery_close', 'close_gallery', 'close'], 350);

        // 4. Start Level 1
        currentStepTag = 'play_lv1';
        await clickUiTarget(page, ['play', 'btn_play'], 950);
        await assertSceneGraphHealth(page, vp.id, '04_game_lv1');
        await page.screenshot({ path: shot('04_game_lv1') });

        // 5. Pause & Resume
        currentStepTag = 'pause_open';
        await clickUiTarget(page, ['pause', 'btn_pause'], 400);
        await assertSceneGraphHealth(page, vp.id, '05_pause');
        await page.screenshot({ path: shot('05_pause') });
        currentStepTag = 'pause_resume';
        await clickUiTarget(page, ['resume', 'btn_resume'], 350);

        // 6. Melt Banner + Cancel (must not consume booster)
        const saveBeforeMelt = await readStoredSave(page);
        const meltBefore = saveBeforeMelt?.data?.skillCounts?.melt ?? 1;
        currentStepTag = 'melt_open';
        await clickUiTarget(page, ['skill_melt', 'melt', 'smash'], 350);
        await page.screenshot({ path: shot('06_melt_banner') });
        currentStepTag = 'melt_cancel';
        await clickUiTarget(page, ['cancel_melt', 'cancel_smash', 'smash_cancel'], 350);
        const saveAfterCancel = await readStoredSave(page);
        assert((saveAfterCancel?.data?.skillCounts?.melt ?? 1) === meltBefore, 'Canceling Melt must not consume a charge');

        // 7. Play Level 1 to Win (GbzWinLayer)
        currentStepTag = 'lv1_gameplay';
        const rect = await getCanvasRect(page);
        let won = false;
        for (let step = 0; step < 45; step++) {
            const st = await page.evaluate(() => window.__SCREW_OUT__.getState());
            if (st?.status === 'WIN') {
                won = true;
                break;
            }
            const mv = await page.evaluate(() => window.__SCREW_OUT__.getBestMove());
            if (mv) {
                const pt = toClientPoint(rect, mv.nx, mv.ny);
                await page.mouse.click(pt.x, pt.y);
            }
            await sleep(320);
        }
        assert(won, `[${vp.id}] Level 1 did not reach WIN state`);
        await sleep(850);
        await assertSceneGraphHealth(page, vp.id, '07_win_popup');
        await page.screenshot({ path: shot('07_win_popup') });

        // 8. START CRAFTING -> Paint Layer hold-to-shoot until btn_next is active -> NEXT LEVEL
        currentStepTag = 'open_paint';
        await clickUiTarget(page, ['win_craft', 'start_crafting', 'collect', 'craft'], 650);
        await assertSceneGraphHealth(page, vp.id, '08_paint_layer', { checkPaint: true });
        await page.screenshot({ path: shot('08_paint_layer') });

        currentStepTag = 'paint_shoot';
        const shootTarget = await resolveUiTarget(page, ['shoot', 'paint_shoot', 'btn_shoot']);
        const shootPt = toClientPoint(rect, shootTarget.target.nx, shootTarget.target.ny);
        await page.mouse.move(shootPt.x, shootPt.y);
        await page.mouse.down();

        let nextReady = false;
        const shootDeadline = Date.now() + 12000;
        while (Date.now() < shootDeadline) {
            const tNext = await page.evaluate(() => {
                const api = window.__SCREW_OUT__;
                return api?.getUiTarget?.('btn_next') || api?.getUiTarget?.('next_level') || null;
            });
            if (tNext) {
                nextReady = true;
                break;
            }
            await sleep(120);
        }
        await page.mouse.up();
        assert(nextReady, `[${vp.id}] Hold-to-Shoot did not activate btn_next within 12s`);
        await sleep(450);
        await assertSceneGraphHealth(page, vp.id, '09_paint_after_shoot', { checkPaint: true });
        await page.screenshot({ path: shot('09_paint_after_shoot') });

        // Click NEXT LEVEL and verify Level 2 loads cleanly with zero flash
        currentStepTag = 'next_level_lv2';
        await clickUiTarget(page, ['btn_next', 'next_level', 'paint_next'], 900);
        const lv2State = await page.evaluate(() => window.__SCREW_OUT__.getState());
        assert(
            lv2State?.status === 'RUNNING' && lv2State?.level === 2,
            `[${vp.id}] Expected Level 2 RUNNING after NEXT LEVEL, got ${JSON.stringify(lv2State)}`,
        );
        await assertSceneGraphHealth(page, vp.id, '10_game_lv2');
        await page.screenshot({ path: shot('10_game_lv2') });

        // Stop zero-flash screencast before Lose stress probe
        capturePhase = 'done';
        if (screencastActive) {
            await cdp.send('Page.stopScreencast');
            screencastActive = false;
        }

        // Assert ZERO intermediate white/cream or solid black/navy flash frames across all transitions
        const flashFrames = transitionFrames.filter(
            (f) => (f.centerCreamPct >= 90 || f.centerDarkPct >= 90) && f.lumaStdDev < 10,
        );
        assert(
            flashFrames.length === 0,
            `[${vp.id}] Detected ${flashFrames.length} flash frame(s) across ${transitionFrames.length} transition frames: ${JSON.stringify(flashFrames.slice(0, 5))}`,
        );

        // 9. Deterministically trigger tray-full Lose -> FREE REVIVE (AD) -> resume
        const lost1 = await triggerDeterministicLose(page);
        assert(lost1, `[${vp.id}] Failed to trigger deterministic tray-full LOSE`);
        await sleep(450);
        await assertSceneGraphHealth(page, vp.id, '11_lose_popup');
        await page.screenshot({ path: shot('11_lose_popup') });

        await clickUiTarget(page, ['revive', 'free_revive', 'btn_revive'], 700);
        const afterRevive = await page.evaluate(() => window.__SCREW_OUT__.getState());
        assert(afterRevive?.status === 'RUNNING' && afterRevive?.trayFull === false, `[${vp.id}] Revive did not resume gameplay with cleared tray`);
        await page.screenshot({ path: shot('12_after_revive') });

        // 10. On 9:16, trigger LOSE again and verify TRY AGAIN restarts cleanly
        if (vp.id === '9_16') {
            const lost2 = await triggerDeterministicLose(page);
            assert(lost2, `[${vp.id}] Failed to trigger second LOSE for TRY AGAIN check`);
            await sleep(400);
            await clickUiTarget(page, ['try_again', 'lose_retry', 'btn_retry'], 900);
            const afterRetry = await page.evaluate(() => window.__SCREW_OUT__.getState());
            assert(afterRetry?.status === 'RUNNING' && afterRetry?.progress === 0, `[${vp.id}] TRY AGAIN did not reset level cleanly`);
        }

        assert(failedRequests.length === 0, `[${vp.id}] HTTP >= 400 responses: ${failedRequests.join('; ')}`);
        assert(errors.length === 0, `[${vp.id}] Console/Page errors: ${errors.join('; ')}`);

        return {
            viewport: vp.id,
            label: vp.label,
            status: 'PASS',
            bootFrames: bootFrames.length,
            splashCount: splashSegments.length,
            transitionFrames: transitionFrames.length,
            flashFrames: 0,
            logoCheck: menuCheck.logoCheck,
            errors: [],
            failedRequests: [],
        };
    } finally {
        if (screencastActive) {
            await cdp.send('Page.stopScreencast').catch(() => {});
        }
        await context.close();
    }
}

async function main() {
    if (!fs.existsSync(path.join(BUILD_DIR, 'index.html'))) {
        console.error(`Missing web-mobile build at ${BUILD_DIR}. Run Cocos web-mobile build first.`);
        process.exit(1);
    }
    fs.mkdirSync(OUT_DIR, { recursive: true });

    const { server, url } = await startServer(BUILD_DIR);
    const browser = await puppeteer.launch({
        executablePath: CHROME_PATH,
        headless: true,
        args: ['--no-sandbox', '--disable-setuid-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--autoplay-policy=no-user-gesture-required'],
    });

    const summary = [];
    try {
        for (const vp of VIEWPORTS) {
            console.log(`\n[QA Playtest] Running viewport ${vp.label} ...`);
            const res = await runViewportQA(browser, url, vp);
            summary.push(res);
            console.log(
                `[QA Playtest] ${vp.label}: PASS (bootFrames=${res.bootFrames}, splash=${res.splashCount}, transitionFrames=${res.transitionFrames}, flash=${res.flashFrames}, logo=${res.logoCheck?.w}x${res.logoCheck?.h} diff=${res.logoCheck?.aspectDiffPct}%)`,
            );
        }
    } finally {
        await browser.close();
        server.close();
    }

    fs.writeFileSync(REPORT_PATH, JSON.stringify({ timestamp: new Date().toISOString(), viewports: summary }, null, 2));
    console.log(`\n[QA Playtest] ALL ${VIEWPORTS.length} VIEWPORTS PASSED. Report: ${REPORT_PATH}`);
}

main().catch((err) => {
    console.error('[QA Playtest] FAILED:', err);
    process.exit(1);
});
