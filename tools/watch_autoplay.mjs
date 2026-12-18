#!/usr/bin/env node
/**
 * ScrewOut Visual Auto-Playthrough Observer with Rewarded Ad Accounting
 *
 * Launches a visible portrait Chrome window so you can watch the game play through
 * levels automatically (Home -> PLAY -> Unscrew -> Win -> Craft/Paint -> Next Level),
 * displaying a live HUD with per-level and cumulative Rewarded Ad counts, and saving
 * a detailed JSON report to tools/watch_autoplay_report.json.
 *
 * Usage:
 *   node tools/watch_autoplay.mjs --from 1 --to 5 --interval 380 --url http://127.0.0.1:8789/
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');
const BUILD_DIR = path.join(PROJECT_ROOT, 'build', 'web-mobile');
const REPORT_PATH = path.join(__dirname, 'watch_autoplay_report.json');

const require = createRequire(import.meta.url);
const puppeteer = require('/Users/echo/workspace/CocosGames/Liquid1024/node_modules/puppeteer-core');
const CHROME_PATH = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

function parseArgs(argv) {
    const opts = {
        from: 1,
        to: 5,
        interval: 380,
        url: '',
        keepOpen: true,
    };
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (a === '--from' && argv[i + 1]) opts.from = Math.max(1, Number(argv[++i]));
        else if (a === '--to' && argv[i + 1]) opts.to = Math.min(101, Number(argv[++i]));
        else if (a === '--interval' && argv[i + 1]) opts.interval = Math.max(120, Number(argv[++i]));
        else if (a === '--url' && argv[i + 1]) opts.url = argv[++i];
        else if (a === '--close') opts.keepOpen = false;
    }
    return opts;
}

const MIME = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.mp3': 'audio/mpeg',
    '.wasm': 'application/wasm',
    '.ttf': 'font/ttf',
    '.plist': 'application/xml; charset=utf-8',
};

function startNoCacheServer(rootDir) {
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
            res.writeHead(200, {
                'Content-Type': MIME[ext] || 'application/octet-stream',
                'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
            });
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

async function installOverlay(page) {
    await page.evaluate(() => {
        if (document.getElementById('__tap_ripple_style__')) return;
        const st = document.createElement('style');
        st.id = '__tap_ripple_style__';
        st.textContent = `
            .__auto_tap__ {
                position: fixed; width: 34px; height: 34px; margin: -17px 0 0 -17px;
                border-radius: 50%; pointer-events: none; z-index: 999999;
                border: 3px solid rgba(255, 70, 140, 0.92);
                background: rgba(255, 220, 235, 0.35);
                transform: scale(0.4); opacity: 1;
                transition: transform 0.32s ease-out, opacity 0.32s ease-out;
            }
            .__auto_hud__ {
                position: fixed; bottom: 8px; left: 50%; transform: translateX(-50%);
                background: rgba(45, 16, 32, 0.84); color: #fff; font: 600 12px/1.35 -apple-system, sans-serif;
                padding: 5px 14px; border-radius: 999px; pointer-events: none; z-index: 999999;
                white-space: nowrap; box-shadow: 0 2px 10px rgba(0,0,0,0.28);
            }
        `;
        document.head.appendChild(st);
        const hud = document.createElement('div');
        hud.className = '__auto_hud__';
        hud.id = '__auto_hud__';
        hud.textContent = 'Autoplay Ready · Ads: 0';
        document.body.appendChild(hud);
    });
}

async function setHud(page, text) {
    await page.evaluate((t) => {
        const el = document.getElementById('__auto_hud__');
        if (el) el.textContent = t;
    }, text).catch(() => {});
}

async function showRipple(page, x, y) {
    await page.evaluate((rx, ry) => {
        const dot = document.createElement('div');
        dot.className = '__auto_tap__';
        dot.style.left = `${rx}px`;
        dot.style.top = `${ry}px`;
        document.body.appendChild(dot);
        requestAnimationFrame(() => {
            dot.style.transform = 'scale(1.4)';
            dot.style.opacity = '0';
        });
        setTimeout(() => dot.remove(), 350);
    }, x, y).catch(() => {});
}

async function getCanvasRect(page) {
    return page.evaluate(() => {
        const c = document.getElementById('GameCanvas');
        if (!c) return null;
        const r = c.getBoundingClientRect();
        return { left: r.left, top: r.top, width: r.width, height: r.height };
    });
}

async function clickNorm(page, nx, ny) {
    const rect = await getCanvasRect(page);
    if (!rect) return false;
    const x = rect.left + nx * rect.width;
    const y = rect.top + (1 - ny) * rect.height;
    await showRipple(page, x, y);
    await page.mouse.click(x, y);
    return true;
}

async function clickUiTarget(page, names) {
    const list = Array.isArray(names) ? names : [names];
    for (const n of list) {
        const t = await page.evaluate((name) => window.__SCREW_OUT__?.getUiTarget?.(name) || null, n);
        if (t && typeof t.nx === 'number') {
            await clickNorm(page, t.nx, t.ny);
            return n;
        }
    }
    return null;
}

function readSkillCountFromStorage(page, skillKey) {
    return page.evaluate((key) => {
        try {
            const raw = localStorage.getItem('screw_out_save_v2');
            if (!raw) return 1;
            const d = JSON.parse(raw);
            return typeof d[key] === 'number' ? d[key] : 0;
        } catch {
            return 0;
        }
    }, skillKey);
}

async function playOneLevel(page, lv, interval, totals) {
    const startTs = Date.now();
    const strictMode = lv === 1;
    let clicks = 0;
    let adBoxes = 0;
    let reviveAds = 0;
    let skillAds = 0;
    let freeSkills = 0;
    let stallTicks = 0;
    let idleTicks = 0;
    let lastProgress = -1;

    const lvAds = () => adBoxes + reviveAds + skillAds;
    const allAds = () => totals.totalAds + lvAds();

    console.log(`\n▶ Starting Level ${lv} ...`);
    await setHud(page, `Lv ${lv} · Loading... · Total Ads: ${allAds()}`);
    await page.evaluate((n) => window.__SCREW_OUT__?.startLevel?.(n), lv);
    await sleep(650);

    while (true) {
        const elapsedSec = (Date.now() - startTs) / 1000;
        const st = await page.evaluate(() => window.__SCREW_OUT__?.getState?.() || {});
        const prog = Number(st.progress ?? 0);

        if (prog !== lastProgress) {
            lastProgress = prog;
            stallTicks = 0;
        } else {
            stallTicks++;
        }

        if (st.status === 'WIN') {
            const rec = {
                level: lv,
                result: 'PASS',
                moves: clicks,
                sec: Number(elapsedSec.toFixed(1)),
                adsUsed: lvAds(),
                adBreakdown: { unlockBox: adBoxes, revive: reviveAds, skillRefill: skillAds },
                freeSkillsUsed: freeSkills,
            };
            console.log(`  ✓ Level ${lv} PASS | moves=${clicks} | ads=${rec.adsUsed} (box:${adBoxes}, revive:${reviveAds}, skillAd:${skillAds}) | freeSkills=${freeSkills} | ${rec.sec}s`);
            await setHud(page, `Lv ${lv} WIN! · Lv Ads: ${rec.adsUsed} · Total Ads: ${allAds()}`);
            return rec;
        }

        if (st.status === 'LOSE') {
            if (reviveAds >= 4) {
                return {
                    level: lv,
                    result: 'FAIL',
                    moves: clicks,
                    sec: Number(elapsedSec.toFixed(1)),
                    adsUsed: lvAds(),
                    adBreakdown: { unlockBox: adBoxes, revive: reviveAds, skillRefill: skillAds },
                    freeSkillsUsed: freeSkills,
                };
            }
            await setHud(page, `Lv ${lv} · Watching Revive Ad (+1)...`);
            await sleep(450);
            const revived = await clickUiTarget(page, ['revive', 'free_revive', 'btn_revive']);
            if (revived) {
                reviveAds++;
                clicks++;
                console.log(`  📺 [AD #${allAds()}] Level ${lv} Free Revive`);
                await sleep(650);
                continue;
            }
        }

        if (elapsedSec > 180) {
            return {
                level: lv,
                result: 'TIMEOUT',
                moves: clicks,
                sec: Number(elapsedSec.toFixed(1)),
                adsUsed: lvAds(),
                adBreakdown: { unlockBox: adBoxes, revive: reviveAds, skillRefill: skillAds },
                freeSkillsUsed: freeSkills,
            };
        }

        const move = await page.evaluate(() => window.__SCREW_OUT__?.getBestMove?.() || null);

        // Realistic player fallback when tray is about to overflow or progress stalls
        if (!strictMode && ((move && move.reason === 'tray' && (st.trayEmpty ?? 5) <= 1) || !move || stallTicks > 16)) {
            let recovered = false;
            if (adBoxes < 2) {
                const boxHit = await clickUiTarget(page, ['unlock_box', 'box_locked_2', 'box_locked_3', 'locked_box']);
                if (boxHit) {
                    adBoxes++;
                    clicks++;
                    stallTicks = 0;
                    recovered = true;
                    console.log(`  📺 [AD #${allAds()}] Level ${lv} Unlocked extra box (${boxHit})`);
                    await setHud(page, `Lv ${lv} · +1 Box Ad · Total Ads: ${allAds()}`);
                    await sleep(550);
                }
            }
            if (!recovered && st.canUnlockSlot) {
                const beforeCnt = await readSkillCountFromStorage(page, 'skillAddSlot');
                const slotHit = await clickUiTarget(page, ['skill_slot', 'slot']);
                if (slotHit) {
                    if (beforeCnt <= 0) {
                        skillAds++;
                        console.log(`  📺 [AD #${allAds()}] Level ${lv} +1 Slot Ad`);
                    } else {
                        freeSkills++;
                        console.log(`  ✨ Level ${lv} Free +1 Slot`);
                    }
                    clicks++;
                    stallTicks = 0;
                    recovered = true;
                    await sleep(450);
                }
            }
            if (!recovered && (st.trayEmpty ?? 5) < 5) {
                const beforeCnt = await readSkillCountFromStorage(page, 'skillClearTray');
                const clearHit = await clickUiTarget(page, ['skill_clear', 'clear']);
                if (clearHit) {
                    if (beforeCnt <= 0) {
                        skillAds++;
                        console.log(`  📺 [AD #${allAds()}] Level ${lv} Clear Tray Ad`);
                    } else {
                        freeSkills++;
                        console.log(`  ✨ Level ${lv} Free Clear Tray`);
                    }
                    clicks++;
                    stallTicks = 0;
                    recovered = true;
                    await sleep(450);
                }
            }
            if (recovered) continue;
        }

        if (move && typeof move.nx === 'number') {
            idleTicks = 0;
            clicks++;
            await setHud(page, `Lv ${lv} · ${prog}% · Move #${clicks} · Ads: ${allAds()} (Lv:${lvAds()})`);
            await clickNorm(page, move.nx, move.ny);
            await sleep(interval);
        } else {
            idleTicks++;
            await sleep(260);
            if (idleTicks > 24) {
                console.log(`  ! Level ${lv} stalled at ${prog}%`);
                return {
                    level: lv,
                    result: 'STALL',
                    moves: clicks,
                    sec: Number(elapsedSec.toFixed(1)),
                    adsUsed: lvAds(),
                    adBreakdown: { unlockBox: adBoxes, revive: reviveAds, skillRefill: skillAds },
                    freeSkillsUsed: freeSkills,
                };
            }
        }
    }
}

async function runPaintFlow(page, lv, totalAds) {
    await sleep(750);
    const craft = await clickUiTarget(page, ['btn_craft', 'start_crafting', 'btn_win_craft']);
    if (!craft) return;
    await setHud(page, `Lv ${lv} · Painting Pixel Art... · Total Ads: ${totalAds}`);
    await sleep(600);

    const crate = await page.evaluate(() => window.__SCREW_OUT__?.getUiTarget?.('paint_crate') || window.__SCREW_OUT__?.getUiTarget?.('crate'));
    if (crate) {
        const rect = await getCanvasRect(page);
        if (rect) {
            const x = rect.left + crate.nx * rect.width;
            const y = rect.top + (1 - crate.ny) * rect.height;
            await page.mouse.move(x, y);
            await page.mouse.down();
            for (let i = 0; i < 45; i++) {
                await sleep(140);
                const hasNext = await page.evaluate(() => Boolean(window.__SCREW_OUT__?.getUiTarget?.('btn_next')));
                if (hasNext) break;
            }
            await page.mouse.up();
            await sleep(450);
        }
    }
}

async function main() {
    const opts = parseArgs(process.argv.slice(2));
    let server = null;
    let url = opts.url;
    if (!url) {
        const started = await startNoCacheServer(BUILD_DIR);
        server = started.server;
        url = started.url;
    }

    console.log(`Launching visible Chrome -> ${url}`);
    console.log(`Watching Levels ${opts.from}..${opts.to} (interval=${opts.interval}ms)`);

    const browser = await puppeteer.launch({
        executablePath: CHROME_PATH,
        headless: false,
        defaultViewport: { width: 430, height: 820, deviceScaleFactor: 2 },
        args: ['--window-size=446,900', '--window-position=80,40'],
    });

    const pages = await browser.pages();
    const page = pages[0] || await browser.newPage();
    await page.setCacheEnabled(false);
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__gameReady === true && window.__SCREW_OUT__?.ready === true, { timeout: 30000 });
    await installOverlay(page);
    await setHud(page, 'Home Menu · Starting Autoplay · Ads: 0');
    await sleep(1000);

    const results = [];
    const totals = { totalAds: 0, unlockBox: 0, revive: 0, skillRefill: 0, freeSkills: 0 };

    const writeReport = () => {
        fs.writeFileSync(
            REPORT_PATH,
            JSON.stringify({ timestamp: new Date().toISOString(), from: opts.from, to: opts.to, totals, results }, null, 2),
        );
    };

    for (let lv = opts.from; lv <= opts.to; lv++) {
        const rec = await playOneLevel(page, lv, opts.interval, totals);
        results.push(rec);
        totals.totalAds += rec.adsUsed;
        totals.unlockBox += rec.adBreakdown.unlockBox;
        totals.revive += rec.adBreakdown.revive;
        totals.skillRefill += rec.adBreakdown.skillRefill;
        totals.freeSkills += rec.freeSkillsUsed;
        writeReport();

        if (rec.result === 'PASS') {
            await runPaintFlow(page, lv, totals.totalAds);
            await sleep(550);
        }
    }

    console.log('\n================ AUTOPLAY AD SUMMARY ================');
    for (const r of results) {
        console.log(
            `  Lv ${String(r.level).padStart(2)}: ${r.result.padEnd(7)} | moves=${String(r.moves).padStart(3)} | ads=${r.adsUsed} (box:${r.adBreakdown.unlockBox} revive:${r.adBreakdown.revive} skill:${r.adBreakdown.skillRefill}) | freeSkills=${r.freeSkillsUsed} | ${r.sec}s`,
        );
    }
    console.log(
        `  TOTAL : ${results.filter((r) => r.result === 'PASS').length}/${results.length} PASS | Total Ads = ${totals.totalAds} (box:${totals.unlockBox}, revive:${totals.revive}, skill:${totals.skillRefill}) | Free Skills = ${totals.freeSkills}`,
    );
    console.log(`  Report: ${REPORT_PATH}`);
    console.log('=====================================================\n');

    await setHud(page, `Done! ${results.filter((r) => r.result === 'PASS').length}/${results.length} PASS · Total Ads: ${totals.totalAds}`);

    if (!opts.keepOpen) {
        await browser.close();
        if (server) server.close();
    } else {
        console.log('Browser kept open for inspection. Press Ctrl+C to exit.');
    }
}

main().catch((err) => {
    console.error(err);
    process.exit(1);
});
