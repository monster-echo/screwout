import type { BoardData, DifficultyConfig, LayerData, LevelData } from './GameTypes';

export type RngFn = () => number;

export interface SafeRect {
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
}

export interface SafeBoundsFitResult {
    fittedLevel: LevelData;
    scale: number;
    shiftX: number;
    shiftY: number;
}

export interface LevelAssignmentResult {
    screwColorTypeArr: number[];
    screwArr: [number, number][];
    screwColorMap: Map<number, number>;
    boxDataArr: number[];
    partScrewColor: number[][];
    shengYuBoxCount: number;
    boxRandomColorNum: number;
}

const COLORS_WEIGHT = [100, 100, 100, 100];
const COLORS_RATIO = [1, 2, 3, 5];

export function shuffleWithRng<T>(arr: T[], rng: RngFn = Math.random): T[] {
    for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        const tmp = arr[i];
        arr[i] = arr[j];
        arr[j] = tmp;
    }
    return arr;
}

export function randomWeightWithRng(weights: number[], rng: RngFn = Math.random): number {
    let total = 0;
    for (let i = 0; i < weights.length; i++) {
        total += weights[i];
    }
    if (total <= 0) return 0;
    let r = rng() * total;
    for (let i = 0; i < weights.length; i++) {
        r -= weights[i];
        if (r <= 0) return i;
    }
    return Math.max(0, weights.length - 1);
}

export function generateLevelOneAssignments(
    totalHoles: number,
    rng: RngFn = Math.random,
): LevelAssignmentResult {
    const screwColorTypeArr = shuffleWithRng([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], rng);
    const screwArr: [number, number][] = [];
    const screwColorMap = new Map<number, number>();
    const boxDataArr: number[] = [];

    const numGroups = Math.floor(Math.max(0, totalHoles) / 3);
    for (let i = 0; i < numGroups; i++) {
        const c = screwColorTypeArr[i % screwColorTypeArr.length];
        screwArr.push([c, 0], [c, 0], [c, 0]);
        screwColorMap.set(c, (screwColorMap.get(c) || 0) + 3);
        boxDataArr.push(c);
    }

    return {
        screwColorTypeArr,
        screwArr,
        screwColorMap,
        boxDataArr,
        partScrewColor: [],
        shengYuBoxCount: numGroups,
        boxRandomColorNum: Math.max(4, Math.round(screwArr.length * 0.1)),
    };
}

export function generateSegmentedAssignments(
    cfg: DifficultyConfig,
    totalHoles: number,
    rng: RngFn = Math.random,
): LevelAssignmentResult {
    const targetTotal = Math.floor(Math.max(0, totalHoles) / 3) * 3;
    const screwColorTypeArr = shuffleWithRng([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], rng);
    let screwArr: [number, number][] = [];
    const partScrewColor: number[][] = [];
    const colorMap = new Map<number, number>();
    let boxDataArr: number[] = [];
    let remaining = targetTotal;

    const segCount = cfg.progress ? cfg.progress.length : 0;
    for (let seg = 0; seg < segCount; seg++) {
        const segList: [number, number][] = [];
        const segColors: number[] = [];
        const colorCount = Math.max(1, Math.min(10, cfg.color_count[seg] || 10));
        const availColors = screwColorTypeArr.slice(0, colorCount);
        const segMap = new Map<number, number>();

        // Top-up any previous color not divisible by 3
        colorMap.forEach((cnt, col) => {
            const rem = cnt % 3;
            if (rem > 0) {
                const need = 3 - rem;
                for (let k = 0; k < need; k++) {
                    segList.push([col, seg]);
                    segColors.push(col);
                }
                colorMap.set(col, cnt + need);
            }
        });

        let targetCount: number;
        if (seg < segCount - 1) {
            const prevP = seg > 0 ? cfg.progress[seg - 1] : 0;
            const delta = cfg.progress[seg] - prevP;
            targetCount = Math.floor((targetTotal * delta) / 100);
        } else {
            targetCount = remaining;
        }

        const weights = availColors.map(() => 100);
        for (let guard = 0; guard < 300 && segList.length < targetCount && availColors.length > 0; guard++) {
            const pickIdx = randomWeightWithRng(weights, rng);
            const col = availColors[pickIdx];
            const curTotal = colorMap.get(col) || 0;
            if (curTotal + 1 > targetTotal * 0.25 && availColors.length > 1) {
                availColors.splice(pickIdx, 1);
                weights.splice(pickIdx, 1);
                const rem = curTotal % 3;
                if (rem > 0) {
                    const need = 3 - rem;
                    for (let k = 0; k < need; k++) {
                        segList.push([col, seg]);
                        segColors.push(col);
                    }
                    colorMap.set(col, curTotal + need);
                }
                continue;
            }
            const curSeg = segMap.get(col) || 0;
            if (curSeg + 1 > targetCount * 0.5 && availColors.length > 1) {
                availColors.splice(pickIdx, 1);
                weights.splice(pickIdx, 1);
                continue;
            }
            if (seg < segCount - 1) {
                segList.push([col, seg]);
                segColors.push(col);
                colorMap.set(col, curTotal + 1);
                segMap.set(col, curSeg + 1);
            } else {
                segList.push([col, seg], [col, seg], [col, seg]);
                segColors.push(col, col, col);
                colorMap.set(col, curTotal + 3);
                segMap.set(col, curSeg + 3);
            }
        }

        remaining -= segList.length;
        shuffleWithRng(segList, rng);
        screwArr.push(...segList);
        partScrewColor.push(segColors);

        if (seg === 0) {
            const sorted = Array.from(segMap.entries()).sort((a, b) => b[1] - a[1]);
            boxDataArr = sorted.slice(0, 2).map((e) => e[0]);
        }
    }

    // Guarantee exact length == targetTotal and every color count % 3 == 0
    while (screwArr.length > targetTotal) {
        const popped = screwArr.pop()!;
        colorMap.set(popped[0], Math.max(0, (colorMap.get(popped[0]) || 1) - 1));
    }

    let hasNonDiv = false;
    colorMap.forEach((cnt) => {
        if (cnt % 3 !== 0) {
            hasNonDiv = true;
        }
    });

    if (hasNonDiv || screwArr.length !== targetTotal) {
        screwArr = [];
        colorMap.clear();
        boxDataArr = [];
        const groups = Math.floor(targetTotal / 3);
        const paletteSize = Math.min(8, Math.max(4, Math.floor(groups / 2)));
        for (let g = 0; g < groups; g++) {
            const col = screwColorTypeArr[g % paletteSize];
            screwArr.push([col, 0], [col, 0], [col, 0]);
            colorMap.set(col, (colorMap.get(col) || 0) + 3);
        }
        shuffleWithRng(screwArr, rng);
    }

    // Ensure initial box colors are unique and each has >= 3 screws in screwArr
    const seenBoxColors = new Set<number>();
    boxDataArr = boxDataArr.filter((c) => {
        if (seenBoxColors.has(c) || (colorMap.get(c) || 0) < 3) return false;
        seenBoxColors.add(c);
        return true;
    });
    if (boxDataArr.length < 2) {
        const keys = Array.from(colorMap.entries())
            .filter(([c, cnt]) => cnt >= 3 && !seenBoxColors.has(c))
            .sort((a, b) => b[1] - a[1])
            .map(([c]) => c);
        for (const c of keys) {
            boxDataArr.push(c);
            seenBoxColors.add(c);
            if (boxDataArr.length >= 2) break;
        }
    }

    return {
        screwColorTypeArr,
        screwArr,
        screwColorMap: colorMap,
        boxDataArr,
        partScrewColor,
        shengYuBoxCount: Math.floor(screwArr.length / 3),
        boxRandomColorNum: Math.max(5, Math.round(screwArr.length * 0.1)),
    };
}

export function selectNextBoxColor(
    activeBoxColors: number[],
    trayPairs: [number, number][],
    remainingPairs: [number, number][],
    colorCounts: Map<number, number>,
    sampleWindow: number,
    rng: RngFn = Math.random,
): number {
    const candidates: [number, number][] = trayPairs.filter((p) => !activeBoxColors.includes(p[0]));
    for (let i = 0; i < remainingPairs.length && candidates.length < sampleWindow; i++) {
        const item = remainingPairs[i];
        if (
            item[0] !== -1 &&
            !activeBoxColors.includes(item[0]) &&
            !candidates.some((c) => c[1] === item[1])
        ) {
            candidates.push(item);
        }
    }
    if (candidates.length === 0) {
        for (let i = 0; i < remainingPairs.length && candidates.length < sampleWindow; i++) {
            const item = remainingPairs[i];
            if (item[0] !== -1) {
                candidates.push(item);
            }
        }
    }

    const counts = new Map<number, number>();
    for (let i = 0; i < candidates.length; i++) {
        const col = candidates[i][0];
        if ((colorCounts.get(col) || 0) >= 3) {
            counts.set(col, (counts.get(col) || 0) + 1);
        }
    }
    if (counts.size === 0) {
        colorCounts.forEach((cnt, col) => {
            if (cnt >= 3) counts.set(col, 1);
        });
    }

    const keys = Array.from(counts.keys());
    if (keys.length === 0) return 1;
    if (keys.length === 1) return keys[0];

    const weights = keys.map((k) => {
        const c = counts.get(k) || 1;
        const idx = Math.min(COLORS_WEIGHT.length - 1, c - 1);
        return COLORS_WEIGHT[idx] * c * COLORS_RATIO[idx];
    });
    return keys[randomWeightWithRng(weights, rng)];
}

export function computeSafeBoundsFit(lvData: LevelData, safeRect: SafeRect): SafeBoundsFitResult {
    const safeMinX = safeRect.minX;
    const safeMaxX = safeRect.maxX;
    const safeMinY = safeRect.minY;
    const safeMaxY = safeRect.maxY;
    const safeW = Math.max(1, safeMaxX - safeMinX);
    const safeH = Math.max(1, safeMaxY - safeMinY);

    let holeMinX = Infinity;
    let holeMaxX = -Infinity;
    let holeMinY = Infinity;
    let holeMaxY = -Infinity;
    let frameMinX = Infinity;
    let frameMaxX = -Infinity;
    let frameMinY = Infinity;
    let frameMaxY = -Infinity;

    for (let li = 0; li < lvData.layers.length; li++) {
        const layer = lvData.layers[li];
        for (let bi = 0; bi < layer.boards.length; bi++) {
            const b = layer.boards[bi];
            const rad = ((b.angle || 0) * Math.PI) / 180;
            const ca = Math.cos(rad);
            const sa = Math.sin(rad);
            const sx = b.scale[0];
            const sy = b.scale[1];

            for (let hi = 0; hi < b.holes.length; hi++) {
                const h = b.holes[hi];
                const hx = h[0] * sx;
                const hy = h[1] * sy;
                const wx = b.pos[0] + hx * ca - hy * sa;
                const wy = b.pos[1] + hx * sa + hy * ca;
                if (wx < holeMinX) holeMinX = wx;
                if (wx > holeMaxX) holeMaxX = wx;
                if (wy < holeMinY) holeMinY = wy;
                if (wy > holeMaxY) holeMaxY = wy;
            }

            const absSx = Math.abs(sx);
            const absSy = Math.abs(sy);
            const absCa = Math.abs(ca);
            const absSa = Math.abs(sa);
            const hw = (b.size[0] * absSx * absCa + b.size[1] * absSy * absSa) * 0.5;
            const hh = (b.size[0] * absSx * absSa + b.size[1] * absSy * absCa) * 0.5;
            if (b.pos[0] - hw < frameMinX) frameMinX = b.pos[0] - hw;
            if (b.pos[0] + hw > frameMaxX) frameMaxX = b.pos[0] + hw;
            if (b.pos[1] - hh < frameMinY) frameMinY = b.pos[1] - hh;
            if (b.pos[1] + hh > frameMaxY) frameMaxY = b.pos[1] + hh;
        }
    }

    if (!Number.isFinite(frameMinX) || !Number.isFinite(frameMinY)) {
        return { fittedLevel: lvData, scale: 1, shiftX: 0, shiftY: 0 };
    }

    const boundMinX = Math.min(holeMinX, frameMinX);
    const boundMaxX = Math.max(holeMaxX, frameMaxX);
    const boundMinY = Math.min(holeMinY, frameMinY);
    const boundMaxY = Math.max(holeMaxY, frameMaxY);

    if (
        boundMinX >= safeMinX &&
        boundMaxX <= safeMaxX &&
        boundMinY >= safeMinY &&
        boundMaxY <= safeMaxY
    ) {
        return { fittedLevel: lvData, scale: 1, shiftX: 0, shiftY: 0 };
    }

    const spanX = Math.max(1, boundMaxX - boundMinX);
    const spanY = Math.max(1, boundMaxY - boundMinY);
    const s = Math.min(1, safeW / spanX, safeH / spanY);

    const sMinX = boundMinX * s;
    const sMaxX = boundMaxX * s;
    const sMinY = boundMinY * s;
    const sMaxY = boundMaxY * s;

    let shiftX = 0;
    if (s < 1 || sMinX < safeMinX || sMaxX > safeMaxX) {
        shiftX = (safeMinX + safeMaxX) * 0.5 - (sMinX + sMaxX) * 0.5;
    }
    let shiftY = 0;
    if (s < 1 || sMinY < safeMinY || sMaxY > safeMaxY) {
        shiftY = (safeMinY + safeMaxY) * 0.5 - (sMinY + sMaxY) * 0.5;
    }

    const fittedLayers: LayerData[] = lvData.layers.map((layer) => ({
        name: layer.name,
        boards: layer.boards.map((b): BoardData => ({
            ...b,
            pos: [b.pos[0] * s + shiftX, b.pos[1] * s + shiftY],
            size: [b.size[0] * s, b.size[1] * s],
            boardSize: [b.boardSize[0] * s, b.boardSize[1] * s],
            boardPos: [b.boardPos[0] * s, b.boardPos[1] * s],
            polygon: b.polygon.map((p) => [p[0] * s, p[1] * s] as [number, number]),
            holes: b.holes.map((h) => [h[0] * s, h[1] * s] as [number, number]),
        })),
    }));

    return {
        fittedLevel: {
            name: lvData.name,
            totalHoles: lvData.totalHoles,
            layers: fittedLayers,
        },
        scale: s,
        shiftX,
        shiftY,
    };
}

export function fitLevelToSafeBounds(lvData: LevelData, safeRect: SafeRect): LevelData {
    return computeSafeBoundsFit(lvData, safeRect).fittedLevel;
}
