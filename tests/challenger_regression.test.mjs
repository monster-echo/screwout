#!/usr/bin/env node
/**
 * Gate 2 Challenger Regression Tests:
 *   1. LevelLogic algorithmic invariant & stress fuzzing (incl. stale boxDataArr fallback bug)
 *   2. PixelGalleryLogic save migration & monotonic fill-ratio checks
 *   3. Sprite-sheet pixel integrity regressions (ui_progress_track hollow/speckled interior & crate_front occlusion)
 *
 * Run with Node 24:
 *   node --experimental-strip-types tests/challenger_regression.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
    generateLevelOneAssignments,
    generateSegmentedAssignments,
    selectNextBoxColor,
    computeSafeBoundsFit,
} from '../assets/scripts/core/LevelLogic.ts';

import {
    SKILL_META,
    claimLevelMilestoneState,
    claimPaintCompletionRewardState,
    claimPaintDoubleRewardState,
    getLevelMilestoneProp,
    getPaintCompletionProp,
    getVerticalFillRatio,
    migrateSaveData,
} from '../assets/scripts/core/PixelGalleryLogic.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');
const RESOURCES_DIR = path.join(PROJECT_ROOT, 'assets', 'resources');
const LEVELS_DIR = path.join(RESOURCES_DIR, 'levels');
const DIFFICULTY_PATH = path.join(RESOURCES_DIR, 'config', 'difficulty.json');
const ART_MANIFEST_PATH = path.join(RESOURCES_DIR, 'config', 'art_manifest.json');

function createSeededRng(seed = 123456789) {
    let s = seed >>> 0;
    return () => {
        s = (1664525 * s + 1013904223) >>> 0;
        return s / 0x100000000;
    };
}

function decodePngRgba(filePath) {
    const buf = fs.readFileSync(filePath);
    const sig = '89504e470d0a1a0a';
    assert.equal(buf.subarray(0, 8).toString('hex'), sig, `${filePath}: invalid PNG signature`);

    let off = 8;
    let width = 0;
    let height = 0;
    let bitDepth = 0;
    let colorType = 0;
    const idatChunks = [];

    while (off < buf.length) {
        const len = buf.readUInt32BE(off);
        const type = buf.subarray(off + 4, off + 8).toString('ascii');
        const data = buf.subarray(off + 8, off + 8 + len);
        off += 12 + len;

        if (type === 'IHDR') {
            width = data.readUInt32BE(0);
            height = data.readUInt32BE(4);
            bitDepth = data[8];
            colorType = data[9];
        } else if (type === 'IDAT') {
            idatChunks.push(data);
        } else if (type === 'IEND') {
            break;
        }
    }

    assert.equal(bitDepth, 8, `${filePath}: expected 8-bit PNG`);
    assert.equal(colorType, 6, `${filePath}: expected RGBA (colorType=6) PNG`);

    const raw = zlib.inflateSync(Buffer.concat(idatChunks));
    const bpp = 4;
    const stride = width * bpp;
    const pixels = Buffer.alloc(height * stride);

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
        const ftype = raw[y * (stride + 1)];
        const rowIn = y * (stride + 1) + 1;
        const rowOut = y * stride;
        for (let x = 0; x < stride; x++) {
            const val = raw[rowIn + x];
            const a = x >= bpp ? pixels[rowOut + x - bpp] : 0;
            const b = y > 0 ? pixels[rowOut - stride + x] : 0;
            const c = (x >= bpp && y > 0) ? pixels[rowOut - stride + x - bpp] : 0;
            let recon = val;
            if (ftype === 1) recon = (val + a) & 0xff;
            else if (ftype === 2) recon = (val + b) & 0xff;
            else if (ftype === 3) recon = (val + ((a + b) >> 1)) & 0xff;
            else if (ftype === 4) recon = (val + paeth(a, b, c)) & 0xff;
            pixels[rowOut + x] = recon;
        }
    }

    return { width, height, pixels };
}

test('Regression: generateSegmentedAssignments must never emit initial boxDataArr colors missing from screwArr when fallback triggers', () => {
    const cfg = {
        difficulty: 'edge_many_colors_small_seg',
        color_count: [10, 10, 10, 10],
        progress: [20, 40, 60, 100],
    };
    const rng = createSeededRng(7919);
    const res = generateSegmentedAssignments(cfg, 15, rng);

    const counts = new Map();
    for (const [col] of res.screwArr) {
        counts.set(col, (counts.get(col) || 0) + 1);
    }

    assert.equal(res.screwArr.length, 15);
    assert.ok(res.boxDataArr.length >= 2, 'boxDataArr must have >= 2 initial colors');
    for (const boxColor of res.boxDataArr) {
        assert.ok(
            (counts.get(boxColor) || 0) >= 3,
            `Initial box color ${boxColor} has ${counts.get(boxColor) || 0} screws in screwArr (boxDataArr=${JSON.stringify(res.boxDataArr)}, counts=${JSON.stringify([...counts.entries()])})`,
        );
    }
});

test('Regression: ui_progress_track in ui_sheet.png must have solid track interior (no chroma-punched alpha=0 hole)', () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(RESOURCES_DIR, 'config', 'ui_sheet_manifest.json'), 'utf8'));
    const meta = manifest.frames.ui_progress_track;
    assert.ok(meta, 'ui_progress_track missing from ui_sheet_manifest.json');

    const { width, pixels } = decodePngRgba(path.join(RESOURCES_DIR, 'sprites', 'atlases', 'ui_sheet.png'));
    const cx = meta.x + Math.floor(meta.w / 2);
    const cy = meta.y + Math.floor(meta.h / 2);
    const centerAlpha = pixels[(cy * width + cx) * 4 + 3];

    assert.ok(
        centerAlpha >= 200,
        `ui_progress_track center pixel alpha is ${centerAlpha} (expected >= 200 solid groove, not punched-out transparent hole)`,
    );
});

test('Regression: crate_front in gameplay_sheet.png must be a front-lip overlay (transparent upper back-wall opening so screws in crate remain visible)', () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(RESOURCES_DIR, 'config', 'gameplay_sheet_manifest.json'), 'utf8'));
    const meta = manifest.frames.crate_front;
    assert.ok(meta, 'crate_front missing from gameplay_sheet_manifest.json');

    const { width, pixels } = decodePngRgba(path.join(RESOURCES_DIR, 'sprites', 'atlases', 'gameplay_sheet.png'));
    // Sample upper-center interior (x: 35%..65%, y: 25%..45%) where crate_pile/win_pile screws sit behind crate_front
    let opaqueCount = 0;
    let totalCount = 0;
    const x0 = meta.x + Math.floor(meta.w * 0.35);
    const x1 = meta.x + Math.floor(meta.w * 0.65);
    const y0 = meta.y + Math.floor(meta.h * 0.25);
    const y1 = meta.y + Math.floor(meta.h * 0.45);
    for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
            totalCount++;
            if (pixels[(y * width + x) * 4 + 3] >= 32) {
                opaqueCount++;
            }
        }
    }
    const opaqueRatio = opaqueCount / Math.max(1, totalCount);
    assert.ok(
        opaqueRatio < 0.1,
        `crate_front upper-interior opaque ratio is ${(opaqueRatio * 100).toFixed(1)}% (occludes win_pile/crate_pile screws)`,
    );
});

test('Stress: LevelLogic 500+ randomized seeds, selectNextBoxColor, and 101 levels x 5 extreme aspect ratios', () => {
    const difficultyList = JSON.parse(fs.readFileSync(DIFFICULTY_PATH, 'utf8'));

    for (let seed = 1; seed <= 500; seed++) {
        const rng = createSeededRng(seed * 2654435761);
        const cfg = difficultyList[seed % difficultyList.length];
        const totalHoles = 3 * (2 + Math.floor(rng() * 75));
        const res = generateSegmentedAssignments(cfg, totalHoles, rng);
        assert.equal(res.screwArr.length, totalHoles);

        const counts = new Map();
        for (const [c] of res.screwArr) counts.set(c, (counts.get(c) || 0) + 1);
        for (const [c, cnt] of counts) {
            assert.equal(cnt % 3, 0, `seed=${seed} color=${c} cnt=${cnt}`);
        }
        for (const bc of res.boxDataArr) {
            assert.ok((counts.get(bc) || 0) >= 3, `seed=${seed} boxColor=${bc} cnt=${counts.get(bc)}`);
        }

        const lv1 = generateLevelOneAssignments(totalHoles, rng);
        assert.equal(lv1.screwArr.length, totalHoles);
    }

    const rngSel = createSeededRng(4242);
    for (let i = 0; i < 500; i++) {
        const counts = new Map([[1, 3], [2, 6], [3, 3]]);
        const picked = selectNextBoxColor([1], [[2, 0]], [[3, 1], [3, 2], [2, 3]], counts, 6, rngSel);
        assert.ok((counts.get(picked) || 0) >= 3);
    }

    const getSafeRect = (visW, visH, topIn = 0, botIn = 0) => {
        const designH = visH * (750 / visW);
        const compact = designH < 1200;
        const containerY = -45 - Math.round(topIn * 0.45);
        const worldTop = designH * 0.5 - ((compact ? 300 : 380) + topIn + 8);
        const worldBottom = -designH * 0.5 + ((compact ? 135 : 160) + botIn + 16);
        return {
            minX: -353,
            maxX: 353,
            minY: worldBottom - containerY,
            maxY: Math.max(worldBottom - containerY + 120, worldTop - containerY),
        };
    };

    const rects = [
        getSafeRect(320, 568, 0, 0),
        getSafeRect(390, 844, 59, 34),
        getSafeRect(750, 1334, 0, 0),
        getSafeRect(768, 1024, 0, 0),
        getSafeRect(1024, 1366, 20, 20),
    ];

    for (let lv = 0; lv <= 100; lv++) {
        const lvData = JSON.parse(fs.readFileSync(path.join(LEVELS_DIR, `lv_${lv}.json`), 'utf8'));
        for (const r of rects) {
            const { fittedLevel, scale } = computeSafeBoundsFit(lvData, r);
            assert.ok(scale > 0 && scale <= 1.0001);
            for (const layer of fittedLevel.layers) {
                for (const b of layer.boards) {
                    const rad = ((b.angle || 0) * Math.PI) / 180;
                    const ca = Math.cos(rad);
                    const sa = Math.sin(rad);
                    const hw = (b.size[0] * Math.abs(b.scale[0]) * Math.abs(ca) + b.size[1] * Math.abs(b.scale[1]) * Math.abs(sa)) * 0.5;
                    const hh = (b.size[0] * Math.abs(b.scale[0]) * Math.abs(sa) + b.size[1] * Math.abs(b.scale[1]) * Math.abs(ca)) * 0.5;
                    assert.ok(b.pos[0] - hw >= r.minX - 1e-3 && b.pos[0] + hw <= r.maxX + 1e-3);
                    assert.ok(b.pos[1] - hh >= r.minY - 1e-3 && b.pos[1] + hh <= r.maxY + 1e-3);
                }
            }
        }
    }
});

test('Stress: PixelGalleryLogic malformed v1 saves & fill-ratio monotonicity', () => {
    const malformed = [
        null, undefined, '', 'null', '123', '[]', '{}', '{bad',
        { level: NaN, maxLevel: Infinity, bolts: -999, sound: 'yes', vibrate: 0 },
        { v: 1, data: { level: 50, maxLevel: 10, activeTheme: 'nonexistent' } },
        JSON.stringify({ v: 1, data: null }),
    ];
    for (const input of malformed) {
        const res = migrateSaveData(input, 101);
        assert.ok(Number.isInteger(res.level) && res.level >= 1 && res.level <= 101);
        assert.ok(Number.isInteger(res.maxLevel) && res.maxLevel >= res.level && res.maxLevel <= 101);
        assert.ok(Number.isInteger(res.bolts) && res.bolts >= 0);
        assert.equal(res.activeTheme, 'dessert');
    }

    const arts = JSON.parse(fs.readFileSync(ART_MANIFEST_PATH, 'utf8'));
    for (const a of arts) {
        let prev = 0;
        for (let f = 0; f <= a.cells.length; f++) {
            const ratio = getVerticalFillRatio(a, f);
            assert.ok(ratio >= prev - 1e-9 && ratio >= 0 && ratio <= 1);
            prev = ratio;
        }
    }
});

function getAlphaHorizontalPadding(img, frame) {
    let minX = frame.w;
    let maxX = -1;
    for (let ly = 0; ly < frame.h; ly++) {
        const y = frame.y + ly;
        for (let lx = 0; lx < frame.w; lx++) {
            const x = frame.x + lx;
            const alpha = img.pixels[(y * img.width + x) * 4 + 3];
            if (alpha > 0) {
                if (lx < minX) minX = lx;
                if (lx > maxX) maxX = lx;
            }
        }
    }
    assert.ok(maxX >= minX, 'Frame has no opaque pixels');
    return {
        leftPad: minX,
        rightPad: frame.w - 1 - maxX,
    };
}

test('Regression: btn_pill_* and btn_play_cta in ui_sheet.png have trimmed horizontal padding (<= 6px) and valid 9-slice caps', () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(RESOURCES_DIR, 'config', 'ui_sheet_manifest.json'), 'utf8'));
    const uiImg = decodePngRgba(path.join(RESOURCES_DIR, 'sprites', 'atlases', 'ui_sheet.png'));

    const targets = [
        { name: 'btn_pill_green', minRenderedW: 120 },
        { name: 'btn_pill_pink', minRenderedW: 120 },
        { name: 'btn_pill_orange', minRenderedW: 120 },
        { name: 'btn_pill_teal', minRenderedW: 120 },
        { name: 'btn_pill_purple', minRenderedW: 120 },
        { name: 'btn_pill_muted', minRenderedW: 120 },
        { name: 'btn_play_cta', minRenderedW: 220 },
    ];

    for (const { name, minRenderedW } of targets) {
        const meta = manifest.frames[name];
        assert.ok(meta, `${name} missing from ui_sheet_manifest.json`);
        const { leftPad, rightPad } = getAlphaHorizontalPadding(uiImg, meta);
        assert.ok(leftPad <= 6, `${name} left transparent margin is ${leftPad}px (expected <= 6px)`);
        assert.ok(rightPad <= 6, `${name} right transparent margin is ${rightPad}px (expected <= 6px)`);
        assert.ok(
            meta.borderLeft + meta.borderRight < minRenderedW,
            `${name} 9-slice horizontal caps (${meta.borderLeft}+${meta.borderRight}) >= minRenderedW (${minRenderedW})`,
        );
    }
});

test('Regression: ui_progress_track and ui_progress_fill have aligned trimmed horizontal padding (<= 6px) and opaque centers', () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(RESOURCES_DIR, 'config', 'ui_sheet_manifest.json'), 'utf8'));
    const uiImg = decodePngRgba(path.join(RESOURCES_DIR, 'sprites', 'atlases', 'ui_sheet.png'));

    const track = manifest.frames.ui_progress_track;
    const fill = manifest.frames.ui_progress_fill;
    assert.ok(track, 'ui_progress_track missing from ui_sheet_manifest.json');
    assert.ok(fill, 'ui_progress_fill missing from ui_sheet_manifest.json');

    const trackPad = getAlphaHorizontalPadding(uiImg, track);
    const fillPad = getAlphaHorizontalPadding(uiImg, fill);
    assert.ok(trackPad.leftPad <= 6 && trackPad.rightPad <= 6, `ui_progress_track padding out of bounds: ${JSON.stringify(trackPad)}`);
    assert.ok(fillPad.leftPad <= 6 && fillPad.rightPad <= 6, `ui_progress_fill padding out of bounds: ${JSON.stringify(fillPad)}`);
    assert.ok(Math.abs(trackPad.leftPad - fillPad.leftPad) <= 4, `track/fill left padding misaligned: ${trackPad.leftPad} vs ${fillPad.leftPad}`);
    assert.ok(Math.abs(trackPad.rightPad - fillPad.rightPad) <= 4, `track/fill right padding misaligned: ${trackPad.rightPad} vs ${fillPad.rightPad}`);

    for (const [name, meta] of [['ui_progress_track', track], ['ui_progress_fill', fill]]) {
        const cx = meta.x + Math.floor(meta.w / 2);
        const cy = meta.y + Math.floor(meta.h / 2);
        const alpha = uiImg.pixels[(cy * uiImg.width + cx) * 4 + 3];
        assert.ok(alpha >= 200, `${name} center pixel alpha is ${alpha} (expected >= 200)`);
    }
});

test('Regression: logo_screw_out.png matches tight ~1.314:1 aspect ratio of logo_master_rgba.png without large sidebars', () => {
    const logoPath = path.join(RESOURCES_DIR, 'sprites', 'backgrounds', 'logo_screw_out.png');
    const masterPath = path.join(PROJECT_ROOT, 'store_assets', 'flow_brand', 'logo', 'logo_master_rgba.png');
    const logoImg = decodePngRgba(logoPath);
    const masterImg = decodePngRgba(masterPath);

    assert.equal(logoImg.width, 980, `logo_screw_out.png width is ${logoImg.width}, expected 980`);
    assert.equal(logoImg.height, 746, `logo_screw_out.png height is ${logoImg.height}, expected 746`);

    const logoRatio = logoImg.width / logoImg.height;
    const masterRatio = masterImg.width / masterImg.height;
    const relDiff = Math.abs(logoRatio - masterRatio) / masterRatio;
    assert.ok(
        relDiff <= 0.01,
        `logo_screw_out.png aspect ${logoRatio.toFixed(4)} differs from logo_master_rgba.png aspect ${masterRatio.toFixed(4)} by ${(relDiff * 100).toFixed(2)}%`,
    );

    const { leftPad, rightPad } = getAlphaHorizontalPadding(logoImg, { x: 0, y: 0, w: logoImg.width, h: logoImg.height });
    assert.ok(leftPad <= 12 && rightPad <= 12, `logo_screw_out.png has large transparent sidebars: left=${leftPad}px, right=${rightPad}px`);
});

test('Regression: gameplay_sheet contains board_hole and sprinkle frames and game/*.ts has no runtime fx_crumb_1 reference', () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(RESOURCES_DIR, 'config', 'gameplay_sheet_manifest.json'), 'utf8'));
    const gpImg = decodePngRgba(path.join(RESOURCES_DIR, 'sprites', 'atlases', 'gameplay_sheet.png'));

    for (const frameName of ['board_hole', 'sprinkle']) {
        const meta = manifest.frames[frameName];
        assert.ok(meta, `${frameName} missing from gameplay_sheet_manifest.json`);
        assert.ok(meta.w > 0 && meta.h > 0, `${frameName} has invalid dimensions`);
        const pad = getAlphaHorizontalPadding(gpImg, meta);
        assert.ok(pad.leftPad < meta.w && pad.rightPad < meta.w, `${frameName} appears empty in gameplay_sheet.png`);
    }

    const gameDir = path.join(PROJECT_ROOT, 'assets', 'scripts', 'game');
    const tsFiles = fs.readdirSync(gameDir).filter((f) => f.endsWith('.ts'));
    for (const file of tsFiles) {
        const src = fs.readFileSync(path.join(gameDir, file), 'utf8');
        const noComments = src
            .replace(/\/\*[\s\S]*?\*\//g, '')
            .replace(/\/\/.*$/gm, '');
        assert.ok(
            !/['"`]fx_crumb_1['"`]/.test(noComments) && !noComments.includes('fx_crumb_1'),
            `assets/scripts/game/${file} still references fx_crumb_1 at runtime`,
        );
    }
});

test('Regression: ToastView.show() must cancel prior tweens via Tween.stopAllByTarget instead of tween(...).stop() no-op', () => {
    const toastSrc = fs.readFileSync(path.join(PROJECT_ROOT, 'assets', 'scripts', 'ui', 'ToastView.ts'), 'utf8');
    assert.ok(
        !/tween\s*\(\s*this\._(?:node|opacity)\s*\)\s*\.stop\s*\(/.test(toastSrc),
        'ToastView.show() calls tween(target).stop() on a newly created Tween instance, which does not cancel prior fade-out tweens (reproduced: re-triggering toast at 1.1s causes premature dismissal 650ms later)',
    );
    assert.ok(
        toastSrc.includes('Tween.stopAllByTarget(this._node)') && toastSrc.includes('Tween.stopAllByTarget(this._opacity)'),
        'ToastView.show() must call Tween.stopAllByTarget(this._node) and Tween.stopAllByTarget(this._opacity) before starting new tweens',
    );
});

test('Regression: pre-existing screw_out_save_v2 migration preserves inventory/claims & prevents duplicate milestone or painting rewards', () => {
    const legacyV2 = {
        v: 2,
        data: {
            level: 5,
            maxLevel: 7,
            bolts: 90,
            sound: false,
            vibrate: true,
            skillCounts: { slot: 3, clear: 2, melt: 4 },
            gallery: {
                activeArtId: 'cute_panda',
                filledCounts: { lucky_cat: 334, cute_panda: 18 },
                claimedRewards: ['lucky_cat'],
            },
            activeTheme: 'dessert',
        },
    };

    const migrated = migrateSaveData(legacyV2, 101);
    assert.deepEqual(migrated.skillCounts, { slot: 3, clear: 2, melt: 4 });
    assert.deepEqual(migrated.gallery.claimedRewards, ['lucky_cat']);
    assert.deepEqual(migrated.gallery.doubleClaimedRewards, []);
    assert.deepEqual(migrated.claimedLevelMilestones, []);

    // Already-claimed painting cannot be re-claimed even if revisited
    assert.deepEqual(claimPaintCompletionRewardState(migrated, 'lucky_cat', 0), { granted: false, propKey: null });
    assert.deepEqual(migrated.skillCounts, { slot: 3, clear: 2, melt: 4 });

    // Double-claim on migrated painting grants exact +1 matching rotation prop ('slot') once
    assert.deepEqual(claimPaintDoubleRewardState(migrated, 'lucky_cat', 0), { granted: true, propKey: 'slot' });
    assert.deepEqual(migrated.skillCounts, { slot: 4, clear: 2, melt: 4 });
    assert.deepEqual(claimPaintDoubleRewardState(migrated, 'lucky_cat', 0), { granted: false, propKey: null });

    // Adjacent non-milestone levels (4, 6) and milestone levels (5, 15, 20, 100) + repeated claim on same level
    assert.equal(getLevelMilestoneProp(4), null);
    assert.equal(getLevelMilestoneProp(6), null);
    assert.equal(getLevelMilestoneProp(15), 'clear');
    assert.equal(getLevelMilestoneProp(20), 'melt');
    assert.equal(getLevelMilestoneProp(100), 'melt');

    assert.deepEqual(claimLevelMilestoneState(migrated, 4), { granted: false, propKey: null });
    assert.deepEqual(claimLevelMilestoneState(migrated, 6), { granted: false, propKey: null });
    assert.deepEqual(claimLevelMilestoneState(migrated, 5), { granted: true, propKey: 'clear' });
    assert.deepEqual(claimLevelMilestoneState(migrated, 5), { granted: false, propKey: null });
    assert.deepEqual(claimLevelMilestoneState(migrated, 15), { granted: true, propKey: 'clear' });
    assert.deepEqual(claimLevelMilestoneState(migrated, 20), { granted: true, propKey: 'melt' });
    assert.deepEqual(claimLevelMilestoneState(migrated, 100), { granted: true, propKey: 'melt' });
    assert.deepEqual(migrated.claimedLevelMilestones, [5, 15, 20, 100]);
    assert.deepEqual(migrated.skillCounts, { slot: 4, clear: 4, melt: 6 });

    // SKILL_META shortName never duplicates '+1' in display strings
    for (const key of ['slot', 'clear', 'melt']) {
        const shortName = SKILL_META[key].shortName;
        assert.ok(!shortName.includes('+1'), `${key}.shortName "${shortName}" must not include "+1"`);
        assert.equal(getPaintCompletionProp(-1, ['slot', 'clear', 'melt'].indexOf(key)), key);
    }
});

test('Regression: PaintScreen double-claim ad failure resets _isDoublingAd and strict ad-gating has zero IAP or free bypasses', () => {
    const paintSrc = fs.readFileSync(path.join(PROJECT_ROOT, 'assets', 'scripts', 'ui', 'PaintScreen.ts'), 'utf8');
    const levelSrc = fs.readFileSync(path.join(PROJECT_ROOT, 'assets', 'scripts', 'game', 'LevelController.ts'), 'utf8');
    const popupsSrc = fs.readFileSync(path.join(PROJECT_ROOT, 'assets', 'scripts', 'ui', 'PopupsController.ts'), 'utf8');
    const dataMgrSrc = fs.readFileSync(path.join(PROJECT_ROOT, 'assets', 'scripts', 'core', 'DataManager.ts'), 'utf8');

    // PaintScreen captures pending reward artTitle/artId/artIndex before spill-over and resets _isDoublingAd on fail
    assert.ok(paintSrc.includes("showRewardedAd(\n            'paint_double_reward'"), 'PaintScreen must use paint_double_reward placement');
    const onFailedMatches = paintSrc.match(/this\._isDoublingAd\s*=\s*false/g) || [];
    assert.ok(onFailedMatches.length >= 4, 'PaintScreen must reset _isDoublingAd in open, setActive(false), onRewarded, and onFailed');

    // Locked box & revive strictly require showRewardedAd with zero free fallback
    const boxLockBlock = levelSrc.match(/public\s+onBoxLockClick\s*\([^)]*\)[^{]*\{([\s\S]*?)\n    \}/);
    assert.ok(boxLockBlock && boxLockBlock[1].includes("showRewardedAd('unlock_box'"), 'onBoxLockClick must gate behind unlock_box ad');
    assert.ok(popupsSrc.includes("showRewardedAd('revive'"), 'PopupsController revive must gate behind revive ad');
    assert.ok(!dataMgrSrc.includes('SkillType.UNLOCK_BOX'), 'DataManager must never map SkillType.UNLOCK_BOX');

    // Zero IAP / subscription / paid ad-removal symbols across assets/scripts
    const scriptFiles = [];
    const walk = (dir) => {
        for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
            const p = path.join(dir, ent.name);
            if (ent.isDirectory()) walk(p);
            else if (ent.name.endsWith('.ts')) scriptFiles.push(p);
        }
    };
    walk(path.join(PROJECT_ROOT, 'assets', 'scripts'));
    for (const file of scriptFiles) {
        const noComments = fs.readFileSync(file, 'utf8')
            .replace(/\/\*[\s\S]*?\*\//g, '')
            .replace(/\/\/.*$/gm, '');
        assert.ok(
            !/\b(IAPManager|purchaseProduct|buyProduct|removeAds|remove_ads|noAds|StoreKit|BillingClient)\b/i.test(noComments),
            `Banned IAP/paid-ad-removal symbol found in ${path.relative(PROJECT_ROOT, file)}`,
        );
    }
});

test('Regression: AdMobBridge.mm guards retryAttempt/preloadToken reset with if (!ins.rewardedLoading) inside showRewarded:', () => {
    const mmPath = path.join(PROJECT_ROOT, 'native', 'ios', 'admob', 'AdMobBridge.mm');
    const engineMmPath = path.join(PROJECT_ROOT, 'native', 'engine', 'ios', 'AdMobBridge.mm');
    const mm = fs.readFileSync(mmPath, 'utf8');
    const engineMm = fs.readFileSync(engineMmPath, 'utf8');
    assert.equal(mm, engineMm, 'native/ios/admob/AdMobBridge.mm must match native/engine/ios/AdMobBridge.mm');

    const showRewardedMatch = mm.match(/\+\s*\(void\)showRewarded:\(NSString\s*\*\)placement\s*\{([\s\S]*?)\n\}/);
    assert.ok(showRewardedMatch, '+[AdMobBridge showRewarded:] body not found');
    const showBody = showRewardedMatch[1];

    // preloadToken += 1 and retryAttempt = 0 inside showRewarded: must be guarded by if (!ins.rewardedLoading)
    // so tapping show mid-load cannot invalidate the in-flight preload's retry token.
    assert.match(
        showBody,
        /if\s*\(\s*!ins\.rewardedLoading\s*\)\s*\{[^}]*ins\.retryAttempt\s*=\s*0\s*;[^}]*ins\.preloadToken\s*\+=\s*1\s*;[^}]*\}/,
        'showRewarded: must guard ins.retryAttempt = 0 and ins.preloadToken += 1 with if (!ins.rewardedLoading)',
    );
});

test('Regression: tools/set_versions.py set rejects --build < 1 without mutating release/version.json', () => {
    const versionPath = path.join(PROJECT_ROOT, 'release', 'version.json');
    const mmPath = path.join(PROJECT_ROOT, 'assets', 'scripts', 'core', 'MonetizationManager.ts');
    const beforeVersion = fs.readFileSync(versionPath, 'utf8');
    const beforeMm = fs.readFileSync(mmPath, 'utf8');

    for (const badBuild of ['0', '-1']) {
        const res = spawnSync('python3', ['tools/set_versions.py', 'set', '--version', '1.1.0', '--build', badBuild], {
            cwd: PROJECT_ROOT,
            encoding: 'utf8',
        });
        assert.notEqual(res.status, 0, `set_versions.py set --build ${badBuild} must exit non-zero`);
        assert.equal(fs.readFileSync(versionPath, 'utf8'), beforeVersion, `set_versions.py must not mutate release/version.json on --build ${badBuild}`);
        assert.equal(fs.readFileSync(mmPath, 'utf8'), beforeMm, `set_versions.py must not mutate MonetizationManager.ts on --build ${badBuild}`);
    }
});
