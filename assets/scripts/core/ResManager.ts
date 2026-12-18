import {
    Font,
    ImageAsset,
    JsonAsset,
    Rect,
    resources,
    Size,
    SpriteAtlas,
    SpriteFrame,
    Texture2D,
    TTFFont,
} from 'cc';
import { DifficultyConfig, LevelData } from './GameTypes';

export interface HDArtManifestItem {
    id: string;
    title: string;
    gridSize: number;
    total: number;
    cells: [number, number, number][]; // [col, row, colorId]
}

export interface AtlasFrameMeta {
    x: number;
    y: number;
    w: number;
    h: number;
    sourceW?: number;
    sourceH?: number;
    pivotX?: number;
    pivotY?: number;
    borderTop?: number;
    borderBottom?: number;
    borderLeft?: number;
    borderRight?: number;
    insetTop?: number;
    insetBottom?: number;
    insetLeft?: number;
    insetRight?: number;
}

export interface SheetManifestJson {
    frames?: Record<string, AtlasFrameMeta>;
}

export class ResManager {
    private static _ins: ResManager | null = null;
    public static get ins(): ResManager {
        if (!this._ins) {
            this._ins = new ResManager();
        }
        return this._ins;
    }

    private _uiSprites: Map<string, SpriteFrame> = new Map();
    private _gameplaySprites: Map<string, SpriteFrame> = new Map();
    private _bgSprites: Map<string, SpriteFrame> = new Map();
    private _boardSprites: Map<string, SpriteFrame> = new Map();
    private _paintSprites: Map<string, SpriteFrame> = new Map();
    private _uiFont: Font | null = null;
    private _difficultyConfigs: DifficultyConfig[] = [];
    private _artManifest: HDArtManifestItem[] = [];
    private _coreLoaded = false;

    public async loadCoreAssets(): Promise<void> {
        if (this._coreLoaded) return;
        await Promise.all([
            this.loadAtlasWithManifest(
                'sprites/atlases/ui_sheet',
                'config/ui_sheet_manifest',
                this._uiSprites,
            ),
            this.loadAtlasWithManifest(
                'sprites/atlases/gameplay_sheet',
                'config/gameplay_sheet_manifest',
                this._gameplaySprites,
            ),
            this.loadSpriteFrameDirWithFallback('sprites/backgrounds', this._bgSprites),
            this.loadSpriteFrameDirWithFallback('sprites/boards', this._boardSprites),
            this.loadImageOrSpriteDir('paint', this._paintSprites),
            this.loadUiFont(),
            this.loadDifficultyConfig(),
            this.loadArtManifest(),
        ]);
        console.log(
            `[ResManager] loaded ui=${this._uiSprites.size}, gameplay=${this._gameplaySprites.size}, bg=${this._bgSprites.size}, boards=${this._boardSprites.size}, paint=${this._paintSprites.size}, font=${Boolean(this._uiFont)}, arts=${this._artManifest.length}`,
        );
        this._coreLoaded = true;
    }

    private normalizeFrameName(raw: string): string {
        return raw.replace(/\.png$/i, '');
    }

    private applyManifestInsets(sf: SpriteFrame, meta?: AtlasFrameMeta): void {
        if (!meta) return;
        const top = meta.borderTop ?? meta.insetTop ?? 0;
        const bottom = meta.borderBottom ?? meta.insetBottom ?? 0;
        const left = meta.borderLeft ?? meta.insetLeft ?? 0;
        const right = meta.borderRight ?? meta.insetRight ?? 0;
        if (top > 0 || bottom > 0 || left > 0 || right > 0) {
            sf.insetTop = top;
            sf.insetBottom = bottom;
            sf.insetLeft = left;
            sf.insetRight = right;
        }
    }

    private loadJsonAsset<T>(path: string): Promise<T | null> {
        return new Promise((resolve) => {
            resources.load(path, JsonAsset, (err, asset) => {
                if (!err && asset && asset.json) {
                    resolve(asset.json as T);
                } else {
                    resolve(null);
                }
            });
        });
    }

    private loadSpriteAtlas(path: string): Promise<SpriteAtlas | null> {
        return new Promise((resolve) => {
            resources.load(path, SpriteAtlas, (err, atlas) => {
                resolve(!err && atlas ? atlas : null);
            });
        });
    }

    private loadTextureFallback(atlasPath: string): Promise<Texture2D | null> {
        return new Promise((resolve) => {
            resources.load(`${atlasPath}/texture`, Texture2D, (err, tex) => {
                if (!err && tex) {
                    resolve(tex);
                    return;
                }
                resources.load(atlasPath, ImageAsset, (err2, img) => {
                    if (!err2 && img) {
                        const t = new Texture2D();
                        t.image = img;
                        resolve(t);
                    } else {
                        resolve(null);
                    }
                });
            });
        });
    }

    private async loadAtlasWithManifest(
        atlasPath: string,
        manifestPath: string,
        target: Map<string, SpriteFrame>,
    ): Promise<void> {
        const [atlas, manifestJson] = await Promise.all([
            this.loadSpriteAtlas(atlasPath),
            this.loadJsonAsset<SheetManifestJson | Record<string, AtlasFrameMeta>>(manifestPath),
        ]);

        const framesMap: Record<string, AtlasFrameMeta> =
            manifestJson && typeof manifestJson === 'object'
                ? ((manifestJson as SheetManifestJson).frames ||
                  (manifestJson as Record<string, AtlasFrameMeta>))
                : {};

        if (atlas) {
            const sfs = atlas.getSpriteFrames();
            for (let i = 0; i < sfs.length; i++) {
                const sf = sfs[i];
                const clean = this.normalizeFrameName(sf.name);
                const meta = framesMap[clean] || framesMap[`${clean}.png`] || framesMap[sf.name];
                this.applyManifestInsets(sf, meta);
                target.set(clean, sf);
            }
        }

        const missingNames = Object.keys(framesMap).filter(
            (k) => !target.has(this.normalizeFrameName(k)),
        );
        if (missingNames.length > 0) {
            const tex = await this.loadTextureFallback(atlasPath);
            if (tex) {
                for (const rawKey of missingNames) {
                    const meta = framesMap[rawKey];
                    if (!meta) continue;
                    const clean = this.normalizeFrameName(rawKey);
                    const sf = new SpriteFrame();
                    sf.name = clean;
                    sf.texture = tex;
                    sf.rect = new Rect(meta.x, meta.y, meta.w, meta.h);
                    sf.originalSize = new Size(meta.sourceW || meta.w, meta.sourceH || meta.h);
                    this.applyManifestInsets(sf, meta);
                    target.set(clean, sf);
                }
            }
        }
    }

    private loadSpriteFrameDirWithFallback(
        dir: string,
        target: Map<string, SpriteFrame>,
    ): Promise<void> {
        return new Promise((resolve) => {
            const infos = resources.getDirWithPath(dir, SpriteFrame);
            const uuidToName = new Map<string, string>();
            for (const info of infos) {
                const parts = info.path.split('/');
                let fname = parts[parts.length - 1];
                if (fname === 'spriteFrame' && parts.length >= 2) {
                    fname = parts[parts.length - 2];
                }
                if (fname) {
                    uuidToName.set(info.uuid, this.normalizeFrameName(fname));
                }
            }

            resources.loadDir(dir, SpriteFrame, (err, frames) => {
                if (!err && frames && frames.length > 0) {
                    for (const sf of frames) {
                        const name = uuidToName.get(sf.uuid) || this.normalizeFrameName(sf.name);
                        if (!name) continue;
                        sf.name = name;
                        target.set(name, sf);
                    }
                    resolve();
                    return;
                }
                this.loadImageOrSpriteDir(dir, target).then(resolve);
            });
        });
    }

    private loadImageOrSpriteDir(dir: string, target: Map<string, SpriteFrame>): Promise<void> {
        return new Promise((resolve) => {
            const sfInfos = resources.getDirWithPath(dir, SpriteFrame);
            const sfUuidToName = new Map<string, string>();
            for (const info of sfInfos) {
                const parts = info.path.split('/');
                let fname = parts[parts.length - 1];
                if (fname === 'spriteFrame' && parts.length >= 2) {
                    fname = parts[parts.length - 2];
                }
                if (fname) sfUuidToName.set(info.uuid, this.normalizeFrameName(fname));
            }

            const imgInfos = resources.getDirWithPath(dir, ImageAsset);
            const imgUuidToName = new Map<string, string>();
            for (const info of imgInfos) {
                const segs = info.path.split('/');
                const fname = segs[segs.length - 1];
                if (fname) imgUuidToName.set(info.uuid, this.normalizeFrameName(fname));
            }

            resources.loadDir(dir, ImageAsset, (err, images) => {
                if (!err && images && images.length > 0) {
                    for (const img of images) {
                        const name = imgUuidToName.get(img.uuid) || this.normalizeFrameName(img.name);
                        if (!name) continue;
                        const sf = SpriteFrame.createWithImage(img);
                        sf.name = name;
                        target.set(name, sf);
                    }
                    resolve();
                    return;
                }

                resources.loadDir(dir, SpriteFrame, (err2, frames) => {
                    if (!err2 && frames) {
                        for (const sf of frames) {
                            const name = sfUuidToName.get(sf.uuid) || this.normalizeFrameName(sf.name);
                            if (!name) continue;
                            sf.name = name;
                            target.set(name, sf);
                        }
                    }
                    resolve();
                });
            });
        });
    }

    private loadUiFont(): Promise<void> {
        return new Promise((resolve) => {
            resources.load('fonts/candy_round', TTFFont, (err, font) => {
                if (!err && font) {
                    this._uiFont = font;
                    resolve();
                    return;
                }
                resources.load('fonts/candy_round', Font, (err2, font2) => {
                    if (!err2 && font2) {
                        this._uiFont = font2;
                    }
                    resolve();
                });
            });
        });
    }

    private loadDifficultyConfig(): Promise<void> {
        return new Promise((resolve) => {
            resources.load('config/difficulty', JsonAsset, (err, asset) => {
                if (!err && asset && Array.isArray(asset.json)) {
                    this._difficultyConfigs = asset.json as DifficultyConfig[];
                } else {
                    this._difficultyConfigs = [
                        { difficulty: '简单', color_count: [4, 5, 6, 7, 8, 9, 10], progress: [15, 20, 30, 40, 50, 60, 100] },
                        { difficulty: '正常', color_count: [4, 5, 6, 7, 8, 9, 10], progress: [10, 20, 25, 30, 40, 55, 100] },
                        { difficulty: '困难', color_count: [4, 5, 6, 7, 8, 9, 10], progress: [10, 15, 25, 30, 35, 40, 100] },
                        { difficulty: '极难', color_count: [5, 6, 7, 8, 9, 9, 10], progress: [10, 15, 25, 30, 35, 40, 100] },
                    ];
                }
                resolve();
            });
        });
    }

    private loadArtManifest(): Promise<void> {
        return new Promise((resolve) => {
            resources.load('config/art_manifest', JsonAsset, (err, asset) => {
                if (!err && asset && Array.isArray(asset.json)) {
                    this._artManifest = asset.json as HDArtManifestItem[];
                }
                resolve();
            });
        });
    }

    public loadLevel(levelIndex: number): Promise<LevelData | null> {
        return new Promise((resolve) => {
            resources.load(`levels/lv_${levelIndex}`, JsonAsset, (err, asset) => {
                if (!err && asset && asset.json) {
                    resolve(asset.json as LevelData);
                } else {
                    resolve(null);
                }
            });
        });
    }

    public getUiSprite(name: string): SpriteFrame | null {
        const clean = this.normalizeFrameName(name);
        return this._uiSprites.get(clean) || null;
    }

    public getGameplaySprite(name: string): SpriteFrame | null {
        const clean = this.normalizeFrameName(name);
        return this._gameplaySprites.get(clean) || null;
    }

    public getBoardSprite(name: string): SpriteFrame | null {
        const clean = this.normalizeFrameName(name);
        return this._boardSprites.get(clean) || null;
    }

    public getPaintSprite(name: string): SpriteFrame | null {
        const clean = this.normalizeFrameName(name);
        return this._paintSprites.get(clean) || null;
    }

    public getBgSprite(name: string): SpriteFrame | null {
        const clean = this.normalizeFrameName(name);
        return this._bgSprites.get(clean) || null;
    }

    public getUiFont(): Font | null {
        return this._uiFont;
    }

    public get artManifest(): HDArtManifestItem[] {
        return this._artManifest;
    }

    public getDifficultyConfig(level: number): DifficultyConfig {
        const list = this._difficultyConfigs;
        if (list.length === 0) {
            return { difficulty: '简单', color_count: [4, 5, 6, 7, 8, 9, 10], progress: [15, 20, 30, 40, 50, 60, 100] };
        }
        const idx = level <= 6 ? 0 : (Math.random() <= 0.6 ? 1 : Math.min(2, list.length - 1));
        return list[idx] || list[0];
    }
}
