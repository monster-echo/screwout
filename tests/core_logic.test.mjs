#!/usr/bin/env node
/**
 * Black-box unit & invariant tests for pure-TS core modules:
 *   - assets/scripts/core/LevelLogic.ts
 *   - assets/scripts/core/PixelGalleryLogic.ts
 *
 * Run with Node 24:
 *   node --experimental-strip-types tests/core_logic.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
    generateLevelOneAssignments,
    generateSegmentedAssignments,
    selectNextBoxColor,
    computeSafeBoundsFit,
} from '../assets/scripts/core/LevelLogic.ts';

import {
    PAINT_REWARD_ROTATION,
    LEVEL_MILESTONE_INTERVAL,
    LEVEL_MILESTONE_ROTATION,
    SKILL_META,
    createDefaultSavePayload,
    getPaintCompletionProp,
    getLevelMilestoneProp,
    claimPaintCompletionRewardState,
    claimPaintDoubleRewardState,
    claimLevelMilestoneState,
    getVerticalFillRatio,
    isArtworkComplete,
    getSequentialGalleryState,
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

function assertMod3Invariant(assignments, totalHoles, label) {
    assert.equal(assignments.length, totalHoles, `${label}: assignment count must equal totalHoles (${totalHoles})`);
    const counts = new Map();
    for (const pair of assignments) {
        const color = Array.isArray(pair) ? pair[0] : pair;
        assert.ok(Number.isInteger(color) && color >= 1 && color <= 10, `${label}: invalid color ${color}`);
        counts.set(color, (counts.get(color) || 0) + 1);
    }
    for (const [color, count] of counts.entries()) {
        assert.equal(count % 3, 0, `${label}: color ${color} count (${count}) must be divisible by 3`);
    }
    return counts;
}

function getLevelSafeRectForViewport(visWidth, visHeight, topInset = 0, bottomInset = 0) {
    // Mirrors design-width 750 scaling and safe-area playfield band across 9:16, 19.5:9, and 3:4
    const scale = 750 / visWidth;
    const designH = visHeight * scale;
    const compact = designH < 1200;
    const topDeck = (compact ? 300 : 380) + topInset + 8;
    const bottomSkills = (compact ? 135 : 160) + bottomInset + 16;
    const containerY = -45 - Math.round(topInset * 0.45);
    const worldTop = designH * 0.5 - topDeck;
    const worldBottom = -designH * 0.5 + bottomSkills;
    return {
        minX: -315,
        maxX: 315,
        minY: worldBottom - containerY,
        maxY: Math.max(worldBottom - containerY + 120, worldTop - containerY),
    };
}

test('LevelLogic: generateLevelOneAssignments & generateSegmentedAssignments maintain length === totalHoles and mod-3 across all 101 levels', () => {
    const difficultyList = JSON.parse(fs.readFileSync(DIFFICULTY_PATH, 'utf8'));
    assert.ok(Array.isArray(difficultyList) && difficultyList.length >= 4, 'difficulty.json must contain 4 tiers');

    const levelFiles = fs.readdirSync(LEVELS_DIR)
        .filter((f) => /^lv_\d+\.json$/.test(f))
        .sort((a, b) => Number(a.match(/\d+/)[0]) - Number(b.match(/\d+/)[0]));
    assert.equal(levelFiles.length, 101, 'Expected exactly 101 level JSON files (lv_0..lv_100)');

    const rng = createSeededRng(20261217);

    for (let i = 0; i < levelFiles.length; i++) {
        const lvNum = i + 1;
        const lvData = JSON.parse(fs.readFileSync(path.join(LEVELS_DIR, `lv_${i}.json`), 'utf8'));
        assert.ok(lvData.totalHoles > 0 && lvData.totalHoles % 3 === 0, `lv_${i}.json totalHoles (${lvData.totalHoles}) must be positive and % 3 === 0`);

        if (lvNum === 1) {
            const res = generateLevelOneAssignments(lvData.totalHoles, rng);
            const assignments = res.screwArr;
            assertMod3Invariant(assignments, lvData.totalHoles, `lv_${i} (Level 1)`);
            assert.ok(Array.isArray(res.boxDataArr) && res.boxDataArr.length >= 2, 'Level 1 must provide >= 2 initial box colors');
            assert.equal(res.shengYuBoxCount, lvData.totalHoles / 3, 'Level 1 shengYuBoxCount must equal totalHoles / 3');
        } else {
            const cfg = difficultyList[(lvNum - 2) % difficultyList.length];
            const res = generateSegmentedAssignments(cfg, lvData.totalHoles, rng);
            const assignments = res.screwArr;
            const counts = assertMod3Invariant(assignments, lvData.totalHoles, `lv_${i} (${cfg.difficulty})`);
            assert.ok(Array.isArray(res.boxDataArr) && res.boxDataArr.length >= 2, `lv_${i}: must provide >= 2 initial box colors`);
            for (const c of res.boxDataArr) {
                assert.ok((counts.get(c) || 0) >= 3, `lv_${i}: initial box color ${c} must have >= 3 screws`);
            }
            assert.equal(res.shengYuBoxCount, lvData.totalHoles / 3, `lv_${i}: shengYuBoxCount must equal totalHoles / 3`);
        }
    }
});

test('LevelLogic: selectNextBoxColor returns valid remaining color and avoids active boxes when alternatives exist', () => {
    const rng = createSeededRng(42);
    const activeBoxColors = [1, 2];
    const trayPairs = [[3, 0], [4, 1]];
    const remainingPairs = [[1, 2], [2, 3], [3, 4], [3, 5], [5, 6], [5, 7], [5, 8]];
    const colorCounts = new Map([
        [1, 3],
        [2, 3],
        [3, 6],
        [4, 3],
        [5, 3],
    ]);

    for (let i = 0; i < 30; i++) {
        const picked = selectNextBoxColor(activeBoxColors, trayPairs, remainingPairs, colorCounts, 6, rng);
        assert.ok(Number.isInteger(picked) && picked > 0, `Picked color must be positive integer, got ${picked}`);
        assert.ok((colorCounts.get(picked) || 0) >= 3, `Picked color ${picked} must have >= 3 remaining screws`);
        assert.ok(!activeBoxColors.includes(picked), `Should avoid already-active colors [1, 2] when [3, 4, 5] are available, got ${picked}`);
    }

    // Edge case: only an active color remains with >= 3
    const fallbackCounts = new Map([[2, 3]]);
    const pickedFallback = selectNextBoxColor([2], [], [[2, 0], [2, 1], [2, 2]], fallbackCounts, 4, rng);
    assert.equal(pickedFallback, 2, 'Should fall back to remaining valid color even if active when no alternatives exist');
});

test('LevelLogic: computeSafeBoundsFit keeps all holes and rotated board bounds inside safeRect across 9:16, 19.5:9, and 3:4', () => {
    const viewports = [
        { name: '9:16 (750x1334)', rect: getLevelSafeRectForViewport(750, 1334, 0, 0) },
        { name: '19.5:9 (390x844)', rect: getLevelSafeRectForViewport(390, 844, 59, 34) },
        { name: '3:4 (768x1024)', rect: getLevelSafeRectForViewport(768, 1024, 0, 0) },
    ];

    const sampleLevels = ['lv_0.json', 'lv_1.json', 'lv_4.json', 'lv_25.json', 'lv_100.json'];
    for (const file of sampleLevels) {
        const lvData = JSON.parse(fs.readFileSync(path.join(LEVELS_DIR, file), 'utf8'));
        for (const vp of viewports) {
            const { fittedLevel, scale } = computeSafeBoundsFit(lvData, vp.rect);
            assert.ok(scale > 0 && scale <= 1.0001, `${file} @ ${vp.name}: scale (${scale}) must be in (0, 1]`);

            const eps = 1e-3;
            for (let li = 0; li < fittedLevel.layers.length; li++) {
                const layer = fittedLevel.layers[li];
                const origLayer = lvData.layers[li];
                for (let bi = 0; bi < layer.boards.length; bi++) {
                    const b = layer.boards[bi];
                    const ob = origLayer.boards[bi];

                    // Aspect ratio preservation on board size
                    if (ob.size[0] > 0 && ob.size[1] > 0) {
                        const origRatio = ob.size[0] / ob.size[1];
                        const fitRatio = b.size[0] / b.size[1];
                        assert.ok(Math.abs(origRatio - fitRatio) < 1e-4, `${file} @ ${vp.name}: aspect ratio must be preserved`);
                    }

                    const rad = (b.angle || 0) * Math.PI / 180;
                    const ca = Math.cos(rad);
                    const sa = Math.sin(rad);
                    const sx = b.scale[0];
                    const sy = b.scale[1];

                    for (const h of b.holes) {
                        const hx = h[0] * sx;
                        const hy = h[1] * sy;
                        const wx = b.pos[0] + hx * ca - hy * sa;
                        const wy = b.pos[1] + hx * sa + hy * ca;
                        assert.ok(
                            wx >= vp.rect.minX - eps && wx <= vp.rect.maxX + eps,
                            `${file} @ ${vp.name}: hole wx=${wx} outside [${vp.rect.minX}, ${vp.rect.maxX}]`,
                        );
                        assert.ok(
                            wy >= vp.rect.minY - eps && wy <= vp.rect.maxY + eps,
                            `${file} @ ${vp.name}: hole wy=${wy} outside [${vp.rect.minY}, ${vp.rect.maxY}]`,
                        );
                    }

                    const hh = (b.size[0] * sx * Math.abs(sa) + b.size[1] * sy * Math.abs(ca)) * 0.5;
                    assert.ok(
                        b.pos[1] - hh >= vp.rect.minY - eps && b.pos[1] + hh <= vp.rect.maxY + eps,
                        `${file} @ ${vp.name}: frame Y [${b.pos[1] - hh}, ${b.pos[1] + hh}] outside [${vp.rect.minY}, ${vp.rect.maxY}]`,
                    );
                }
            }
        }
    }
});

test('PixelGalleryLogic: fill ratio, completion, and sequential gallery state', () => {
    const manifest = JSON.parse(fs.readFileSync(ART_MANIFEST_PATH, 'utf8'));
    assert.ok(Array.isArray(manifest) && manifest.length >= 3, 'art_manifest.json must have >= 3 artworks');

    const art0 = manifest[0];
    assert.equal(getVerticalFillRatio(art0, 0), 0, '0 filled cells => ratio 0');
    assert.equal(getVerticalFillRatio(art0, art0.cells.length), 1, 'all filled cells => ratio 1');
    const midRatio = getVerticalFillRatio(art0, Math.max(1, Math.floor(art0.cells.length / 2)));
    assert.ok(midRatio > 0 && midRatio <= 1, `midpoint ratio (${midRatio}) must be in (0, 1]`);

    assert.equal(isArtworkComplete(art0, art0.cells.length - 1), false);
    assert.equal(isArtworkComplete(art0, art0.cells.length), true);
    assert.equal(isArtworkComplete(art0, art0.cells.length + 10), true);

    const art1 = manifest[1];
    const art2 = manifest[2];
    const filledCounts = {
        [art0.id]: art0.cells.length,
        [art1.id]: 5,
    };
    const state = getSequentialGalleryState(manifest.slice(0, 3), filledCounts);
    assert.equal(state.totalCount, 3);
    assert.equal(state.completedCount, 1);
    assert.equal(state.currentIndex, 1);
    assert.equal(state.items.length, 3);
    assert.equal(state.items[0].status, 'completed');
    assert.equal(state.items[1].status, 'in_progress');
    assert.equal(state.items[2].status, 'locked');

    // When art0 is incomplete, art1 and art2 must both be locked
    const freshState = getSequentialGalleryState(manifest.slice(0, 3), { [art0.id]: 0 });
    assert.equal(freshState.completedCount, 0);
    assert.equal(freshState.currentIndex, 0);
    assert.equal(freshState.items[0].status, 'in_progress');
    assert.equal(freshState.items[1].status, 'locked');
    assert.equal(freshState.items[2].status, 'locked');
});

test('PixelGalleryLogic: migrateSaveData v1 (screw_out_clean_v1) -> v2 (screw_out_save_v2)', () => {
    const rawV1 = JSON.stringify({
        level: 7,
        maxLevel: 12,
        bolts: 48,
        sound: false,
        vibrate: false,
        skillCounts: { slot: 2, clear: 0, melt: 3 },
        gallery: {
            activeArtId: 'sweet_cake',
            filledCounts: { lucky_cat: 784, sweet_cake: 19 },
            claimedRewards: ['lucky_cat'],
        },
        activeTheme: 'dessert',
    });

    const migrated = migrateSaveData(rawV1);
    assert.equal(migrated.level, 7);
    assert.equal(migrated.maxLevel, 12);
    assert.equal(migrated.bolts, 48);
    assert.equal(migrated.sound, false);
    assert.equal(migrated.vibrate, false);
    assert.deepEqual(migrated.skillCounts, { slot: 2, clear: 0, melt: 3 });
    assert.equal(migrated.gallery.activeArtId, 'sweet_cake');
    assert.equal(migrated.gallery.filledCounts.lucky_cat, 784);
    assert.deepEqual(migrated.gallery.claimedRewards, ['lucky_cat']);
    assert.equal(migrated.activeTheme, 'dessert');

    // Out-of-bounds & missing fields sanitization
    const clamped = migrateSaveData({ level: 999, maxLevel: 2, bolts: -5, skillCounts: { slot: -1 } });
    assert.equal(clamped.level, 101);
    assert.ok(clamped.maxLevel >= clamped.level);
    assert.equal(clamped.bolts, 0);
    assert.equal(clamped.sound, true);
    assert.equal(clamped.vibrate, true);
    assert.equal(clamped.skillCounts.slot, 0);

    // Null / malformed input returns clean defaults without throwing
    const fallback = migrateSaveData('{not-valid-json');
    assert.equal(fallback.level, 1);
    assert.equal(fallback.maxLevel, 1);
    assert.equal(fallback.sound, true);
    assert.equal(fallback.vibrate, true);
});

test('PixelGalleryLogic: R1 painting completion prop rotation and anti-duplicate base + double claim', () => {
    assert.deepEqual(PAINT_REWARD_ROTATION, ['slot', 'clear', 'melt']);
    assert.equal(SKILL_META.slot.shortName, 'SLOT');
    assert.equal(SKILL_META.slot.badgeLabel, '+1 SLOT');
    assert.equal(SKILL_META.clear.shortName, 'CLEAR');
    assert.equal(SKILL_META.clear.badgeLabel, 'CLEAR');
    assert.equal(SKILL_META.melt.shortName, 'MELT');
    assert.equal(SKILL_META.melt.badgeLabel, 'MELT');

    const manifest = JSON.parse(fs.readFileSync(ART_MANIFEST_PATH, 'utf8'));
    assert.ok(manifest.length >= 6, 'Expected >= 6 artworks in art_manifest.json');

    const expectedCycle = ['slot', 'clear', 'melt'];
    for (let i = 0; i < manifest.length; i++) {
        assert.equal(
            getPaintCompletionProp(i),
            expectedCycle[i % 3],
            `Art index ${i} (${manifest[i].id}) must rotate to ${expectedCycle[i % 3]}`,
        );
    }
    assert.equal(getPaintCompletionProp(-1, 0), 'slot');
    assert.equal(getPaintCompletionProp(-1, 1), 'clear');
    assert.equal(getPaintCompletionProp(-1, 2), 'melt');
    assert.equal(getPaintCompletionProp(-1, 3), 'slot');

    const save = createDefaultSavePayload();

    // Cannot double-claim before base claim or with empty artId
    assert.deepEqual(claimPaintDoubleRewardState(save, manifest[0].id, 0), { granted: false, propKey: null });
    assert.deepEqual(claimPaintCompletionRewardState(save, '', 0), { granted: false, propKey: null });
    assert.deepEqual(claimPaintDoubleRewardState(save, '', 0), { granted: false, propKey: null });
    assert.deepEqual(save.skillCounts, { slot: 1, clear: 1, melt: 1 });

    // Claim base + double across first 4 paintings (slot -> clear -> melt -> slot)
    const expectedCounts = { slot: 1, clear: 1, melt: 1 };
    for (let idx = 0; idx < 4; idx++) {
        const artId = manifest[idx].id;
        const prop = expectedCycle[idx % 3];

        // Base claim grants +1
        assert.deepEqual(claimPaintCompletionRewardState(save, artId, idx), { granted: true, propKey: prop });
        expectedCounts[prop] += 1;
        assert.deepEqual(save.skillCounts, expectedCounts);
        assert.ok(save.gallery.claimedRewards.includes(artId));

        // Duplicate base claim is rejected without mutation
        assert.deepEqual(claimPaintCompletionRewardState(save, artId, idx), { granted: false, propKey: null });
        assert.deepEqual(save.skillCounts, expectedCounts);

        // Double claim grants +1 of same prop
        assert.deepEqual(claimPaintDoubleRewardState(save, artId, idx), { granted: true, propKey: prop });
        expectedCounts[prop] += 1;
        assert.deepEqual(save.skillCounts, expectedCounts);
        assert.ok(save.gallery.doubleClaimedRewards.includes(artId));

        // Duplicate double claim is rejected without mutation
        assert.deepEqual(claimPaintDoubleRewardState(save, artId, idx), { granted: false, propKey: null });
        assert.deepEqual(save.skillCounts, expectedCounts);
    }

    assert.equal(save.gallery.claimedRewards.length, 4);
    assert.equal(save.gallery.doubleClaimedRewards.length, 4);
});

test('PixelGalleryLogic: R2 every-5-level milestone prop selection and anti-duplicate claim', () => {
    assert.equal(LEVEL_MILESTONE_INTERVAL, 5);
    assert.deepEqual(LEVEL_MILESTONE_ROTATION, ['clear', 'melt']);

    const milestoneCases = [
        [5, 'clear'],
        [10, 'melt'],
        [15, 'clear'],
        [20, 'melt'],
        [25, 'clear'],
        [30, 'melt'],
        [100, 'melt'],
    ];
    for (const [lv, expected] of milestoneCases) {
        assert.equal(getLevelMilestoneProp(lv), expected, `Level ${lv} milestone must be ${expected}`);
    }

    const nonMilestoneCases = [-10, -5, 0, 1, 2, 3, 4, 6, 9, 11, 14, 99, 101, 5.5, NaN, Infinity];
    for (const lv of nonMilestoneCases) {
        assert.equal(getLevelMilestoneProp(lv), null, `Level ${lv} must not yield a milestone prop`);
    }

    const save = createDefaultSavePayload();
    for (const lv of [1, 3, 4, 6, 0, -5]) {
        assert.deepEqual(claimLevelMilestoneState(save, lv), { granted: false, propKey: null });
    }
    assert.deepEqual(save.claimedLevelMilestones, []);
    assert.deepEqual(save.skillCounts, { slot: 1, clear: 1, melt: 1 });

    // Claim Lv 5 -> clear, then replay Lv 5 -> no duplicate
    assert.deepEqual(claimLevelMilestoneState(save, 5), { granted: true, propKey: 'clear' });
    assert.deepEqual(save.skillCounts, { slot: 1, clear: 2, melt: 1 });
    assert.deepEqual(save.claimedLevelMilestones, [5]);
    assert.deepEqual(claimLevelMilestoneState(save, 5), { granted: false, propKey: null });
    assert.deepEqual(save.skillCounts, { slot: 1, clear: 2, melt: 1 });

    // Claim Lv 10 -> melt, then replay Lv 10 -> no duplicate
    assert.deepEqual(claimLevelMilestoneState(save, 10), { granted: true, propKey: 'melt' });
    assert.deepEqual(save.skillCounts, { slot: 1, clear: 2, melt: 2 });
    assert.deepEqual(save.claimedLevelMilestones, [5, 10]);
    assert.deepEqual(claimLevelMilestoneState(save, 10), { granted: false, propKey: null });
    assert.deepEqual(save.skillCounts, { slot: 1, clear: 2, melt: 2 });

    // Claim Lv 15 -> clear
    assert.deepEqual(claimLevelMilestoneState(save, 15), { granted: true, propKey: 'clear' });
    assert.deepEqual(save.skillCounts, { slot: 1, clear: 3, melt: 2 });
    assert.deepEqual(save.claimedLevelMilestones, [5, 10, 15]);
});

test('PixelGalleryLogic: R3 early-level baseline inventory and UNLOCK_BOX monetization guardrail', () => {
    const def = createDefaultSavePayload();
    assert.equal(def.level, 1);
    assert.equal(def.maxLevel, 1);
    assert.deepEqual(def.skillCounts, { slot: 1, clear: 1, melt: 1 });
    assert.deepEqual(Object.keys(def.skillCounts).sort(), ['clear', 'melt', 'slot']);
    assert.deepEqual(def.gallery.claimedRewards, []);
    assert.deepEqual(def.gallery.doubleClaimedRewards, []);
    assert.deepEqual(def.claimedLevelMilestones, []);

    assert.ok(!PAINT_REWARD_ROTATION.includes('unlock_box'));
    assert.ok(!LEVEL_MILESTONE_ROTATION.includes('unlock_box'));
    assert.equal('unlock_box' in SKILL_META, false);

    // Confirm SkillType.UNLOCK_BOX exists in GameTypes.ts and is never mapped to SkillInventory in DataManager.ts
    const gameTypesSrc = fs.readFileSync(path.join(PROJECT_ROOT, 'assets', 'scripts', 'core', 'GameTypes.ts'), 'utf8');
    assert.match(gameTypesSrc, /UNLOCK_BOX\s*=\s*3\b/);

    const dataMgrSrc = fs.readFileSync(path.join(PROJECT_ROOT, 'assets', 'scripts', 'core', 'DataManager.ts'), 'utf8');
    const getSkillKeyMatch = dataMgrSrc.match(/getSkillKey\s*\([^)]*\)[^{]*\{([\s\S]*?)\n\s*\}/);
    assert.ok(getSkillKeyMatch, 'DataManager.getSkillKey() not found');
    assert.ok(!getSkillKeyMatch[1].includes('UNLOCK_BOX'), 'DataManager.getSkillKey() must never map UNLOCK_BOX to an inventory key');
    assert.ok(getSkillKeyMatch[1].includes('return null'), 'DataManager.getSkillKey() must return null for UNLOCK_BOX');
});

test('PixelGalleryLogic: R4 migrateSaveData backward compatibility and sanitization for doubleClaimedRewards & claimedLevelMilestones', () => {
    // Legacy v1/v2 save (and StorageKit v2 envelope) missing doubleClaimedRewards and claimedLevelMilestones
    const legacyV2Envelope = {
        v: 2,
        data: {
            level: 6,
            maxLevel: 8,
            bolts: 75,
            sound: true,
            vibrate: false,
            skillCounts: { slot: 2, clear: 2, melt: 1 },
            gallery: {
                activeArtId: 'cute_panda',
                filledCounts: { lucky_cat: 334, cute_panda: 24 },
                claimedRewards: ['lucky_cat'],
            },
            activeTheme: 'dessert',
        },
    };

    const migratedLegacy = migrateSaveData(legacyV2Envelope);
    assert.equal(migratedLegacy.level, 6);
    assert.equal(migratedLegacy.maxLevel, 8);
    assert.deepEqual(migratedLegacy.skillCounts, { slot: 2, clear: 2, melt: 1 });
    assert.deepEqual(migratedLegacy.gallery.claimedRewards, ['lucky_cat']);
    assert.deepEqual(migratedLegacy.gallery.doubleClaimedRewards, []);
    assert.deepEqual(migratedLegacy.claimedLevelMilestones, []);

    // Dirty payload with duplicates, negatives, non-multiples of 5, floats, and invalid types
    const dirtyPayload = {
        level: 21,
        maxLevel: 21,
        gallery: {
            activeArtId: 'happy_corgi',
            filledCounts: { lucky_cat: 334 },
            claimedRewards: ['lucky_cat', 'lucky_cat', '', 123, null, 'cute_panda'],
            doubleClaimedRewards: ['lucky_cat', '', 'lucky_cat', false, 'cute_panda'],
        },
        claimedLevelMilestones: [-5, 0, 1, 3, 5, 5, 7, 10, 10, 12.5, '15', null, 20],
    };

    const sanitized = migrateSaveData(dirtyPayload);
    assert.deepEqual(sanitized.gallery.claimedRewards, ['lucky_cat', 'cute_panda']);
    assert.deepEqual(sanitized.gallery.doubleClaimedRewards, ['lucky_cat', 'cute_panda']);
    assert.deepEqual(sanitized.claimedLevelMilestones, [5, 10, 20]);
});
