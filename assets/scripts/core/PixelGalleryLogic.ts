import type { ThemeId } from './GameTypes';

export interface PixelArtDef {
    id: string;
    title: string;
    gridSize: number;
    total: number;
    cells: [number, number, number][];
}

export interface SkillInventory {
    slot: number;
    clear: number;
    melt: number;
}

export type SkillKey = keyof SkillInventory;

export const PAINT_REWARD_ROTATION: readonly SkillKey[] = ['slot', 'clear', 'melt'];
export const LEVEL_MILESTONE_INTERVAL = 5;
export const LEVEL_MILESTONE_ROTATION: readonly ('clear' | 'melt')[] = ['clear', 'melt'];

export const SKILL_META: Record<
    SkillKey,
    { shortName: 'SLOT' | 'CLEAR' | 'MELT'; badgeLabel: string; iconFrame: string }
> = {
    slot: { shortName: 'SLOT', badgeLabel: '+1 SLOT', iconFrame: 'icon_skill_slot' },
    clear: { shortName: 'CLEAR', badgeLabel: 'CLEAR', iconFrame: 'icon_skill_clear' },
    melt: { shortName: 'MELT', badgeLabel: 'MELT', iconFrame: 'icon_skill_melt' },
};

export interface GalleryProgress {
    activeArtId: string;
    filledCounts: Record<string, number>;
    claimedRewards: string[];
    doubleClaimedRewards: string[];
}

export interface SavePayloadV2 {
    level: number;
    maxLevel: number;
    bolts: number;
    sound: boolean;
    vibrate: boolean;
    skillCounts: SkillInventory;
    gallery: GalleryProgress;
    activeTheme: ThemeId;
    claimedLevelMilestones: number[];
}

export interface GalleryItemState {
    art: PixelArtDef;
    index: number;
    status: 'completed' | 'in_progress' | 'locked';
    filled: number;
    total: number;
    ratio: number;
    pct: number;
}

export interface SequentialGalleryState {
    items: GalleryItemState[];
    currentIndex: number;
    completedCount: number;
    totalCount: number;
}

export function createDefaultSavePayload(): SavePayloadV2 {
    return {
        level: 1,
        maxLevel: 1,
        bolts: 15,
        sound: true,
        vibrate: true,
        skillCounts: { slot: 1, clear: 1, melt: 1 },
        gallery: {
            activeArtId: 'lucky_cat',
            filledCounts: {},
            claimedRewards: [],
            doubleClaimedRewards: [],
        },
        activeTheme: 'dessert',
        claimedLevelMilestones: [],
    };
}

export function getPaintCompletionProp(artIndex: number, claimedCount = 0): SkillKey {
    const rawIdx = artIndex >= 0 ? artIndex : claimedCount;
    const idx = Number.isFinite(rawIdx) ? Math.floor(rawIdx) : 0;
    return PAINT_REWARD_ROTATION[((idx % 3) + 3) % 3];
}

export function getLevelMilestoneProp(level: number): 'clear' | 'melt' | null {
    if (!Number.isInteger(level) || level < LEVEL_MILESTONE_INTERVAL || level % LEVEL_MILESTONE_INTERVAL !== 0) {
        return null;
    }
    const milestoneIdx = Math.floor(level / LEVEL_MILESTONE_INTERVAL) - 1;
    return LEVEL_MILESTONE_ROTATION[milestoneIdx % LEVEL_MILESTONE_ROTATION.length];
}

export function claimPaintCompletionRewardState(
    save: SavePayloadV2,
    artId: string,
    artIndex: number,
): { granted: boolean; propKey: SkillKey | null } {
    if (!artId || save.gallery.claimedRewards.includes(artId)) {
        return { granted: false, propKey: null };
    }
    const propKey = getPaintCompletionProp(artIndex, save.gallery.claimedRewards.length);
    save.gallery.claimedRewards.push(artId);
    save.skillCounts[propKey] += 1;
    return { granted: true, propKey };
}

export function claimPaintDoubleRewardState(
    save: SavePayloadV2,
    artId: string,
    artIndex: number,
): { granted: boolean; propKey: SkillKey | null } {
    if (
        !artId ||
        !save.gallery.claimedRewards.includes(artId) ||
        save.gallery.doubleClaimedRewards.includes(artId)
    ) {
        return { granted: false, propKey: null };
    }
    const propKey = getPaintCompletionProp(artIndex, Math.max(0, save.gallery.claimedRewards.indexOf(artId)));
    save.gallery.doubleClaimedRewards.push(artId);
    save.skillCounts[propKey] += 1;
    return { granted: true, propKey };
}

export function claimLevelMilestoneState(
    save: SavePayloadV2,
    level: number,
): { granted: boolean; propKey: 'clear' | 'melt' | null } {
    const propKey = getLevelMilestoneProp(level);
    if (!propKey || save.claimedLevelMilestones.includes(level)) {
        return { granted: false, propKey: null };
    }
    save.claimedLevelMilestones.push(level);
    save.skillCounts[propKey] += 1;
    return { granted: true, propKey };
}

export function getVerticalFillRatio(art: PixelArtDef, filledCount: number): number {
    if (filledCount <= 0 || art.cells.length === 0) return 0;
    if (filledCount >= art.cells.length) return 1;
    const clampedIdx = Math.min(art.cells.length - 1, Math.max(0, Math.floor(filledCount) - 1));
    const row = art.cells[clampedIdx][1];
    return Math.max(0.02, Math.min(1, (row + 1) / Math.max(1, art.gridSize)));
}

export function isArtworkComplete(art: PixelArtDef, filledCount: number): boolean {
    if (art.cells.length === 0) return false;
    return filledCount >= art.cells.length;
}

export function getSequentialGalleryState(
    arts: PixelArtDef[],
    filledCounts: Record<string, number>,
): SequentialGalleryState {
    let curIndex = arts.findIndex((a) => !isArtworkComplete(a, filledCounts[a.id] || 0));
    const completedCount = curIndex === -1 ? arts.length : curIndex;
    if (curIndex === -1) curIndex = arts.length;

    const items: GalleryItemState[] = arts.map((art, index) => {
        const total = art.cells.length;
        const filled = Math.min(total, Math.max(0, Math.floor(filledCounts[art.id] || 0)));
        const ratio = total > 0 ? Math.max(0, Math.min(1, filled / total)) : 0;
        const pct = Math.round(ratio * 100);
        const status: 'completed' | 'in_progress' | 'locked' =
            index < curIndex ? 'completed' : index === curIndex ? 'in_progress' : 'locked';
        return { art, index, status, filled, total, ratio, pct };
    });

    return {
        items,
        currentIndex: curIndex,
        completedCount,
        totalCount: arts.length,
    };
}

export function migrateSaveData(rawV1: unknown, totalLevels = 101): SavePayloadV2 {
    const def = createDefaultSavePayload();
    if (!rawV1) return def;

    let obj: Record<string, unknown> | null = null;
    if (typeof rawV1 === 'string') {
        try {
            const parsed = JSON.parse(rawV1);
            if (parsed && typeof parsed === 'object') {
                obj = parsed as Record<string, unknown>;
            }
        } catch {
            return def;
        }
    } else if (typeof rawV1 === 'object') {
        obj = rawV1 as Record<string, unknown>;
    }

    if (!obj) return def;

    // Unwrap StorageKit envelope if present
    if (typeof obj.v === 'number' && obj.data && typeof obj.data === 'object') {
        obj = obj.data as Record<string, unknown>;
    }

    const level =
        typeof obj.level === 'number' && Number.isFinite(obj.level)
            ? Math.min(totalLevels, Math.max(1, Math.floor(obj.level)))
            : def.level;

    const maxLevel =
        typeof obj.maxLevel === 'number' && Number.isFinite(obj.maxLevel)
            ? Math.min(totalLevels, Math.max(level, Math.floor(obj.maxLevel)))
            : Math.max(level, def.maxLevel);

    const bolts =
        typeof obj.bolts === 'number' && Number.isFinite(obj.bolts)
            ? Math.max(0, Math.floor(obj.bolts))
            : def.bolts;

    const sound = typeof obj.sound === 'boolean' ? obj.sound : def.sound;
    const vibrate = typeof obj.vibrate === 'boolean' ? obj.vibrate : def.vibrate;

    const rawSkills = obj.skillCounts as Partial<SkillInventory> | undefined;
    const skillCounts: SkillInventory = {
        slot:
            rawSkills && typeof rawSkills.slot === 'number' && Number.isFinite(rawSkills.slot)
                ? Math.max(0, Math.floor(rawSkills.slot))
                : def.skillCounts.slot,
        clear:
            rawSkills && typeof rawSkills.clear === 'number' && Number.isFinite(rawSkills.clear)
                ? Math.max(0, Math.floor(rawSkills.clear))
                : def.skillCounts.clear,
        melt:
            rawSkills && typeof rawSkills.melt === 'number' && Number.isFinite(rawSkills.melt)
                ? Math.max(0, Math.floor(rawSkills.melt))
                : def.skillCounts.melt,
    };

    const rawGal = obj.gallery as Partial<GalleryProgress> | undefined;
    const filledCounts: Record<string, number> = {};
    if (rawGal && rawGal.filledCounts && typeof rawGal.filledCounts === 'object') {
        for (const key of Object.keys(rawGal.filledCounts)) {
            const val = rawGal.filledCounts[key];
            if (typeof val === 'number' && Number.isFinite(val) && val >= 0) {
                filledCounts[key] = Math.floor(val);
            }
        }
    }

    const gallery: GalleryProgress = {
        activeArtId:
            rawGal && typeof rawGal.activeArtId === 'string' && rawGal.activeArtId
                ? rawGal.activeArtId
                : def.gallery.activeArtId,
        filledCounts,
        claimedRewards:
            rawGal && Array.isArray(rawGal.claimedRewards)
                ? Array.from(
                      new Set(
                          rawGal.claimedRewards.filter((x): x is string => typeof x === 'string' && x.length > 0),
                      ),
                  )
                : [],
        doubleClaimedRewards:
            rawGal && Array.isArray(rawGal.doubleClaimedRewards)
                ? Array.from(
                      new Set(
                          rawGal.doubleClaimedRewards.filter(
                              (x): x is string => typeof x === 'string' && x.length > 0,
                          ),
                      ),
                  )
                : [],
    };

    const claimedLevelMilestones = Array.isArray(obj.claimedLevelMilestones)
        ? Array.from(
              new Set(
                  obj.claimedLevelMilestones.filter(
                      (x): x is number =>
                          typeof x === 'number' &&
                          Number.isInteger(x) &&
                          x >= LEVEL_MILESTONE_INTERVAL &&
                          x % LEVEL_MILESTONE_INTERVAL === 0,
                  ),
              ),
          )
        : [];

    return {
        level,
        maxLevel,
        bolts,
        sound,
        vibrate,
        skillCounts,
        gallery,
        activeTheme: 'dessert',
        claimedLevelMilestones,
    };
}
