#!/usr/bin/env node
/**
 * ScrewOut Automated Level Playtest (default: Levels 1..5).
 *
 * - Serves build/web-mobile with HTTP 204 for /favicon.ico (zero 404 console errors)
 * - Fails on any console.error or pageerror
 * - Level 1: enforces strict 2-box + 5-slot deterministic WIN (zero boosters/unlocks/revives)
 * - Levels 2..N: uses real mouse clicks via getBestMove() with realistic player fallback
 *   (ad-box unlock / +1 slot / clear tray / free revive) if greedy 2-box stalls,
 *   logging detailed per-level metrics to tools/autoplay_report.json.
 *
 * Usage:
 *   node tools/autoplay_all_levels.mjs --from 1 --to 5 --interval 350
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');
const BUILD_DIR = path.join(PROJECT_ROOT, 'build', 'web-mobile');
const REPORT_PATH = path.join(__dirname, 'autoplay_report.json');

const require = createRequire(import.meta.url);
const puppeteer = require('/Users/echo/workspace/CocosGames/Liquid1024/node_modules/puppeteer-core');
const CHROME_PATH = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

function parseArgs(argv) {
    const opts = {
        from: 1,
        to: 5,
        headed: false,
        interval: 350,
        timeoutSec: 180,
        url: '',
    };
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (a === '--from' && argv[i + 1]) opts.from = Math.max(1, Number(argv[++i]));
        else if (a === '--to' && argv[i + 1]) opts.to = Math.min(101, Number(argv[++i]));
        else if (a === '--headed') opts.headed = true;
        else if (a === '--interval' && argv[i + 1]) opts.interval = Math.max(120, Number(argv[++i]));
        else if (a === '--timeout' && argv[i + 1]) opts.timeoutSec = Math.max(20, Number(argv[++i]));
        else if (a === '--url' && argv[i + 1]) opts.url = argv[++i];
    }
    return opts;
}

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

function startStaticServer(rootDir) {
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
            const ext = path.extname(full).toLowerCase();
            res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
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

async function clickUiTargetIfAvailable(page, canvasRect, aliases) {
    const target = await page.evaluate((names) => {
        const api = window.__SCREW_OUT__;
        if (!api || typeof api.getUiTarget !== 'function') return null;
        for (const name of names) {
            const t = api.getUiTarget(name);
            if (t && typeof t.nx === 'number' && typeof t.ny === 'number') {
                return { name, nx: t.nx, ny: t.ny };
            }
        }
        return null;
    }, aliases);
    if (!target) return null;
    const x = canvasRect.left + target.nx * canvasRect.width;
    const y = canvasRect.top + (1 - target.ny) * canvasRect.height;
    await page.mouse.click(x, y);
    return target.name;
}

async function runLevel(page, lv, opts) {
    const t0 = Date.now();
    let clicks = 0;
    let adBoxesUnlocked = 0;
    let boostersUsed = 0;
    let revives = 0;
    let idleTicks = 0;
    let lastProgress = -1;
    let stallTicks = 0;
    const errors = [];

    const onPageErr = (e) => errors.push(`PAGEERROR: ${e.message || e}`);
    const onConsole = (msg) => {
        if (msg.type() === 'error') errors.push(`CONSOLE_ERR: ${msg.text()}`);
    };
    const onResponse = (res) => {
        if (res.status() >= 400) errors.push(`HTTP_${res.status()}: ${res.url()}`);
    };

    page.on('pageerror', onPageErr);
    page.on('console', onConsole);
    page.on('response', onResponse);

    try {
        await page.evaluate((levelNum) => window.__SCREW_OUT__.startLevel(levelNum), lv);
        await sleep(850);

        const canvasRect = await page.evaluate(() => {
            const c = document.querySelector('canvas');
            if (!c) return null;
            const r = c.getBoundingClientRect();
            return { left: r.left, top: r.top, width: r.width, height: r.height };
        });
        if (!canvasRect) {
            return {
                level: lv,
                result: 'ERROR',
                strict2Box: false,
                adBoxesUnlocked,
                boostersUsed,
                revives,
                clicks: 0,
                sec: 0,
                progress: 0,
                errors: ['No canvas'],
            };
        }

        const strictMode = lv === 1;

        while (true) {
            const elapsedSec = (Date.now() - t0) / 1000;
            const state = await page.evaluate(() => window.__SCREW_OUT__.getState());
            const curProgress = state?.progress ?? 0;
            if (curProgress !== lastProgress) {
                lastProgress = curProgress;
                stallTicks = 0;
            } else {
                stallTicks++;
            }

            if (elapsedSec > opts.timeoutSec) {
                return {
                    level: lv,
                    result: 'TIMEOUT',
                    strict2Box: strictMode && adBoxesUnlocked === 0 && boostersUsed === 0 && revives === 0,
                    adBoxesUnlocked,
                    boostersUsed,
                    revives,
                    clicks,
                    sec: Number(elapsedSec.toFixed(1)),
                    progress: curProgress,
                    errors,
                };
            }

            if (state.status === 'WIN') {
                if (opts.headed) await sleep(800);
                const usedFallback = adBoxesUnlocked > 0 || boostersUsed > 0 || revives > 0;
                return {
                    level: lv,
                    result: strictMode && usedFallback ? 'FAIL_STRICT' : 'PASS',
                    strict2Box: !usedFallback,
                    usedFallback,
                    adBoxesUnlocked,
                    boostersUsed,
                    revives,
                    clicks,
                    sec: Number(elapsedSec.toFixed(1)),
                    progress: 100,
                    errors,
                };
            }

            if (state.status === 'LOSE') {
                if (strictMode || revives >= 3) {
                    if (opts.headed) await sleep(800);
                    return {
                        level: lv,
                        result: 'FAIL',
                        strict2Box: false,
                        usedFallback: true,
                        adBoxesUnlocked,
                        boostersUsed,
                        revives,
                        clicks,
                        sec: Number(elapsedSec.toFixed(1)),
                        progress: curProgress,
                        errors,
                    };
                }
                const revived = await clickUiTargetIfAvailable(page, canvasRect, ['revive', 'free_revive', 'btn_revive']);
                if (revived) {
                    revives++;
                    clicks++;
                    await sleep(600);
                    continue;
                }
                return {
                    level: lv,
                    result: 'FAIL',
                    strict2Box: false,
                    usedFallback: true,
                    adBoxesUnlocked,
                    boostersUsed,
                    revives,
                    clicks,
                    sec: Number(elapsedSec.toFixed(1)),
                    progress: curProgress,
                    errors: [...errors, 'LOSE popup revive button unavailable'],
                };
            }

            const move = await page.evaluate(() => window.__SCREW_OUT__.getBestMove());

            // In Levels 2+, if tray is about to overflow on a tray-only move or progress stalled, trigger realistic fallback
            if (!strictMode && ((move && move.reason === 'tray' && (state.trayEmpty ?? 5) <= 1) || !move || stallTicks > 18)) {
                let recovered = false;
                if (adBoxesUnlocked < 2) {
                    const boxTarget = await clickUiTargetIfAvailable(page, canvasRect, [
                        'unlock_box',
                        'box_locked_2',
                        'box_locked_3',
                        'locked_box',
                    ]);
                    if (boxTarget) {
                        adBoxesUnlocked++;
                        clicks++;
                        stallTicks = 0;
                        recovered = true;
                        await sleep(500);
                    }
                }
                if (!recovered && state.canUnlockSlot) {
                    const slotTarget = await clickUiTargetIfAvailable(page, canvasRect, ['skill_slot', 'slot']);
                    if (slotTarget) {
                        boostersUsed++;
                        clicks++;
                        stallTicks = 0;
                        recovered = true;
                        await sleep(450);
                    }
                }
                if (!recovered && (state.trayEmpty ?? 5) < 5) {
                    const clearTarget = await clickUiTargetIfAvailable(page, canvasRect, ['skill_clear', 'clear']);
                    if (clearTarget) {
                        boostersUsed++;
                        clicks++;
                        stallTicks = 0;
                        recovered = true;
                        await sleep(450);
                    }
                }
                if (recovered) continue;
            }

            if (move) {
                idleTicks = 0;
                const clickX = canvasRect.left + move.nx * canvasRect.width;
                const clickY = canvasRect.top + (1 - move.ny) * canvasRect.height;
                await page.mouse.click(clickX, clickY);
                clicks++;
            } else {
                idleTicks++;
                if (idleTicks > 25) {
                    return {
                        level: lv,
                        result: 'STALL',
                        strict2Box: false,
                        usedFallback: adBoxesUnlocked > 0 || boostersUsed > 0 || revives > 0,
                        adBoxesUnlocked,
                        boostersUsed,
                        revives,
                        clicks,
                        sec: Number(elapsedSec.toFixed(1)),
                        progress: curProgress,
                        errors: [...errors, 'No legal move available'],
                    };
                }
            }

            await sleep(opts.interval);
        }
    } finally {
        page.off('pageerror', onPageErr);
        page.off('console', onConsole);
        page.off('response', onResponse);
    }
}

async function main() {
    const opts = parseArgs(process.argv.slice(2));
    if (!fs.existsSync(path.join(BUILD_DIR, 'index.html'))) {
        console.error(`Missing web-mobile build at ${BUILD_DIR}. Run Cocos web-mobile build first.`);
        process.exit(1);
    }

    let serverObj = null;
    let url = opts.url;
    if (!url) {
        serverObj = await startStaticServer(BUILD_DIR);
        url = serverObj.url;
    }

    console.log(`[AutoPlay] Target: Levels ${opts.from}..${opts.to} | Mode: ${opts.headed ? 'headed' : 'headless'} | Interval: ${opts.interval}ms`);

    const browser = await puppeteer.launch({
        executablePath: CHROME_PATH,
        headless: opts.headed ? false : 'new',
        defaultViewport: { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
        args: ['--no-sandbox', '--disable-setuid-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--autoplay-policy=no-user-gesture-required'],
    });

    const results = [];
    const totalStart = Date.now();

    try {
        const page = await browser.newPage();
        const bootErrors = [];
        page.on('pageerror', (e) => bootErrors.push(`PAGEERROR: ${e.message || e}`));
        page.on('console', (msg) => {
            if (msg.type() === 'error') bootErrors.push(`CONSOLE_ERR: ${msg.text()}`);
        });
        await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
        const bootDeadline = Date.now() + 35000;
        while (Date.now() < bootDeadline) {
            if (bootErrors.length > 0) {
                throw new Error(`Boot runtime errors: ${bootErrors.join('; ')}`);
            }
            const ok = await page.evaluate(
                () => window.__gameReady === true && Boolean(window.__SCREW_OUT__ && window.__SCREW_OUT__.ready === true),
            );
            if (ok) break;
            await sleep(250);
        }
        if (Date.now() >= bootDeadline) {
            throw new Error('Timed out waiting for __gameReady && __SCREW_OUT__.ready');
        }
        console.log('[AutoPlay] Game ready, starting level checks...\n');

        for (let lv = opts.from; lv <= opts.to; lv++) {
            const r = await runLevel(page, lv, opts);
            results.push(r);
            const fbNote = r.usedFallback ? ` (adBoxes=${r.adBoxesUnlocked}, boosters=${r.boostersUsed}, revives=${r.revives})` : ' (strict-2box)';
            const errNote = r.errors.length ? ` | errors=${r.errors.length}` : '';
            console.log(
                `[Lv ${String(lv).padStart(3, ' ')}] ${r.result.padEnd(11)} | ${String(r.progress).padStart(3)}% | clicks=${String(r.clicks).padStart(3)} | ${r.sec}s${fbNote}${errNote}`,
            );
        }
    } finally {
        await browser.close();
        if (serverObj) serverObj.server.close();
    }

    const passed = results.filter((r) => r.result === 'PASS').length;
    const failed = results.filter((r) => r.result !== 'PASS').length;
    const totalErrors = results.reduce((acc, r) => acc + r.errors.length, 0);
    const totalSec = Number(((Date.now() - totalStart) / 1000).toFixed(1));

    const report = {
        timestamp: new Date().toISOString(),
        range: [opts.from, opts.to],
        total: results.length,
        passed,
        failed,
        totalErrors,
        totalSec,
        results,
    };
    fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2), 'utf8');

    console.log('\n========================================');
    console.log(`Summary: ${passed}/${results.length} passed, ${failed} failed, ${totalErrors} console/page errors, ${totalSec}s`);
    console.log(`Report: ${REPORT_PATH}`);
    console.log('========================================');

    if (failed > 0 || totalErrors > 0) {
        process.exit(1);
    }
}

main().catch((err) => {
    console.error('[AutoPlay] Fatal error:', err);
    process.exit(1);
});
