import { sys } from 'cc';
import { AudioKit, HapticsKit, StorageKit, StorageSchema } from '../shared';
import { GameStatus, SkillType, ThemeId, TOTAL_LEVELS } from './GameTypes';
import {
    claimLevelMilestoneState,
    claimPaintCompletionRewardState,
    claimPaintDoubleRewardState,
    createDefaultSavePayload,
    GalleryProgress,
    migrateSaveData,
    SavePayloadV2,
    SkillInventory,
    SkillKey,
} from './PixelGalleryLogic';

export type { SkillInventory, GalleryProgress, SkillKey };

const STORAGE_KEY_V2 = 'screw_out_save_v2';
const LEGACY_KEY_V1 = 'screw_out_clean_v1';

const SAVE_SCHEMA: StorageSchema<SavePayloadV2> = {
    key: STORAGE_KEY_V2,
    version: 2,
    createDefault: createDefaultSavePayload,
    migrate: (oldData) => migrateSaveData(oldData, TOTAL_LEVELS),
};

export class DataManager {
    private static _ins: DataManager | null = null;
    public static get ins(): DataManager {
        if (!this._ins) {
            this._ins = new DataManager();
            this._ins.load();
        }
        return this._ins;
    }

    public level = 1;
    public maxLevel = 1;
    public bolts = 15;
    private _soundEnabled = true;
    private _vibrateEnabled = true;

    public skillCounts: SkillInventory = {
        slot: 1,
        clear: 1,
        melt: 1,
    };

    public gallery: GalleryProgress = {
        activeArtId: 'lucky_cat',
        filledCounts: {},
        claimedRewards: [],
        doubleClaimedRewards: [],
    };

    public activeTheme: ThemeId = 'dessert';
    public claimedLevelMilestones: number[] = [];

    // Runtime state (reset per level)
    public status: GameStatus = GameStatus.MENU;
    public isSkill = false;
    public skillIndex: SkillType | -1 = -1;
    public levelProgress = 0;
    public lastWinBolts = 15;

    public get soundEnabled(): boolean {
        return this._soundEnabled;
    }

    public set soundEnabled(value: boolean) {
        this._soundEnabled = Boolean(value);
        AudioKit.setSfxMuted(!this._soundEnabled);
    }

    public get vibrateEnabled(): boolean {
        return this._vibrateEnabled;
    }

    public set vibrateEnabled(value: boolean) {
        this._vibrateEnabled = Boolean(value);
        HapticsKit.setEnabled(this._vibrateEnabled);
    }

    public load(): void {
        try {
            const hasV2 = Boolean(sys.localStorage.getItem(STORAGE_KEY_V2));
            if (!hasV2) {
                const rawV1 = sys.localStorage.getItem(LEGACY_KEY_V1);
                if (rawV1) {
                    const migrated = migrateSaveData(rawV1, TOTAL_LEVELS);
                    StorageKit.save(SAVE_SCHEMA, migrated);
                }
            }
        } catch {
            // Ignore storage probe errors
        }

        const data = migrateSaveData(StorageKit.load(SAVE_SCHEMA), TOTAL_LEVELS);
        this.level = data.level;
        this.maxLevel = data.maxLevel;
        this.bolts = data.bolts;
        this._soundEnabled = data.sound;
        this._vibrateEnabled = data.vibrate;
        this.skillCounts = { ...data.skillCounts };
        this.gallery = {
            activeArtId: data.gallery.activeArtId,
            filledCounts: { ...data.gallery.filledCounts },
            claimedRewards: [...data.gallery.claimedRewards],
            doubleClaimedRewards: [...data.gallery.doubleClaimedRewards],
        };
        this.activeTheme = data.activeTheme;
        this.claimedLevelMilestones = [...data.claimedLevelMilestones];

        AudioKit.setSfxMuted(!this._soundEnabled);
        HapticsKit.setEnabled(this._vibrateEnabled);
    }

    public save(): void {
        const payload: SavePayloadV2 = {
            level: this.level,
            maxLevel: this.maxLevel,
            bolts: this.bolts,
            sound: this._soundEnabled,
            vibrate: this._vibrateEnabled,
            skillCounts: { ...this.skillCounts },
            gallery: {
                activeArtId: this.gallery.activeArtId,
                filledCounts: { ...this.gallery.filledCounts },
                claimedRewards: [...this.gallery.claimedRewards],
                doubleClaimedRewards: [...this.gallery.doubleClaimedRewards],
            },
            activeTheme: this.activeTheme,
            claimedLevelMilestones: [...this.claimedLevelMilestones],
        };
        StorageKit.save(SAVE_SCHEMA, payload);
        AudioKit.setSfxMuted(!this._soundEnabled);
        HapticsKit.setEnabled(this._vibrateEnabled);
    }

    private getMutableSaveState(): SavePayloadV2 {
        return {
            level: this.level,
            maxLevel: this.maxLevel,
            bolts: this.bolts,
            sound: this._soundEnabled,
            vibrate: this._vibrateEnabled,
            skillCounts: this.skillCounts,
            gallery: this.gallery,
            activeTheme: this.activeTheme,
            claimedLevelMilestones: this.claimedLevelMilestones,
        };
    }

    public resetLevelRuntime(): void {
        this.status = GameStatus.RUNNING;
        this.isSkill = false;
        this.skillIndex = -1;
        this.levelProgress = 0;
    }

    public advanceLevel(): void {
        this.level = this.level >= TOTAL_LEVELS ? 1 : this.level + 1;
        if (this.level > this.maxLevel) {
            this.maxLevel = this.level;
        }
        this.save();
    }

    public addBolts(amount: number): void {
        this.bolts = Math.max(0, this.bolts + Math.floor(amount));
        this.save();
    }

    public spendBolts(amount: number): boolean {
        if (this.bolts < amount) return false;
        this.bolts -= amount;
        this.save();
        return true;
    }

    public claimPaintCompletionReward(
        artId: string,
        artIndex: number,
    ): { granted: boolean; propKey: SkillKey | null } {
        const res = claimPaintCompletionRewardState(this.getMutableSaveState(), artId, artIndex);
        if (res.granted) {
            this.save();
        }
        return res;
    }

    public claimPaintDoubleReward(
        artId: string,
        artIndex: number,
    ): { granted: boolean; propKey: SkillKey | null } {
        const res = claimPaintDoubleRewardState(this.getMutableSaveState(), artId, artIndex);
        if (res.granted) {
            this.save();
        }
        return res;
    }

    public hasClaimedPaintDoubleReward(artId: string): boolean {
        return Boolean(artId) && this.gallery.doubleClaimedRewards.includes(artId);
    }

    public claimLevelMilestoneReward(level: number): { granted: boolean; propKey: 'clear' | 'melt' | null } {
        const res = claimLevelMilestoneState(this.getMutableSaveState(), level);
        if (res.granted) {
            this.save();
        }
        return res;
    }

    public recordWin(levelNumber = this.level): { bolts: number; milestoneProp: 'clear' | 'melt' | null } {
        const bolts = 15;
        this.bolts += bolts;
        this.lastWinBolts = bolts;
        const milestone = claimLevelMilestoneState(this.getMutableSaveState(), levelNumber);
        this.save();
        return { bolts, milestoneProp: milestone.propKey };
    }

    public getSkillKey(skill: SkillType): keyof SkillInventory | null {
        if (skill === SkillType.UNLOCK_SLOT) return 'slot';
        if (skill === SkillType.CLEAR_TRAY) return 'clear';
        if (skill === SkillType.SMASH_BOARD) return 'melt';
        return null;
    }

    public getSkillCount(skill: SkillType): number {
        const key = this.getSkillKey(skill);
        return key ? this.skillCounts[key] : 0;
    }

    public consumeSkill(skill: SkillType): boolean {
        const key = this.getSkillKey(skill);
        if (!key || this.skillCounts[key] <= 0) return false;
        this.skillCounts[key] -= 1;
        this.save();
        return true;
    }

    public resetProgress(): void {
        const def = createDefaultSavePayload();
        this.level = def.level;
        this.maxLevel = def.maxLevel;
        this.bolts = def.bolts;
        this.skillCounts = { ...def.skillCounts };
        this.gallery = {
            activeArtId: def.gallery.activeArtId,
            filledCounts: {},
            claimedRewards: [],
            doubleClaimedRewards: [],
        };
        this.claimedLevelMilestones = [];
        this.save();
    }
}
