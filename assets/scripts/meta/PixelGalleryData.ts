import { DataManager } from '../core/DataManager';
import {
    getSequentialGalleryState,
    getVerticalFillRatio as pureVerticalFillRatio,
    isArtworkComplete,
    PixelArtDef,
    SequentialGalleryState,
} from '../core/PixelGalleryLogic';
import { HDArtManifestItem, ResManager } from '../core/ResManager';

export type { PixelArtDef, SequentialGalleryState };

const FALLBACK_ARTS: PixelArtDef[] = [
    { id: 'lucky_cat', title: 'Lucky Cat', gridSize: 28, total: 1, cells: [[14, 14, 1]] },
];

export class PixelGalleryService {
    public static getAllArts(): PixelArtDef[] {
        const list: HDArtManifestItem[] = ResManager.ins.artManifest;
        return list.length > 0 ? list : FALLBACK_ARTS;
    }

    public static getActiveArt(): PixelArtDef {
        const all = this.getAllArts();
        const id = DataManager.ins.gallery.activeArtId;
        return all.find((a) => a.id === id) || all[0];
    }

    public static setActiveArt(id: string): void {
        if (this.getAllArts().some((a) => a.id === id)) {
            DataManager.ins.gallery.activeArtId = id;
            DataManager.ins.save();
        }
    }

    public static getFilledCount(artId: string): number {
        const art = this.getAllArts().find((a) => a.id === artId);
        if (!art) return 0;
        return Math.min(art.cells.length, DataManager.ins.gallery.filledCounts[artId] || 0);
    }

    public static isCompleted(artId: string): boolean {
        const art = this.getAllArts().find((a) => a.id === artId);
        if (!art) return false;
        return isArtworkComplete(art, this.getFilledCount(artId));
    }

    public static getCompletedTotal(): number {
        return this.getAllArts().filter((a) => this.isCompleted(a.id)).length;
    }

    public static getSequentialState(): SequentialGalleryState {
        return getSequentialGalleryState(this.getAllArts(), DataManager.ins.gallery.filledCounts);
    }

    public static getVerticalFillRatio(art: PixelArtDef, filledCount: number): number {
        return pureVerticalFillRatio(art, filledCount);
    }
}
