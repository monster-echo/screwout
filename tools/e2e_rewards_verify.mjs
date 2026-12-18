#!/usr/bin/env node
/**
 * E2E Rewards & Monetization Guardrail Verification against built web-mobile.
 *
 * Verifies in headless Chrome (Puppeteer):
 *   1. Fresh start (Lv 1): initial inventory { slot: 1, clear: 1, melt: 1 },
 *      locked boxes (unlock_box) & failure revive (revive) remain strictly rewarded-video gated,
 *      zero IAP / subscription / paid ad-removal UI, Lv 1 win shows no milestone bonus.
 *   2. PaintScreen 100% completion (R1 & R4):
 *      - Painting 0 (lucky_cat) -> +1 SLOT + 2X rewarded ad -> +2 total, persists across reload,
 *        revisit/reopen does not duplicate base or double claim.
 *      - Painting 1 (cute_panda) -> +1 CLEAR + 2X rewarded ad -> +2 total, persists across reload.
 *      - Painting 2 (happy_corgi) -> +1 MELT + 2X rewarded ad -> +2 total, persists across reload.
 *   3. Every-5-level milestone (PopupsController, R2 & R4):
 *      - Lv 5 win -> displays "LV 5 BONUS: +1 CLEAR" (icon_skill_clear), increments clear +1, persists across reload.
 *      - Replaying Lv 5 -> grants 0 duplicate milestone props and hides milestone bonus banner.
 *      - Lv 10 win -> displays "LV 10 BONUS: +1 MELT" (icon_skill_melt), increments melt +1, persists across reload.
 *   4. Zero console.error, zero pageerror, zero HTTP >= 400.
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');
const BUILD_DIR = path.join(PROJECT_ROOT, 'build', 'web-mobile');
const ART_MANIFEST_PATH = path.join(PROJECT_ROOT, 'assets', 'resources', 'config', 'art_manifest.json');
const REPORT_PATH = path.join(__dirname, 'e2e_rewards_report.json');

const require = createRequire(import.meta.url);
const puppeteer = require('/Users/echo/workspace/CocosGames/Liquid1024/node_modules/puppeteer-core');
const CHROME_PATH = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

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

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function assert(cond, msg) {
    if (!cond) throw new Error(msg);
}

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

async function waitForReady(page, errors) {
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
    throw new Error('Timed out waiting for __gameReady && __SCREW_OUT__.ready');
}

async function getCanvasRect(page) {
    const rect = await page.evaluate(() => {
        const c = document.querySelector('canvas');
        if (!c) return null;
        const r = c.getBoundingClientRect();
        return { left: r.left, top: r.top, width: r.width, height: r.height };
    });
    assert(rect && rect.width > 0 && rect.height > 0, 'Canvas bounding rect missing');
    return rect;
}

function toClientPoint(rect, nx, ny) {
    return {
        x: rect.left + nx * rect.width,
        y: rect.top + (1 - ny) * rect.height,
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
    return result;
}

async function clickUiTarget(page, aliases, delayAfterMs = 350) {
    const resolved = await resolveUiTarget(page, aliases);
    const rect = await getCanvasRect(page);
    const pt = toClientPoint(rect, resolved.target.nx, resolved.target.ny);
    await page.mouse.click(pt.x, pt.y);
    if (delayAfterMs > 0) await sleep(delayAfterMs);
    return resolved;
}

async function clickUiTargetIfAvailable(page, rect, aliases) {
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
    const pt = toClientPoint(rect, target.nx, target.ny);
    await page.mouse.click(pt.x, pt.y);
    return target.name;
}

async function readStoredSave(page) {
    return page.evaluate(() => {
        const raw = localStorage.getItem('screw_out_save_v2');
        if (!raw) return null;
        try {
            const parsed = JSON.parse(raw);
            return parsed?.data || parsed;
        } catch {
            return null;
        }
    });
}

async function writeStoredSave(page, dataObj) {
    await page.evaluate((payload) => {
        localStorage.setItem('screw_out_save_v2', JSON.stringify({ v: 2, data: payload }));
    }, dataObj);
}

async function inspectPopupAndUiState(page) {
    return page.evaluate(() => {
        const cc = window.cc;
        const scene = cc?.director?.getScene();
        const uiRoot = scene?.getChildByName('Canvas')?.getChildByName('AppRoot')?.getChildByName('UI');
        if (!uiRoot) return null;

        const winLayer = uiRoot.getChildByName('GbzWinLayer');
        const winCard = winLayer?.getChildByName('card');
        const winGreenTrack = winCard?.getChildByName('green_bar_track');
        const winMilestone = winCard?.getChildByName('win_milestone');
        const winMsLbl = winMilestone?.getChildByName('ms_lbl')?.getComponent('cc.Label')?.string || '';
        const winMsIcon = winMilestone?.getChildByName('ms_icon')?.getComponent('cc.Sprite')?.spriteFrame?.name || '';

        const loseLayer = uiRoot.getChildByName('GbzLoseFullLayer');
        const loseCard = loseLayer?.getChildByName('card');
        const reviveBtn = loseCard?.getChildByName('btn_revive_ad');
        const reviveLbl = reviveBtn?.getChildByName('bg')?.getChildByName('label')?.getComponent('cc.Label')?.string
            || reviveBtn?.getChildByName('label')?.getComponent('cc.Label')?.string || '';
        const reviveIcon = reviveBtn?.getChildByName('bg')?.getChildByName('icon')?.getComponent('cc.Sprite')?.spriteFrame?.name
            || reviveBtn?.getChildByName('icon')?.getComponent('cc.Sprite')?.spriteFrame?.name || '';

        const paintLayer = uiRoot.getChildByName('GbzPaintLayer');
        const rewardPanel = paintLayer?.getChildByName('paint_reward_panel');
        const rewardPill = rewardPanel?.getChildByName('reward_pill');
        const rewardLbl = rewardPill?.getChildByName('reward_lbl')?.getComponent('cc.Label')?.string || '';
        const rewardIcon = rewardPill?.getChildByName('reward_icon')?.getComponent('cc.Sprite')?.spriteFrame?.name || '';
        const doubleBtn = rewardPanel?.getChildByName('btn_double_reward');
        const doubleLbl = doubleBtn?.getChildByName('bg')?.getChildByName('label')?.getComponent('cc.Label')?.string
            || doubleBtn?.getChildByName('label')?.getComponent('cc.Label')?.string || '';
        const doubleIcon = doubleBtn?.getChildByName('bg')?.getChildByName('icon')?.getComponent('cc.Sprite')?.spriteFrame?.name
            || doubleBtn?.getChildByName('icon')?.getComponent('cc.Sprite')?.spriteFrame?.name || '';
        const crateRoot = paintLayer?.getChildByName('crate_root');

        const allLabelStrings = [];
        const walkLabels = (node) => {
            const lbl = node.getComponent('cc.Label');
            if (lbl && lbl.string) allLabelStrings.push(lbl.string);
            for (const c of node.children) walkLabels(c);
        };
        walkLabels(uiRoot);

        return {
            win: {
                active: Boolean(winLayer?.activeInHierarchy),
                greenTrackActive: Boolean(winGreenTrack?.activeInHierarchy),
                milestoneActive: Boolean(winMilestone?.activeInHierarchy),
                milestoneLabel: winMsLbl,
                milestoneIcon: winMsIcon,
            },
            lose: {
                reviveLabel: reviveLbl,
                reviveIcon: reviveIcon,
            },
            paint: {
                active: Boolean(paintLayer?.activeInHierarchy),
                crateActive: Boolean(crateRoot?.activeInHierarchy),
                rewardPanelActive: Boolean(rewardPanel?.activeInHierarchy),
                rewardLabel: rewardLbl,
                rewardIcon: rewardIcon,
                doubleBtnActive: Boolean(doubleBtn?.activeInHierarchy),
                doubleLabel: doubleLbl,
                doubleIcon: doubleIcon,
            },
            allLabelStrings,
        };
    });
}

async function inspectLockedBoxes(page) {
    return page.evaluate(() => {
        const cc = window.cc;
        const stage = cc?.director?.getScene()?.getChildByName('Canvas')?.getChildByName('AppRoot')?.getChildByName('Stage');
        const rootBoxes = stage?.getChildByName('root_boxes');
        if (!rootBoxes) return [];
        return rootBoxes.children.map((bNode, index) => {
            const lockNode = bNode.getChildByName('lock');
            const adBadge = lockNode?.getChildByName('ad_badge') || bNode.getChildByName('ad_badge');
            return {
                index,
                active: bNode.active,
                locked: Boolean(lockNode?.activeInHierarchy),
                hasAdBadge: Boolean(adBadge),
            };
        });
    });
}

/**
 * Plays `levelNum` to WIN using real clicks via getBestMove().
 * Fallback uses strictly ad-gated box unlocks (unlock_box) + revive (revive) so inventory props
 * (slot/clear/melt) are NOT consumed during milestone playtests (preserving exact +1 delta checks).
 */
async function playLevelToWin(page, levelNum, opts = {}) {
    const timeoutSec = opts.timeoutSec ?? 200;
    const intervalMs = opts.intervalMs ?? 190;
    const allowBoosterFallback = opts.allowBoosterFallback ?? false;

    await page.evaluate((lv) => window.__SCREW_OUT__.startLevel(lv), levelNum);
    await sleep(850);

    const rect = await getCanvasRect(page);
    const t0 = Date.now();
    let clicks = 0;
    let adBoxesUnlocked = 0;
    let revives = 0;
    let boostersUsed = 0;
    let lastProgress = -1;
    let stallTicks = 0;

    while (true) {
        const elapsedSec = (Date.now() - t0) / 1000;
        if (elapsedSec > timeoutSec) {
            throw new Error(`Level ${levelNum} timed out after ${timeoutSec}s (clicks=${clicks}, progress=${lastProgress}%)`);
        }

        const state = await page.evaluate(() => window.__SCREW_OUT__.getState());
        const curProgress = state?.progress ?? 0;
        if (curProgress !== lastProgress) {
            lastProgress = curProgress;
            stallTicks = 0;
        } else {
            stallTicks++;
        }

        if (state?.status === 'WIN') {
            await sleep(750);
            return {
                level: levelNum,
                clicks,
                sec: Number(elapsedSec.toFixed(1)),
                adBoxesUnlocked,
                revives,
                boostersUsed,
            };
        }

        if (state?.status === 'LOSE') {
            assert(revives < 8, `Level ${levelNum}: exceeded max revives (8)`);
            const revived = await clickUiTargetIfAvailable(page, rect, ['revive', 'free_revive', 'btn_revive']);
            assert(revived, `Level ${levelNum}: LOSE popup revive button unavailable`);
            revives++;
            clicks++;
            await sleep(600);
            continue;
        }

        const move = await page.evaluate(() => window.__SCREW_OUT__.getBestMove());
        if ((move && move.reason === 'tray' && (state?.trayEmpty ?? 5) <= 1) || !move || stallTicks > 18) {
            let recovered = false;
            if (adBoxesUnlocked < 2) {
                const boxTarget = await clickUiTargetIfAvailable(page, rect, [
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
                    await sleep(450);
                }
            }
            if (!recovered && allowBoosterFallback && state?.canUnlockSlot) {
                const slotTarget = await clickUiTargetIfAvailable(page, rect, ['skill_slot', 'slot']);
                if (slotTarget) {
                    boostersUsed++;
                    clicks++;
                    stallTicks = 0;
                    recovered = true;
                    await sleep(400);
                }
            }
            if (!recovered && allowBoosterFallback && (state?.trayEmpty ?? 5) < 5) {
                const clearTarget = await clickUiTargetIfAvailable(page, rect, ['skill_clear', 'clear']);
                if (clearTarget) {
                    boostersUsed++;
                    clicks++;
                    stallTicks = 0;
                    recovered = true;
                    await sleep(400);
                }
            }
            if (recovered) continue;
        }

        if (move) {
            const pt = toClientPoint(rect, move.nx, move.ny);
            await page.mouse.click(pt.x, pt.y);
            clicks++;
        }

        await sleep(intervalMs);
    }
}

async function holdShootUntilNextReady(page) {
    const rect = await getCanvasRect(page);
    const shootTarget = await resolveUiTarget(page, ['shoot', 'paint_shoot', 'btn_shoot']);
    const shootPt = toClientPoint(rect, shootTarget.target.nx, shootTarget.target.ny);
    await page.mouse.move(shootPt.x, shootPt.y);
    await page.mouse.down();

    let nextReady = false;
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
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
    assert(nextReady, 'Hold-to-Shoot did not activate btn_next within 15s');
    await sleep(450);
}

async function main() {
    if (!fs.existsSync(path.join(BUILD_DIR, 'index.html'))) {
        throw new Error(`Missing web-mobile build at ${BUILD_DIR}`);
    }

    const arts = JSON.parse(fs.readFileSync(ART_MANIFEST_PATH, 'utf8'));
    assert(arts.length >= 3, 'art_manifest.json must have at least 3 paintings');

    const { server, url } = await startStaticServer(BUILD_DIR);
    const browser = await puppeteer.launch({
        executablePath: CHROME_PATH,
        headless: true,
        args: ['--no-sandbox', '--disable-setuid-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--autoplay-policy=no-user-gesture-required'],
    });

    const errors = [];
    const failedRequests = [];
    const analytics = [];
    const report = {
        timestamp: new Date().toISOString(),
        checks: {},
    };

    try {
        const page = await browser.newPage();
        await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });

        page.on('pageerror', (e) => errors.push(`PAGEERROR: ${e.message || e}`));
        page.on('console', (msg) => {
            const txt = msg.text();
            if (msg.type() === 'error') {
                errors.push(`CONSOLE_ERR: ${txt}`);
            } else if (txt.startsWith('[Analytics] ')) {
                try {
                    analytics.push(JSON.parse(txt.slice('[Analytics] '.length)));
                } catch {
                    // ignore non-json
                }
            }
        });
        page.on('response', (res) => {
            if (res.status() >= 400) {
                failedRequests.push(`${res.status()} ${res.url()}`);
            }
        });

        // ==================== 1. Fresh Start & Monetization Guardrails (R3) ====================
        console.log('\n[E2E 1/3] Verifying fresh Lv 1 inventory & rewarded-video-only guardrails...');
        await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
        await page.evaluate(() => localStorage.clear());
        await page.reload({ waitUntil: 'domcontentloaded', timeout: 30000 });
        await waitForReady(page, errors);

        await clickUiTarget(page, ['play', 'btn_play'], 950);

        const freshSave = await readStoredSave(page);
        assert(freshSave, 'Fresh save missing after starting Lv 1');
        assert(
            JSON.stringify(freshSave.skillCounts) === JSON.stringify({ slot: 1, clear: 1, melt: 1 }),
            `Expected initial skillCounts {slot:1,clear:1,melt:1}, got ${JSON.stringify(freshSave.skillCounts)}`,
        );
        assert(Array.isArray(freshSave.gallery?.claimedRewards) && freshSave.gallery.claimedRewards.length === 0, 'claimedRewards must start empty');
        assert(Array.isArray(freshSave.gallery?.doubleClaimedRewards) && freshSave.gallery.doubleClaimedRewards.length === 0, 'doubleClaimedRewards must start empty');
        assert(Array.isArray(freshSave.claimedLevelMilestones) && freshSave.claimedLevelMilestones.length === 0, 'claimedLevelMilestones must start empty');

        // Confirm boxes 2 & 3 are locked and require rewarded ad
        const boxesBefore = await inspectLockedBoxes(page);
        assert(boxesBefore.length === 4, `Expected 4 target boxes, got ${boxesBefore.length}`);
        assert(!boxesBefore[0].locked && !boxesBefore[1].locked, 'Boxes 0 & 1 must start unlocked');
        assert(boxesBefore[2].locked && boxesBefore[3].locked, 'Boxes 2 & 3 must start locked');

        const analyticsStartIdx = analytics.length;
        await clickUiTarget(page, ['box_locked_2', 'unlock_box'], 600);
        const unlockEvents = analytics.slice(analyticsStartIdx);
        assert(
            unlockEvents.some((e) => e.event === 'ad_rewarded_request' && e.placement === 'unlock_box') &&
            unlockEvents.some((e) => e.event === 'ad_rewarded_complete' && e.placement === 'unlock_box'),
            `Unlocking 3rd box did not route through rewarded video placement=unlock_box: ${JSON.stringify(unlockEvents)}`,
        );
        const boxesAfter = await inspectLockedBoxes(page);
        assert(!boxesAfter[2].locked && boxesAfter[3].locked, 'Only 3rd box should unlock after ad');

        // Verify lose popup revive label/icon and absence of IAP/subscription/remove-ad text
        const uiSnap1 = await inspectPopupAndUiState(page);
        assert(uiSnap1.lose.reviveLabel.includes('REVIVE') && uiSnap1.lose.reviveLabel.includes('AD'), `Unexpected revive label: ${uiSnap1.lose.reviveLabel}`);
        assert(uiSnap1.lose.reviveIcon === 'icon_ad_badge', `Revive button missing icon_ad_badge: ${uiSnap1.lose.reviveIcon}`);
        const bannedUiText = uiSnap1.allLabelStrings.filter((s) => /\b(IAP|BUY|PURCHASE|SUBSCRIB|NO ADS|REMOVE ADS|\$\d)\b/i.test(s));
        assert(bannedUiText.length === 0, `Found banned IAP/subscription UI text: ${JSON.stringify(bannedUiText)}`);

        // Play Lv 1 to WIN and confirm no milestone banner is shown
        const lv1Stats = await playLevelToWin(page, 1);
        const lv1Popup = await inspectPopupAndUiState(page);
        assert(lv1Popup.win.active, 'Lv 1 WIN popup not active');
        assert(!lv1Popup.win.milestoneActive && lv1Popup.win.greenTrackActive, 'Lv 1 WIN must NOT show milestone bonus');
        report.checks.freshStartAndGuardrails = { status: 'PASS', lv1Stats };
        console.log(`  PASS: initial={slot:1,clear:1,melt:1}, unlock_box ad-gated, zero IAP UI, Lv 1 won in ${lv1Stats.sec}s`);

        // ==================== 2. PaintScreen Rotation & Double-Claim Persistence (R1 & R4) ====================
        console.log('\n[E2E 2/3] Verifying PaintScreen completion rotation (slot -> clear -> melt), 2X ad double-claim & anti-duplicate...');
        const expectedPaintSequence = [
            { index: 0, art: arts[0], propKey: 'slot', shortName: 'SLOT', iconFrame: 'icon_skill_slot' },
            { index: 1, art: arts[1], propKey: 'clear', shortName: 'CLEAR', iconFrame: 'icon_skill_clear' },
            { index: 2, art: arts[2], propKey: 'melt', shortName: 'MELT', iconFrame: 'icon_skill_melt' },
        ];
        const paintResults = [];

        for (const item of expectedPaintSequence) {
            // Prepare save right near completion of item.art (keeping prior claims intact)
            const curSave = await readStoredSave(page);
            curSave.level = 1;
            curSave.gallery.activeArtId = item.art.id;
            curSave.gallery.filledCounts = curSave.gallery.filledCounts || {};
            curSave.gallery.filledCounts[item.art.id] = Math.max(0, item.art.cells.length - 10);
            await writeStoredSave(page, curSave);

            await page.reload({ waitUntil: 'domcontentloaded', timeout: 30000 });
            await waitForReady(page, errors);

            const beforeCounts = { ...(await readStoredSave(page)).skillCounts };
            await playLevelToWin(page, 1);
            await clickUiTarget(page, ['win_craft', 'start_crafting'], 600);

            await holdShootUntilNextReady(page);
            const afterBaseSave = await readStoredSave(page);
            assert(
                afterBaseSave.skillCounts[item.propKey] === beforeCounts[item.propKey] + 1,
                `Painting ${item.art.id}: expected ${item.propKey} to increment from ${beforeCounts[item.propKey]} to ${beforeCounts[item.propKey] + 1}, got ${afterBaseSave.skillCounts[item.propKey]}`,
            );
            assert(afterBaseSave.gallery.claimedRewards.includes(item.art.id), `${item.art.id} missing from claimedRewards`);

            const paintUiBefore2x = await inspectPopupAndUiState(page);
            assert(paintUiBefore2x.paint.active, 'PaintScreen should be active');
            assert(!paintUiBefore2x.paint.crateActive, 'Crate should be hidden when completion reward panel displays');
            assert(paintUiBefore2x.paint.rewardPanelActive, 'Reward panel should be visible');
            assert(paintUiBefore2x.paint.rewardLabel === `+1 ${item.shortName}`, `Expected "+1 ${item.shortName}", got "${paintUiBefore2x.paint.rewardLabel}"`);
            assert(paintUiBefore2x.paint.rewardIcon === item.iconFrame, `Expected icon "${item.iconFrame}", got "${paintUiBefore2x.paint.rewardIcon}"`);
            assert(paintUiBefore2x.paint.doubleBtnActive, '2X double-claim button should be visible');
            assert(paintUiBefore2x.paint.doubleLabel === `2X +1 ${item.shortName}`, `Expected "2X +1 ${item.shortName}", got "${paintUiBefore2x.paint.doubleLabel}"`);
            assert(paintUiBefore2x.paint.doubleIcon === 'icon_ad_badge', `2X button missing icon_ad_badge: ${paintUiBefore2x.paint.doubleIcon}`);

            // Click 2X double-claim rewarded ad button
            const adIdx = analytics.length;
            await clickUiTarget(page, ['btn_double_reward', 'paint_double', 'double_reward'], 650);
            const doubleAdEvents = analytics.slice(adIdx);
            assert(
                doubleAdEvents.some((e) => e.event === 'ad_rewarded_request' && e.placement === 'paint_double_reward') &&
                doubleAdEvents.some((e) => e.event === 'ad_rewarded_complete' && e.placement === 'paint_double_reward'),
                `2X button did not trigger placement=paint_double_reward: ${JSON.stringify(doubleAdEvents)}`,
            );

            const paintUiAfter2x = await inspectPopupAndUiState(page);
            assert(!paintUiAfter2x.paint.doubleBtnActive, '2X button must hide after double-claim');
            assert(paintUiAfter2x.paint.rewardLabel === `+2 ${item.shortName} CLAIMED!`, `Expected "+2 ${item.shortName} CLAIMED!", got "${paintUiAfter2x.paint.rewardLabel}"`);

            const after2xSave = await readStoredSave(page);
            assert(
                after2xSave.skillCounts[item.propKey] === beforeCounts[item.propKey] + 2,
                `Painting ${item.art.id}: expected ${item.propKey} = ${beforeCounts[item.propKey] + 2} after 2X, got ${after2xSave.skillCounts[item.propKey]}`,
            );
            assert(after2xSave.gallery.doubleClaimedRewards.includes(item.art.id), `${item.art.id} missing from doubleClaimedRewards`);

            // Reload and confirm +2 persists
            await page.reload({ waitUntil: 'domcontentloaded', timeout: 30000 });
            await waitForReady(page, errors);
            const reloadedSave = await readStoredSave(page);
            assert(
                reloadedSave.skillCounts[item.propKey] === beforeCounts[item.propKey] + 2,
                `Painting ${item.art.id} after reload: expected ${item.propKey} = ${beforeCounts[item.propKey] + 2}, got ${reloadedSave.skillCounts[item.propKey]}`,
            );
            assert(reloadedSave.gallery.claimedRewards.includes(item.art.id) && reloadedSave.gallery.doubleClaimedRewards.includes(item.art.id), 'Claim arrays lost after reload');

            paintResults.push({ artId: item.art.id, propKey: item.propKey, before: beforeCounts[item.propKey], after2x: reloadedSave.skillCounts[item.propKey] });
            console.log(`  PASS: ${item.art.id} -> +1 ${item.shortName} -> 2X -> +2 total (persisted)`);
        }

        // Anti-duplicate revisit check: even if all 12 paintings are marked completed (revisiting lucky_cat),
        // shooting in PaintScreen must NOT duplicate base or double reward.
        const revisitSetup = await readStoredSave(page);
        for (const a of arts) {
            revisitSetup.gallery.filledCounts[a.id] = a.cells.length;
        }
        revisitSetup.gallery.activeArtId = arts[0].id;
        await writeStoredSave(page, revisitSetup);
        await page.reload({ waitUntil: 'domcontentloaded', timeout: 30000 });
        await waitForReady(page, errors);

        const countsBeforeRevisit = { ...(await readStoredSave(page)).skillCounts };
        await playLevelToWin(page, 1);
        await clickUiTarget(page, ['win_craft', 'start_crafting'], 600);
        await holdShootUntilNextReady(page);
        const revisitUi = await inspectPopupAndUiState(page);
        assert(!revisitUi.paint.rewardPanelActive && !revisitUi.paint.doubleBtnActive, 'Revisiting completed painting must not show reward or 2X button');
        const countsAfterRevisit = (await readStoredSave(page)).skillCounts;
        assert(
            JSON.stringify(countsAfterRevisit) === JSON.stringify(countsBeforeRevisit),
            `Revisiting completed painting mutated inventory: ${JSON.stringify(countsBeforeRevisit)} -> ${JSON.stringify(countsAfterRevisit)}`,
        );

        report.checks.paintCompletionAndDoubleClaim = { status: 'PASS', paintResults, revisitAntiDuplicate: 'PASS' };
        console.log('  PASS: Revisiting completed painting granted 0 duplicate rewards');

        // ==================== 3. Every-5-Level Milestone Rewards (PopupsController, R2 & R4) ====================
        console.log('\n[E2E 3/3] Verifying Lv 5 (CLEAR), Lv 5 replay (no duplicate), and Lv 10 (MELT) milestones...');

        // Reset claimedLevelMilestones cleanly before Lv 5 & Lv 10 checks
        const cleanMsSave = await readStoredSave(page);
        cleanMsSave.claimedLevelMilestones = [];
        await writeStoredSave(page, cleanMsSave);
        await page.reload({ waitUntil: 'domcontentloaded', timeout: 30000 });
        await waitForReady(page, errors);

        // 3a. Lv 5 first clear -> +1 CLEAR
        const beforeLv5 = { ...(await readStoredSave(page)).skillCounts };
        const lv5Stats = await playLevelToWin(page, 5, { timeoutSec: 220, intervalMs: 185, allowBoosterFallback: false });
        const lv5Ui = await inspectPopupAndUiState(page);
        assert(lv5Ui.win.active, 'Lv 5 WIN popup not active');
        assert(lv5Ui.win.milestoneActive && !lv5Ui.win.greenTrackActive, 'Lv 5 WIN must display milestone pill instead of static 100% bar');
        assert(lv5Ui.win.milestoneLabel === 'LV 5 BONUS: +1 CLEAR', `Expected "LV 5 BONUS: +1 CLEAR", got "${lv5Ui.win.milestoneLabel}"`);
        assert(lv5Ui.win.milestoneIcon === 'icon_skill_clear', `Expected icon_skill_clear, got ${lv5Ui.win.milestoneIcon}`);

        const afterLv5 = await readStoredSave(page);
        assert(
            afterLv5.skillCounts.clear === beforeLv5.clear + 1,
            `Lv 5 win expected clear=${beforeLv5.clear + 1}, got ${afterLv5.skillCounts.clear}`,
        );
        assert(afterLv5.claimedLevelMilestones.includes(5), 'Lv 5 missing from claimedLevelMilestones');

        // Reload and confirm Lv 5 milestone persists
        await page.reload({ waitUntil: 'domcontentloaded', timeout: 30000 });
        await waitForReady(page, errors);
        const reloadedLv5 = await readStoredSave(page);
        assert(reloadedLv5.claimedLevelMilestones.includes(5), 'Lv 5 milestone did not persist across reload');
        assert(reloadedLv5.skillCounts.clear === beforeLv5.clear + 1, 'Lv 5 clear count changed after reload');
        console.log(`  PASS: Lv 5 won (${lv5Stats.sec}s, adBoxes=${lv5Stats.adBoxesUnlocked}, revives=${lv5Stats.revives}) -> LV 5 BONUS: +1 CLEAR`);

        // 3b. Replay Lv 5 -> 0 duplicate milestone rewards
        const lv5ReplayStats = await playLevelToWin(page, 5, { timeoutSec: 220, intervalMs: 185, allowBoosterFallback: false });
        const lv5ReplayUi = await inspectPopupAndUiState(page);
        assert(lv5ReplayUi.win.active, 'Lv 5 replay WIN popup not active');
        assert(!lv5ReplayUi.win.milestoneActive && lv5ReplayUi.win.greenTrackActive, 'Replaying Lv 5 must NOT show duplicate milestone banner');
        const afterLv5Replay = await readStoredSave(page);
        assert(
            afterLv5Replay.skillCounts.clear === beforeLv5.clear + 1,
            `Lv 5 replay granted duplicate clear prop: expected ${beforeLv5.clear + 1}, got ${afterLv5Replay.skillCounts.clear}`,
        );
        assert(
            afterLv5Replay.claimedLevelMilestones.filter((x) => x === 5).length === 1,
            'claimedLevelMilestones must not duplicate 5',
        );
        console.log(`  PASS: Lv 5 replay (${lv5ReplayStats.sec}s) granted 0 duplicate props`);

        // 3c. Lv 10 first clear -> +1 MELT
        const beforeLv10 = { ...(await readStoredSave(page)).skillCounts };
        const lv10Stats = await playLevelToWin(page, 10, { timeoutSec: 260, intervalMs: 180, allowBoosterFallback: false });
        const lv10Ui = await inspectPopupAndUiState(page);
        assert(lv10Ui.win.active, 'Lv 10 WIN popup not active');
        assert(lv10Ui.win.milestoneActive && !lv10Ui.win.greenTrackActive, 'Lv 10 WIN must display milestone pill');
        assert(lv10Ui.win.milestoneLabel === 'LV 10 BONUS: +1 MELT', `Expected "LV 10 BONUS: +1 MELT", got "${lv10Ui.win.milestoneLabel}"`);
        assert(lv10Ui.win.milestoneIcon === 'icon_skill_melt', `Expected icon_skill_melt, got ${lv10Ui.win.milestoneIcon}`);

        const afterLv10 = await readStoredSave(page);
        assert(
            afterLv10.skillCounts.melt === beforeLv10.melt + 1,
            `Lv 10 win expected melt=${beforeLv10.melt + 1}, got ${afterLv10.skillCounts.melt}`,
        );
        assert(afterLv10.claimedLevelMilestones.includes(10), 'Lv 10 missing from claimedLevelMilestones');

        await page.reload({ waitUntil: 'domcontentloaded', timeout: 30000 });
        await waitForReady(page, errors);
        const reloadedLv10 = await readStoredSave(page);
        assert(reloadedLv10.claimedLevelMilestones.includes(5) && reloadedLv10.claimedLevelMilestones.includes(10), 'Milestones [5, 10] lost after reload');
        assert(reloadedLv10.skillCounts.melt === beforeLv10.melt + 1, 'Lv 10 melt count changed after reload');
        console.log(`  PASS: Lv 10 won (${lv10Stats.sec}s, adBoxes=${lv10Stats.adBoxesUnlocked}, revives=${lv10Stats.revives}) -> LV 10 BONUS: +1 MELT`);

        report.checks.levelMilestones = {
            status: 'PASS',
            lv5: { ...lv5Stats, label: lv5Ui.win.milestoneLabel },
            lv5Replay: { ...lv5ReplayStats, duplicateGranted: false },
            lv10: { ...lv10Stats, label: lv10Ui.win.milestoneLabel },
        };

        assert(failedRequests.length === 0, `HTTP >= 400 responses: ${failedRequests.join('; ')}`);
        assert(errors.length === 0, `Console/Page errors: ${errors.join('; ')}`);
    } finally {
        await browser.close();
        server.close();
    }

    fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2), 'utf8');
    console.log('\n================================================');
    console.log('E2E REWARDS & GUARDRAIL VERIFICATION PASSED!');
    console.log(`Report: ${REPORT_PATH}`);
    console.log('================================================');
}

main().catch((err) => {
    console.error('[E2E Rewards Verify] FAILED:', err);
    process.exit(1);
});
