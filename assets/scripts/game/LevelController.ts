import {
    _decorator,
    Color,
    Component,
    ERigidBody2DType,
    EventTouch,
    HingeJoint2D,
    Intersection2D,
    Node,
    PhysicsSystem2D,
    PolygonCollider2D,
    Rect,
    RigidBody2D,
    Size,
    Sprite,
    SpriteFrame,
    Texture2D,
    tween,
    UIOpacity,
    UITransform,
    Vec2,
    Vec3,
    view,
    Widget,
} from 'cc';
import {
    AudioClips,
    BoardData,
    DifficultyConfig,
    GameStatus,
    LevelData,
    SCREW_FALLBACK_COLORS,
    SkillType,
} from '../core/GameTypes';
import {
    computeSafeBoundsFit,
    generateLevelOneAssignments,
    generateSegmentedAssignments,
    randomWeightWithRng,
    selectNextBoxColor,
    shuffleWithRng,
} from '../core/LevelLogic';
import { DataManager } from '../core/DataManager';
import { AudioManager } from '../core/AudioManager';
import { ResManager } from '../core/ResManager';
import { MonetizationManager } from '../core/MonetizationManager';
import { ThemeManager } from '../core/ThemeManager';
import { SafeAreaAdapter } from '../shared';
import { ScrewNode } from './ScrewNode';
import { BoardNode } from './BoardNode';
import { TargetBox } from './TargetBox';
import { HoldingTray } from './HoldingTray';

const { ccclass } = _decorator;

export interface LevelEvents {
    onProgressChanged: (progress: number) => void;
    onWin: (totalScrews: number, milestoneProp: 'clear' | 'melt' | null) => void;
    onLoseFull: () => void;
    onToast: (msg: string) => void;
    onCoinsChanged: () => void;
    onSmashModeChanged: (active: boolean) => void;
    getCollectBoxNode?: () => Node | null;
}

@ccclass('LevelController')
export class LevelController extends Component {
    private _events: LevelEvents | null = null;
    private _rootBoxes: Node | null = null;
    private _boxInLayer: Node | null = null;
    private _trayNode: Node | null = null;
    private _trayComp: HoldingTray | null = null;
    private _boardsContainer: Node | null = null;
    private _rootBoards: Node | null = null;
    private _fxLayer: Node | null = null;

    private _screws: Node[] = [];
    private _boards: Node[] = [];
    private _boxDataArr: number[] = [];
    private _screwColorTypeArr: number[] = [];
    private _screwRefreshArr: [number, number][] = [];
    private _screwArr: [number, number][] = [];
    private _screwArrCopy: [number, number][] = [];
    private _screwColorMap: Map<number, number> = new Map();
    private _partScrewColor: number[][] = [];
    private _allColors: string[] = [];

    private _totalScrewCount = 0;
    private _shengYuBoxCount = 0;
    private _boxNum = 0;
    private _compNum = 0;
    private _boxRandomColorNum = 6;
    private _isOver = false;
    private _inputBlocked = false;
    private _smashGrantedByAd = false;

    private readonly _maxLayerNum = 6;
    private readonly _maxScrewNum = 4;
    private readonly _maxBoxNum = 4;
    private readonly _initBoxNum = 4;
    private readonly _initUnlockNum = 2;
    private readonly _boxRootMaxWidth = 680;
    private readonly _initBoxWidth = 156;

    private _curShowLayerIndex = 0;
    private _curShowGroupSlot = 0;
    private _showByScrewCountNum = 0;
    private _nowShowBoxNum = 4;

    // Visible playfield in board-container local coordinates. Recomputed per screen/resize.
    private _safeMinX = -315;
    private _safeMaxX = 315;
    private _safeMinY = -405;
    private _safeMaxY = 235;
    private _boardFitScale = 1;

    public setupContainers(events: LevelEvents): void {
        this._events = events;
        this.node.removeAllChildren();

        const vis = view.getVisibleSize();
        const ui = this.node.getComponent(UITransform) || this.node.addComponent(UITransform);
        ui.setContentSize(vis.width || 750, vis.height || 1334);
        const compact = Math.round(vis.height) < 1200;
        const boxScale = compact ? 0.65 : 1;
        const stageW = this.node.getComponent(Widget) || this.node.addComponent(Widget);
        stageW.isAlignTop = stageW.isAlignBottom = stageW.isAlignLeft = stageW.isAlignRight = true;
        stageW.top = stageW.bottom = stageW.left = stageW.right = 0;
        stageW.updateAlignment();

        // 1. Boards container (aligned to lower playfield)
        this._boardsContainer = new Node('root_boards');
        this._boardsContainer.setParent(this.node);
        this._boardsContainer.setPosition(0, -45, 0);
        const bcUi = this._boardsContainer.addComponent(UITransform);
        bcUi.setContentSize(750, 900);

        // 2. Top target boxes row (pinned to top pastry deck via Widget)
        this._rootBoxes = new Node('root_boxes');
        this._rootBoxes.setParent(this.node);
        const rbUi = this._rootBoxes.addComponent(UITransform);
        rbUi.setContentSize(700, 220);
        this._rootBoxes.setScale(boxScale, boxScale, 1);
        const rbW = this._rootBoxes.addComponent(Widget);
        rbW.isAlignTop = true;
        rbW.isAlignHorizontalCenter = true;
        rbW.top = compact ? 95 : 98;

        // Slide-in preview boxes layer
        this._boxInLayer = new Node('boxin');
        this._boxInLayer.setParent(this.node);
        const biUi = this._boxInLayer.addComponent(UITransform);
        biUi.setContentSize(700, 220);
        this._boxInLayer.setScale(boxScale, boxScale, 1);
        const biW = this._boxInLayer.addComponent(Widget);
        biW.isAlignTop = true;
        biW.isAlignHorizontalCenter = true;
        biW.top = compact ? 95 : 98;

        for (let i = 0; i < this._maxBoxNum; i++) {
            const boxNode = new Node(`box_${i}`);
            boxNode.setParent(this._rootBoxes);
            const boxComp = boxNode.addComponent(TargetBox);
            boxComp.build((b) => this.onBoxLockClick(b));

            const slideNode = new Node(`boxin_${i}`);
            slideNode.setParent(this._boxInLayer);
            const sUi = slideNode.addComponent(UITransform);
            sUi.setContentSize(156, 204);
            const sSp = slideNode.addComponent(Sprite);
            sSp.sizeMode = Sprite.SizeMode.CUSTOM;
            slideNode.active = false;
        }

        // 3. Holding tray row (pinned below boxes on pastry deck via Widget)
        this._trayNode = new Node('targets');
        this._trayNode.setParent(this.node);
        const trUi = this._trayNode.addComponent(UITransform);
        trUi.setContentSize(650, 76);
        this._trayNode.setScale(boxScale, boxScale, 1);
        const trW = this._trayNode.addComponent(Widget);
        trW.isAlignTop = true;
        trW.isAlignHorizontalCenter = true;
        trW.top = compact ? 234 : 304;
        this._trayComp = this._trayNode.addComponent(HoldingTray);

        // 4. Effects & flying screws layer
        this._fxLayer = new Node('fx_layer');
        this._fxLayer.setParent(this.node);
        this._fxLayer.setPosition(0, 0, 0);
        const fxUi = this._fxLayer.addComponent(UITransform);
        fxUi.setContentSize(vis.width || 750, vis.height || 1334);
        const fxW = this._fxLayer.addComponent(Widget);
        fxW.isAlignTop = fxW.isAlignBottom = fxW.isAlignLeft = fxW.isAlignRight = true;
        fxW.top = fxW.bottom = fxW.left = fxW.right = 0;

        this.node.on(Node.EventType.TOUCH_START, this.onTouchStart, this);
    }

    public async startLevel(levelNumber: number): Promise<void> {
        this.unscheduleAllCallbacks();
        PhysicsSystem2D.instance.enable = false;
        this.configureCollisionMatrix();

        DataManager.ins.resetLevelRuntime();
        MonetizationManager.ins.trackEvent('level_start', { levelNumber });

        this._isOver = false;
        this._inputBlocked = false;
        this._screws = [];
        this._boards = [];
        this._boxDataArr = [];
        this._screwRefreshArr = [];
        this._screwArr = [];
        this._screwArrCopy = [];
        this._partScrewColor = [];
        this._showByScrewCountNum = 0;

        if (this._fxLayer) this._fxLayer.removeAllChildren();
        if (this._boardsContainer) this._boardsContainer.removeAllChildren();
        if (this._trayComp) {
            this._trayComp.build(() => this.useSkill(SkillType.UNLOCK_SLOT));
        }

        // Prepare randomized board layer color cycle from active theme
        const palette = shuffleWithRng([...ThemeManager.ins.getBoardPalette()]);
        this._allColors = [...palette, ...palette, ...palette];

        const fileIdx = ((levelNumber - 1) % 101 + 101) % 101;
        const lvData = await ResManager.ins.loadLevel(fileIdx);
        if (!lvData) {
            this._events?.onToast(`Failed to load Level ${levelNumber}`);
            return;
        }

        this._totalScrewCount = lvData.totalHoles;
        if (levelNumber === 1) {
            this.initLevelOneColors(this._totalScrewCount);
        } else {
            const cfg = ResManager.ins.getDifficultyConfig(levelNumber);
            this.initLevelConfigNew(cfg, this._totalScrewCount);
        }

        this.buildBoards(lvData);
        this.initBoxes();
        this._events?.onProgressChanged(0);
    }

    private configureCollisionMatrix(): void {
        // Group bits 1..10 (LAYER_0..LAYER_9) only collide with themselves; bit 11 (SCREW) collides with nothing.
        const matrix = PhysicsSystem2D.instance.collisionMatrix;
        for (let i = 1; i <= 10; i++) {
            matrix[i] = 1 << i;
        }
        matrix[11] = 0;
    }

    private getLayerGroupBit(slot: number): number {
        const idx = 1 + ((slot % 10) + 10) % 10;
        return 1 << idx;
    }

    private initLevelOneColors(totalHoles: number): void {
        const assigned = generateLevelOneAssignments(totalHoles);
        this._screwColorTypeArr = assigned.screwColorTypeArr;
        this._screwArr = assigned.screwArr;
        this._screwColorMap = assigned.screwColorMap;
        this._boxDataArr = assigned.boxDataArr;
        this._shengYuBoxCount = assigned.shengYuBoxCount;
        this._screwArrCopy = this._screwArr.map((x) => [x[0], x[1]]);
        this._boxRandomColorNum = assigned.boxRandomColorNum;
    }

    private initLevelConfigNew(cfg: DifficultyConfig, totalHoles: number): void {
        const assigned = generateSegmentedAssignments(cfg, totalHoles);
        this._screwColorTypeArr = assigned.screwColorTypeArr;
        this._screwArr = assigned.screwArr;
        this._partScrewColor = assigned.partScrewColor;
        this._boxDataArr = assigned.boxDataArr;
        this._shengYuBoxCount = assigned.shengYuBoxCount;
        this._screwArrCopy = this._screwArr.map((x) => [x[0], x[1]]);
        this._screwColorMap = assigned.screwColorMap;
        this._boxRandomColorNum = assigned.boxRandomColorNum;
    }

    private fitLevelToSafeBounds(lvData: LevelData): LevelData {
        const res = computeSafeBoundsFit(lvData, {
            minX: this._safeMinX,
            maxX: this._safeMaxX,
            minY: this._safeMinY,
            maxY: this._safeMaxY,
        });
        this._boardFitScale = res.scale;
        return res.fittedLevel;
    }

    private buildBoards(rawLvData: LevelData): void {
        if (!this._boardsContainer) return;
        const lvData = this.fitLevelToSafeBounds(rawLvData);

        const root = new Node(lvData.name);
        root.setParent(this._boardsContainer);
        root.setPosition(0, 0, 0);
        const rootOp = root.addComponent(UIOpacity);
        rootOp.opacity = 255;
        root.setScale(0.96, 0.96, 1);
        this._rootBoards = root;

        const totalLayers = lvData.layers.length;
        this._curShowLayerIndex = totalLayers - this._maxLayerNum;
        this._curShowGroupSlot = 0;

        for (let L = 0; L < totalLayers; L++) {
            const layerData = lvData.layers[L];
            const layerNode = new Node(layerData.name);
            layerNode.setParent(root);
            layerNode.setPosition(0, 0, 0);

            const sortedBoards = [...layerData.boards].sort((a, b) => b.pos[1] - a.pos[1]);
            const isActiveLayer = L > totalLayers - 1 - this._maxLayerNum;
            const isTopVisible = L > totalLayers - 1 - this._maxScrewNum;
            const groupBit = this.getLayerGroupBit(this._curShowGroupSlot);
            if (isActiveLayer) {
                this._curShowGroupSlot++;
            }

            for (const bData of sortedBoards) {
                const bNode = this.createBoardNode(bData, L, groupBit, isActiveLayer, isTopVisible);
                bNode.setParent(layerNode);
                this._boards.push(bNode);
            }
        }

        // Reverse so top-most screws are hit-tested first
        this._screws.reverse();

        PhysicsSystem2D.instance.enable = true;
        tween(root).to(0.14, { scale: new Vec3(1, 1, 1) }, { easing: 'cubicOut' }).start();
    }

    private createBoardNode(
        bData: BoardData,
        layerIndex: number,
        groupBit: number,
        isActiveLayer: boolean,
        isTopVisible: boolean,
    ): Node {
        const bNode = new Node(bData.name);
        bNode.setPosition(bData.pos[0], bData.pos[1], 0);
        bNode.angle = bData.angle;
        bNode.setScale(bData.scale[0], bData.scale[1], 1);

        const bUi = bNode.addComponent(UITransform);
        bUi.setContentSize(bData.size[0], bData.size[1]);
        const bOp = bNode.addComponent(UIOpacity);
        bOp.opacity = isActiveLayer ? 255 : 0;

        const frameSf = bData.frameSprite ? ResManager.ins.getBoardSprite(bData.frameSprite) : null;

        // 0-KB 3D layer drop shadow reusing frameSf behind the cookie crust
        if (frameSf) {
            const shNode = new Node('board_shadow');
            shNode.setParent(bNode);
            shNode.setPosition(6, -10, 0);
            shNode.addComponent(UITransform).setContentSize(bData.size[0], bData.size[1]);
            const shSp = shNode.addComponent(Sprite);
            shSp.sizeMode = Sprite.SizeMode.CUSTOM;
            shSp.spriteFrame = frameSf;
            shSp.color = new Color(84, 36, 18, isTopVisible ? 82 : 44);
        }

        // Outer toasted butter-cookie frame child
        const frameNode = new Node('frame');
        frameNode.setParent(bNode);
        frameNode.setPosition(0, 0, 0);
        frameNode.addComponent(UITransform).setContentSize(bData.size[0], bData.size[1]);
        const frameSp = frameNode.addComponent(Sprite);
        frameSp.sizeMode = Sprite.SizeMode.CUSTOM;
        if (frameSf) {
            frameSp.spriteFrame = frameSf;
        }

        // Inner frosted sugar icing child
        const innerNode = new Node('board');
        innerNode.setParent(bNode);
        innerNode.setPosition(bData.boardPos[0], bData.boardPos[1], 0);
        innerNode.angle = bData.boardAngle || 0;
        const inUi = innerNode.addComponent(UITransform);
        inUi.setContentSize(bData.boardSize[0], bData.boardSize[1]);
        const inOp = innerNode.addComponent(UIOpacity);
        inOp.opacity = isTopVisible ? 255 : 244;

        const innerSp = innerNode.addComponent(Sprite);
        innerSp.sizeMode = Sprite.SizeMode.CUSTOM;
        const innerSf = bData.boardSprite ? ResManager.ins.getBoardSprite(bData.boardSprite) : null;
        if (innerSf) {
            innerSp.spriteFrame = innerSf;
        } else {
            const fallbackSf = ResManager.ins.getUiSprite('ui_dimmer_2x2');
            if (fallbackSf) innerSp.spriteFrame = fallbackSf;
        }

        // Holes container
        const holesNode = new Node('hoesNode');
        holesNode.setParent(bNode);
        const holesOp = holesNode.addComponent(UIOpacity);
        holesOp.opacity = isTopVisible ? 255 : 0;
        const holeSf = ResManager.ins.getGameplaySprite('board_hole') || ThemeManager.ins.getHoleSprite();
        const holeSz = 31 * this._boardFitScale;

        for (let i = 0; i < bData.holes.length; i++) {
            const h = bData.holes[i];
            const hNode = new Node(`hole_${i}`);
            hNode.setParent(holesNode);
            hNode.setPosition(h[0], h[1], 0);
            const hUi = hNode.addComponent(UITransform);
            hUi.setContentSize(holeSz, holeSz);
            const hSp = hNode.addComponent(Sprite);
            hSp.sizeMode = Sprite.SizeMode.CUSTOM;
            if (holeSf) {
                hSp.spriteFrame = holeSf;
                hSp.color = Color.WHITE.clone();
            } else {
                hSp.color = new Color(156, 118, 134, 180);
            }
        }

        // Screws container
        const objectsNode = new Node('objectsNode');
        objectsNode.setParent(bNode);
        const objOp = objectsNode.addComponent(UIOpacity);
        objOp.opacity = isTopVisible ? 255 : 0;

        // Board component & polygon
        const boardComp = bNode.addComponent(BoardNode);
        boardComp.rootBoardsIndex = layerIndex;
        boardComp.onFallDestroy = (n) => this.onBoardDestroy(n);
        const polyVecs = bData.polygon.map((p) => new Vec2(p[0], p[1]));
        boardComp.polygonPoints = polyVecs;

        // Assign screw colors from screwArr
        for (let i = 0; i < bData.holes.length; i++) {
            const cInfo = this._screwArr.pop() || [1, 0];
            cInfo[1] = this._screwArr.length;
            boardComp.saveScrewColor(cInfo);
        }

        // Physics RigidBody2D + PolygonCollider2D
        const rb = bNode.addComponent(RigidBody2D);
        rb.type = ERigidBody2DType.Dynamic;
        rb.enabledContactListener = false;
        rb.angularDamping = 2;
        rb.gravityScale = 5;
        rb.group = groupBit;

        const poly = bNode.addComponent(PolygonCollider2D);
        poly.friction = 0;
        poly.group = groupBit;
        if (polyVecs.length >= 3) {
            poly.points = polyVecs;
        }

        if (isActiveLayer) {
            poly.apply();
            this.addBoardScrews(bNode, holesNode, objectsNode, groupBit, boardComp);
        } else {
            bNode.active = false;
        }

        if (isTopVisible) {
            innerSp.color = new Color().fromHEX(this._allColors[layerIndex % this._allColors.length]);
            frameSp.color = ThemeManager.ins.getBoardFrameColor();
            frameSp.grayscale = false;
            innerSp.grayscale = false;
            boardComp.notActive = false;
        } else {
            frameSp.grayscale = false;
            innerSp.grayscale = false;
            frameSp.color = new Color(196, 166, 152, 255);
            const baseCol = new Color().fromHEX(this._allColors[layerIndex % this._allColors.length]);
            innerSp.color = new Color(
                Math.round(baseCol.r * 0.62 + 168 * 0.38),
                Math.round(baseCol.g * 0.62 + 148 * 0.38),
                Math.round(baseCol.b * 0.62 + 144 * 0.38),
                255,
            );
            boardComp.notActive = true;
        }

        return bNode;
    }

    private static _proceduralSprinkleSf: SpriteFrame | null = null;

    private static getProceduralSprinkleSprite(): SpriteFrame | null {
        if (LevelController._proceduralSprinkleSf) {
            return LevelController._proceduralSprinkleSf;
        }
        try {
            const w = 24;
            const h = 10;
            const data = new Uint8Array(w * h * 4);
            const r = 3.8;
            const x1 = 5.0;
            const x2 = w - 5.0;
            const cy = (h - 1) * 0.5;
            for (let y = 0; y < h; y++) {
                for (let x = 0; x < w; x++) {
                    const cx = Math.max(x1, Math.min(x2, x));
                    const dx = x - cx;
                    const dy = y - cy;
                    const dist = Math.sqrt(dx * dx + dy * dy);
                    const alpha = Math.max(0, Math.min(1, r + 0.6 - dist));
                    if (alpha > 0) {
                        const idx = (y * w + x) * 4;
                        const highlight = y < cy ? 255 : 238;
                        data[idx] = highlight;
                        data[idx + 1] = highlight;
                        data[idx + 2] = highlight;
                        data[idx + 3] = Math.round(alpha * 255);
                    }
                }
            }
            const tex = new Texture2D();
            tex.reset({
                width: w,
                height: h,
                format: Texture2D.PixelFormat.RGBA8888,
            });
            tex.uploadData(data);
            const sf = new SpriteFrame();
            sf.texture = tex;
            sf.rect = new Rect(0, 0, w, h);
            sf.originalSize = new Size(w, h);
            LevelController._proceduralSprinkleSf = sf;
            return sf;
        } catch {
            return ResManager.ins.getUiSprite('ui_dimmer_2x2');
        }
    }

    /**
     * Scatters crisp pastel sugar sprinkles inside each cookie's icing polygon using the
     * `sprinkle` gameplay sprite (with procedural capsule fallback, never `fx_crumb_1`),
     * staying clear of outer biscuit rims and screw holes.
     */
    private addCookieSprinkles(innerNode: Node, bData: BoardData, layerIndex: number): void {
        const poly = bData.polygon.map((p) => new Vec2(p[0], p[1]));
        let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
        for (const p of poly) {
            if (p.x < minX) minX = p.x;
            if (p.x > maxX) maxX = p.x;
            if (p.y < minY) minY = p.y;
            if (p.y > maxY) maxY = p.y;
        }
        const spanX = maxX - minX;
        const spanY = maxY - minY;
        if (spanX < 40 || spanY < 40) return;

        const sprinkleSf = ResManager.ins.getGameplaySprite('sprinkle') || LevelController.getProceduralSprinkleSprite();
        if (!sprinkleSf) return;

        let seed = 1337 + layerIndex * 97;
        for (let i = 0; i < bData.name.length; i++) {
            seed = (seed * 31 + bData.name.charCodeAt(i)) | 0;
        }
        const rand = (): number => {
            seed = (seed * 1664525 + 1013904223) | 0;
            return ((seed >>> 0) % 10000) / 10000;
        };

        const spNode = new Node('sprinkles');
        spNode.setParent(innerNode);
        spNode.setPosition(-bData.boardPos[0], -bData.boardPos[1], 0);
        spNode.angle = -(bData.boardAngle || 0);

        const sprinklePalette = [
            '#FF78A5',
            '#6EC8FF',
            '#FFD257',
            '#7CE08A',
            '#C99BFF',
            '#FFF9F0',
        ];

        const areaApprox = spanX * spanY;
        const targetCount = Math.max(5, Math.min(12, Math.round(areaApprox / 5600)));
        const placed: [number, number][] = [];
        const margin = 20 * this._boardFitScale;
        const inset = 15 * this._boardFitScale;
        const holeClearSq = Math.pow(40 * this._boardFitScale, 2);
        const spaceSq = Math.pow(32 * this._boardFitScale, 2);
        const origW = sprinkleSf.originalSize.width;
        const origH = sprinkleSf.originalSize.height;
        const sprinkleAspect = (origW > 0 && origH > 0) ? (origH / origW) : 0.45;

        for (let attempt = 0; attempt < targetCount * 8 && placed.length < targetCount; attempt++) {
            const x = minX + margin + rand() * Math.max(1, spanX - margin * 2);
            const y = minY + margin + rand() * Math.max(1, spanY - margin * 2);
            if (
                !Intersection2D.pointInPolygon(new Vec2(x, y), poly) ||
                !Intersection2D.pointInPolygon(new Vec2(x + inset, y), poly) ||
                !Intersection2D.pointInPolygon(new Vec2(x - inset, y), poly) ||
                !Intersection2D.pointInPolygon(new Vec2(x, y + inset), poly) ||
                !Intersection2D.pointInPolygon(new Vec2(x, y - inset), poly)
            ) {
                continue;
            }
            let nearHole = false;
            for (const h of bData.holes) {
                const dx = x - h[0];
                const dy = y - h[1];
                if (dx * dx + dy * dy < holeClearSq) {
                    nearHole = true;
                    break;
                }
            }
            if (nearHole) continue;
            let tooClose = false;
            for (const pl of placed) {
                const dx = x - pl[0];
                const dy = y - pl[1];
                if (dx * dx + dy * dy < spaceSq) {
                    tooClose = true;
                    break;
                }
            }
            if (tooClose) continue;

            placed.push([x, y]);
            const deg = rand() * 180;
            const colHex = sprinklePalette[(placed.length - 1) % sprinklePalette.length];

            const item = new Node(`sp_${placed.length}`);
            item.setParent(spNode);
            item.setPosition(x, y, 0);
            item.angle = deg;
            const w = (14 + rand() * 5) * this._boardFitScale;
            const h = Math.max(5 * this._boardFitScale, w * sprinkleAspect);
            item.addComponent(UITransform).setContentSize(w, h);
            const sp = item.addComponent(Sprite);
            sp.sizeMode = Sprite.SizeMode.CUSTOM;
            sp.spriteFrame = sprinkleSf;
            sp.color = new Color().fromHEX(colHex);
        }
    }

    private addBoardScrews(
        boardNode: Node,
        holesNode: Node,
        objectsNode: Node,
        groupBit: number,
        boardComp: BoardNode,
    ): void {
        const screwGroupBit = 1 << 11;
        for (let i = 0; i < holesNode.children.length; i++) {
            const hNode = holesNode.children[i];
            const sNode = new Node('screw');
            sNode.setParent(objectsNode);
            sNode.setPosition(hNode.position);

            const sRb = sNode.addComponent(RigidBody2D);
            sRb.type = ERigidBody2DType.Static;
            sRb.group = screwGroupBit;

            const joint = boardNode.addComponent(HingeJoint2D);
            joint.connectedBody = sRb;
            joint.anchor = new Vec2(hNode.position.x, hNode.position.y);
            joint.connectedAnchor = new Vec2(0, 0);
            joint.collideConnected = false;
            joint.apply();

            const screwComp = sNode.addComponent(ScrewNode);
            const colorInfo = boardComp.screwsColor[i] || [1, 0];
            screwComp.init(colorInfo, groupBit, joint);
            const sUi = sNode.getComponent(UITransform) || sNode.addComponent(UITransform);
            sUi.setContentSize(56 * this._boardFitScale, 56 * this._boardFitScale);

            this._screws.push(sNode);
            boardComp.pushScrew(screwComp);
        }
    }

    private initBoxes(): void {
        if (!this._rootBoxes) return;
        this._boxNum = this._shengYuBoxCount;
        this._compNum = 0;
        this._nowShowBoxNum = 0;

        for (let i = 0; i < this._rootBoxes.children.length; i++) {
            const bNode = this._rootBoxes.children[i];
            const boxComp = bNode.getComponent(TargetBox)!;
            boxComp.setScrewNum(0);
            boxComp.nextIndex = -1;
            boxComp.dataAfterAni = null;
            bNode.setPosition(0, 0, 0);
            bNode.setScale(Vec3.ONE);

            if (i >= this._maxBoxNum) {
                bNode.active = false;
                continue;
            }

            bNode.active = i < this._initBoxNum;
            if (bNode.active) this._nowShowBoxNum++;

            if (i < this._initUnlockNum) {
                boxComp.setLock(false);
                const col = this._boxDataArr.shift() || this.getNextBoxColor();
                boxComp.refresh(col);
                this._shengYuBoxCount--;
                this.refreshScrewColorMap(col);
            } else {
                boxComp.setLock(true);
            }
        }
        this.layoutBoxes();
    }

    private layoutBoxes(): void {
        if (!this._rootBoxes || !this._boxInLayer) return;
        const gap = 20;
        const totalGap = gap * Math.max(0, this._nowShowBoxNum - 1);
        const maxPerBox = (this._boxRootMaxWidth - totalGap) / Math.max(1, this._nowShowBoxNum);
        const sc = maxPerBox > this._initBoxWidth ? 1 : maxPerBox / this._initBoxWidth;
        const boxW = this._initBoxWidth * sc;
        const startX = -((this._nowShowBoxNum * boxW + totalGap) / 2 - boxW / 2);

        for (let i = 0; i < this._nowShowBoxNum; i++) {
            const bNode = this._rootBoxes.children[i];
            if (bNode) {
                bNode.setScale(sc, sc, 1);
                bNode.setPosition(startX + i * (boxW + gap), 0, 0);
            }
        }
        for (let i = 0; i < this._boxInLayer.children.length; i++) {
            this._boxInLayer.children[i].setScale(sc, sc, 1);
        }
    }

    private onTouchStart(event: EventTouch): void {
        if (DataManager.ins.status !== GameStatus.RUNNING || this._isOver || this._inputBlocked) return;
        const uiLoc = event.getUILocation();
        this.handleTap(uiLoc);
    }

    private handleTap(uiPos: Vec2): void {
        const worldPt = new Vec3(uiPos.x, uiPos.y, 0);

        // Smash-board skill mode
        if (DataManager.ins.isSkill && DataManager.ins.skillIndex === SkillType.SMASH_BOARD) {
            let hitBoard: Node | null = null;
            for (let i = this._boards.length - 1; i >= 0; i--) {
                const b = this._boards[i];
                const bComp = b.getComponent(BoardNode);
                if (!b.active || !bComp || !bComp.isReady || bComp.notActive) continue;
                const ui = b.getComponent(UITransform);
                if (!ui) continue;
                const local = ui.convertToNodeSpaceAR(worldPt);
                if (bComp.polygonPoints.length >= 3 && Intersection2D.pointInPolygon(new Vec2(local.x, local.y), bComp.polygonPoints)) {
                    hitBoard = b;
                    break;
                }
            }
            if (hitBoard) {
                this.smashBoard(hitBoard);
            }
            return;
        }

        // Normal screw click
        let hitScrew: Node | null = null;
        for (let i = 0; i < this._screws.length; i++) {
            const sNode = this._screws[i];
            const parentOp = sNode.parent?.getComponent(UIOpacity);
            if (parentOp && parentOp.opacity <= 0) continue;
            const sComp = sNode.getComponent(ScrewNode);
            if (!sComp || !sComp.mainBoard) continue;
            const ui = sNode.getComponent(UITransform);
            if (!ui) continue;
            const local = ui.convertToNodeSpaceAR(worldPt);
            const hitR = ui.width / 2 + 12;
            if (local.x * local.x + local.y * local.y <= hitR * hitR) {
                hitScrew = sNode;
                break;
            }
        }

        if (!hitScrew) return;

        if (this.canScrewMove(hitScrew)) {
            const moved = this.moveScrewToDestination(hitScrew, false);
            if (moved) {
                AudioManager.ins.play(AudioClips.SCREW_OUT);
            } else {
                AudioManager.ins.play(AudioClips.SCREW_EMPTY);
            }
        } else {
            AudioManager.ins.play(AudioClips.CLICK_ERROR);
            MonetizationManager.ins.triggerHaptic('warning');
            const orig = hitScrew.position.clone();
            tween(hitScrew)
                .to(0.04, { position: new Vec3(orig.x - 5, orig.y, 0) })
                .to(0.04, { position: new Vec3(orig.x + 5, orig.y, 0) })
                .to(0.04, { position: orig })
                .start();
        }
    }

    private smashBoard(boardNode: Node): void {
        AudioManager.ins.play(AudioClips.SKILL_REMOVE);
        const bComp = boardNode.getComponent(BoardNode)!;
        bComp.isReady = false;
        DataManager.ins.isSkill = false;
        DataManager.ins.skillIndex = -1;
        if (!this._smashGrantedByAd) {
            DataManager.ins.consumeSkill(SkillType.SMASH_BOARD);
        }
        this._smashGrantedByAd = false;
        this._events?.onSmashModeChanged(false);
        this._events?.onCoinsChanged();

        const screwsCopy = [...bComp.getScrews()];
        for (const sComp of screwsCopy) {
            if (!this.moveScrewToDestination(sComp.node, true)) {
                this._screwRefreshArr.push([sComp.colorId, sComp.partIndex]);
                bComp.spliceScrew(sComp.node);
                this.destroyScrew(sComp.node);
            }
        }
        this.checkShowScrewCount();
        tween(boardNode)
            .to(0.22, { scale: Vec3.ZERO })
            .call(() => {
                this.onBoardDestroy(boardNode);
            })
            .start();
    }

    private canScrewMove(screwNode: Node): boolean {
        const sComp = screwNode.getComponent(ScrewNode);
        if (!sComp || !sComp.mainBoard || !sComp.mainBoard.parent) return false;

        const screwLayerIdx = sComp.mainBoard.parent.getSiblingIndex();
        const sUi = screwNode.getComponent(UITransform);
        const screwRadius = (sUi ? sUi.width / 2 : 28) - 6;
        const screwWorld = sUi ? sUi.convertToWorldSpaceAR(Vec3.ZERO) : screwNode.worldPosition;

        for (let i = 0; i < this._boards.length; i++) {
            const otherBoard = this._boards[i];
            if (!otherBoard.active || !otherBoard.parent) continue;
            const otherLayerIdx = otherBoard.parent.getSiblingIndex();
            if (otherLayerIdx <= screwLayerIdx) continue;
            const otherComp = otherBoard.getComponent(BoardNode);
            if (!otherComp || !otherComp.isReady || otherComp.polygonPoints.length < 3) continue;

            const bUi = otherBoard.getComponent(UITransform);
            if (!bUi) continue;
            const localPos3 = bUi.convertToNodeSpaceAR(screwWorld);
            const localPos = new Vec2(localPos3.x, localPos3.y);
            if (Intersection2D.polygonCircle(otherComp.polygonPoints, localPos, screwRadius)) {
                return false;
            }
        }
        return true;
    }

    private moveScrewToDestination(screwNode: Node, onlyBox: boolean): boolean {
        const sComp = screwNode.getComponent(ScrewNode)!;
        if (!this._rootBoxes || !this._trayComp) return false;

        // 1. Find matching active unlocked box (prefer the one with most screws already)
        let bestBox: TargetBox | null = null;
        for (const bNode of this._rootBoxes.children) {
            const box = bNode.getComponent(TargetBox);
            if (box && box.isActive() && box.colorId === sComp.colorId) {
                if (!bestBox || box.screwNum > bestBox.screwNum) {
                    bestBox = box;
                }
            }
        }

        if (bestBox) {
            const targetSlot = bestBox.getScrewCurrent();
            if (!targetSlot) return false;

            const startWorld = screwNode.getComponent(UITransform)!.convertToWorldSpaceAR(Vec3.ZERO);
            sComp.mainBoard?.getComponent(BoardNode)?.spliceScrew(screwNode);
            this.destroyScrew(screwNode);
            this.checkShowScrewCount();

            bestBox.addScrewNum();
            this.markPartRemoved(bestBox.colorId, sComp.partIndex);
            this.showTouchEffect(startWorld);

            const willFull = bestBox.checkWillFull();
            let preNextColor = -1;
            if (willFull && this._shengYuBoxCount > 0) {
                const savedColor = bestBox.colorId;
                bestBox.colorId = -1;
                preNextColor = this.getNextBoxColor();
                bestBox.colorId = savedColor;
                bestBox.nextIndex = preNextColor;
                if (preNextColor > 0) {
                    this._shengYuBoxCount--;
                    this.refreshScrewColorMap(preNextColor);
                }
            }

            const boxRef = bestBox;
            const colorId = sComp.colorId;
            this.playScrewFly(colorId, startWorld, targetSlot, () => {
                AudioManager.ins.play(AudioClips.SCREW_IN);
                targetSlot.active = true;
                if (willFull || (boxRef.checkFull() && boxRef.dataAfterAni === null)) {
                    boxRef.nextIndex = -1;
                    this._compNum++;
                    this._events?.onCoinsChanged();
                    this.showFlyGold(boxRef.node);
                    AudioManager.ins.play(AudioClips.BOX_FULL);
                    this.updateProgress();
                    if (preNextColor > 0) {
                        this._shengYuBoxCount++;
                    }
                    this.onBoxRefresh(boxRef, preNextColor, false);
                }
            });
            return true;
        }

        if (onlyBox) return false;

        // 2. Otherwise send to HoldingTray
        if (!this._trayComp.isActive()) {
            AudioManager.ins.play(AudioClips.SCREW_EMPTY);
            return false;
        }
        const traySlot = this._trayComp.getScrewCurrent();
        if (!traySlot) return false;

        const startWorld = screwNode.getComponent(UITransform)!.convertToWorldSpaceAR(Vec3.ZERO);
        sComp.mainBoard?.getComponent(BoardNode)?.spliceScrew(screwNode);
        this.destroyScrew(screwNode);
        this.checkShowScrewCount();

        this._trayComp.pushScrew(sComp.colorId);
        this.showTouchEffect(startWorld);

        const colorId = sComp.colorId;
        const partIdx = sComp.partIndex;
        if (this._trayComp.checkNearFull() === 0) {
            this._inputBlocked = true;
        }

        this.playScrewFly(colorId, startWorld, traySlot, () => {
            this._trayComp!.addScrew(colorId, traySlot, partIdx);
            AudioManager.ins.play(AudioClips.SCREW_OUT);

            let matchedAny = false;
            let pendingBoxMatch = false;
            const trayColors = this._trayComp!.getScrewColors();

            for (const bNode of this._rootBoxes!.children) {
                const box = bNode.getComponent(TargetBox);
                if (!box || box.isLock() || !box.node.active) continue;
                if (box.dataAfterAni) {
                    if (box.dataAfterAni[1].length < 3 && trayColors.includes(box.dataAfterAni[0])) {
                        pendingBoxMatch = true;
                    }
                } else if (box.screwNum < 3 && box.colorId === colorId) {
                    matchedAny = true;
                    this.onTargetToBox(box);
                }
            }

            this._inputBlocked = false;
            if (!matchedAny && !pendingBoxMatch && this._trayComp!.checkFull()) {
                this.triggerLoseFull();
            }
        });

        return true;
    }

    private onTargetToBox(box: TargetBox): void {
        if (!this._trayComp) return;
        const trayScrews = this._trayComp.getScrews();
        for (const sNode of trayScrews) {
            const parts = sNode.name.split('_');
            const cId = Number(parts[0]);
            const pIdx = Number(parts[1] || 0);
            if (box.colorId === cId && box.screwNum < box.screwNumMax) {
                const slot = box.getScrewCurrent();
                if (!slot) break;

                this._inputBlocked = false;
                const startWorld = sNode.getComponent(UITransform)!.convertToWorldSpaceAR(Vec3.ZERO);
                this._trayComp.clearOne(sNode);
                box.addScrewNum();
                this.markPartRemoved(box.colorId, pIdx);

                this.playScrewFly(cId, startWorld, slot, () => {
                    AudioManager.ins.play(AudioClips.SCREW_IN);
                    slot.active = true;
                    if (box.checkFull()) {
                        this._compNum++;
                        this._events?.onCoinsChanged();
                        this.showFlyGold(box.node);
                        AudioManager.ins.play(AudioClips.BOX_FULL);
                        this.updateProgress();
                        this.onBoxRefresh(box, -1, false);
                    }
                });
            }
        }
    }

    private onBoxRefresh(box: TargetBox, preColor: number, isUnlockAction: boolean): void {
        if (this._shengYuBoxCount > 0) {
            this._shengYuBoxCount--;
            let nextColor = preColor;
            if (nextColor <= 0) {
                nextColor = this.getNextBoxColor();
                if (nextColor > 0) {
                    this.refreshScrewColorMap(nextColor);
                }
            }
            box.colorId = nextColor;
            const buffered = this.takeFromRefreshArr(nextColor, 3);
            box.dataAfterAni = [nextColor, buffered];

            const applyNewBox = () => {
                box.unlock();
                box.setScrewNum(buffered.length);
                for (const item of buffered) {
                    this.markPartRemoved(item[0], item[1]);
                }
                box.refresh(nextColor);
                box.dataAfterAni = null;
                this.layoutBoxes();
                this.onTargetToBox(box);

                if (box.screwNum < box.screwNumMax) {
                    const extra = this.takeFromRefreshArr(box.colorId, box.screwNumMax - box.screwNum);
                    for (const item of extra) {
                        const slot = box.getScrewCurrent();
                        if (slot) slot.active = true;
                        box.addScrewNum();
                        this.markPartRemoved(item[0], item[1]);
                    }
                }
                if (box.checkFull()) {
                    this._compNum++;
                    this._events?.onCoinsChanged();
                    this.showFlyGold(box.node);
                    AudioManager.ins.play(AudioClips.BOX_FULL);
                    this.updateProgress();
                    this.onBoxRefresh(box, -1, false);
                } else {
                    this.checkFailAfterBox();
                }
            };

            if (isUnlockAction) {
                applyNewBox();
                return;
            }

            const origPos = box.node.position.clone();
            const siblingIdx = box.node.getSiblingIndex();
            const slideNode = this._boxInLayer?.children[siblingIdx] || null;

            box.playCoverAni();

            if (slideNode) {
                const slideSp = slideNode.getComponent(Sprite);
                const nextSf = ThemeManager.ins.getBoxSprite(nextColor);
                if (slideSp && nextSf) {
                    slideSp.sizeMode = Sprite.SizeMode.CUSTOM;
                    slideSp.spriteFrame = nextSf;
                    slideSp.color = Color.WHITE.clone();
                }
                slideNode.setPosition(-750, origPos.y, 0);
                slideNode.active = true;
                const slideDur = Math.max(0.5, (origPos.x - -750) / 800);
                tween(slideNode)
                    .stop()
                    .delay(0.45)
                    .to(slideDur, { position: new Vec3(origPos.x, origPos.y, 0) }, { easing: 'cubicOut' })
                    .call(() => {
                        slideNode.active = false;
                        box.node.setPosition(origPos);
                        box.node.setScale(slideNode.scale);
                        box.node.active = true;
                        applyNewBox();
                    })
                    .start();
            } else {
                this.scheduleOnce(() => {
                    box.node.setPosition(origPos);
                    box.node.active = true;
                    applyNewBox();
                }, 0.7);
            }
        } else {
            box.colorId = -1;
            box.playCoverAni(() => {
                box.resetAngle();
                box.unlock();
                box.node.active = false;
                if (!this._isOver && this.checkAllBoxesClear()) {
                    this._isOver = true;
                    DataManager.ins.status = GameStatus.WIN;
                    AudioManager.ins.play(AudioClips.GAME_WIN);
                    MonetizationManager.ins.triggerHaptic('success');
                    const reward = DataManager.ins.recordWin(DataManager.ins.level);
                    MonetizationManager.ins.trackEvent('level_win', {
                        bolts: reward.bolts,
                        milestoneProp: reward.milestoneProp || 'none',
                    });
                    this._events?.onCoinsChanged();
                    this._events?.onWin(this._totalScrewCount, reward.milestoneProp);
                }
            });
        }
    }

    private checkFailAfterBox(): void {
        if (!this._trayComp || !this._rootBoxes) return;
        const trayColors = this._trayComp.getScrewColors();
        let canAccept = false;
        for (const bNode of this._rootBoxes.children) {
            const box = bNode.getComponent(TargetBox);
            if (!box || box.isLock() || !box.node.active) continue;
            if (box.dataAfterAni && box.dataAfterAni[1].length < 3 && trayColors.includes(box.dataAfterAni[0])) {
                canAccept = true;
            }
            if (!box.dataAfterAni && box.screwNum < 3 && trayColors.includes(box.colorId)) {
                canAccept = true;
            }
        }
        if (!canAccept && this._trayComp.checkFull()) {
            this.triggerLoseFull();
        }
    }

    private triggerLoseFull(): void {
        if (this._isOver) return;
        DataManager.ins.status = GameStatus.LOSE;
        AudioManager.ins.play(AudioClips.GAME_LOSE);
        MonetizationManager.ins.triggerHaptic('warning');
        this._events?.onLoseFull();
    }

    private checkAllBoxesClear(): boolean {
        if (!this._rootBoxes) return false;
        let activeCount = 0;
        for (const bNode of this._rootBoxes.children) {
            const box = bNode.getComponent(TargetBox);
            if (box && box.isActive()) activeCount++;
        }
        return activeCount <= 0 && this._compNum >= this._boxNum;
    }

    private destroyScrew(screwNode: Node): void {
        const sComp = screwNode.getComponent(ScrewNode);
        if (sComp && sComp.joint && sComp.joint.isValid) {
            sComp.joint.destroy();
            sComp.joint = null;
        }
        const idx = this._screws.indexOf(screwNode);
        if (idx >= 0) {
            this._screws.splice(idx, 1);
        }
        screwNode.destroy();
    }

    private onBoardDestroy(boardNode: Node): void {
        if (ThemeManager.ins.activeConfig.useCrumbParticles) {
            const bUi = boardNode.getComponent(UITransform);
            if (bUi) {
                this.spawnCookieCrumbs(bUi.convertToWorldSpaceAR(Vec3.ZERO));
            }
        }
        MonetizationManager.ins.triggerHaptic('medium');
        const idx = this._boards.indexOf(boardNode);
        if (idx >= 0) {
            this._boards.splice(idx, 1);
        }
        const layerNode = boardNode.parent;
        boardNode.removeFromParent();
        boardNode.destroy();

        if (layerNode && layerNode.children.length === 0) {
            if (this._showByScrewCountNum > 0) {
                this._showByScrewCountNum--;
            } else {
                this.showNextLayer();
            }
        }
    }

    private checkShowScrewCount(): void {
        let visibleCount = 0;
        for (const sNode of this._screws) {
            const op = sNode.parent?.getComponent(UIOpacity);
            if (!op || op.opacity > 0) visibleCount++;
        }
        if (visibleCount < this._totalScrewCount * 0.1 && this._curShowLayerIndex > 0) {
            this.showNextLayer();
            this._showByScrewCountNum++;
        }
    }

    private showNextLayer(): void {
        if (!this._rootBoards) return;
        this._curShowLayerIndex--;

        if (this._curShowLayerIndex >= 0) {
            const layerNode = this._rootBoards.children[this._curShowLayerIndex];
            const groupBit = this.getLayerGroupBit(this._curShowGroupSlot++);
            for (const bNode of layerNode.children) {
                bNode.active = true;
                const rb = bNode.getComponent(RigidBody2D);
                const poly = bNode.getComponent(PolygonCollider2D);
                const bComp = bNode.getComponent(BoardNode);
                if (rb) rb.group = groupBit;
                if (poly) {
                    poly.group = groupBit;
                    poly.apply();
                }
                const holesNode = bNode.getChildByName('hoesNode');
                const objectsNode = bNode.getChildByName('objectsNode');
                if (holesNode && objectsNode && bComp) {
                    this.addBoardScrews(bNode, holesNode, objectsNode, groupBit, bComp);
                }
                const op = bNode.getComponent(UIOpacity);
                if (op) tween(op).to(0.6, { opacity: 255 }).start();
            }
        }

        const revealIdx = this._curShowLayerIndex + this._maxLayerNum - this._maxScrewNum;
        if (revealIdx >= 0 && revealIdx < this._rootBoards.children.length) {
            const layerNode = this._rootBoards.children[revealIdx];
            for (const bNode of layerNode.children) {
                const bComp = bNode.getComponent(BoardNode);
                if (!bComp) continue;
                bComp.notActive = false;

                const frameSp = bNode.getChildByName('frame')?.getComponent(Sprite) || bNode.getComponent(Sprite);
                const shSp = bNode.getChildByName('board_shadow')?.getComponent(Sprite);
                if (shSp) shSp.color = new Color(84, 36, 18, 82);
                const innerNode = bNode.getChildByName('board');
                const innerSp = innerNode?.getComponent(Sprite);
                const innerOp = innerNode?.getComponent(UIOpacity);
                const holesOp = bNode.getChildByName('hoesNode')?.getComponent(UIOpacity);
                const objOp = bNode.getChildByName('objectsNode')?.getComponent(UIOpacity);

                if (frameSp) {
                    frameSp.grayscale = false;
                    frameSp.color = ThemeManager.ins.getBoardFrameColor();
                }
                if (innerSp) {
                    innerSp.grayscale = false;
                    innerSp.color = new Color().fromHEX(this._allColors[bComp.rootBoardsIndex % this._allColors.length]);
                }
                if (innerOp) tween(innerOp).to(0.4, { opacity: 250 }).start();
                if (holesOp) tween(holesOp).to(0.4, { opacity: 255 }).start();
                if (objOp) tween(objOp).to(0.4, { opacity: 255 }).start();
            }
        }
    }

    private playScrewFly(colorId: number, startWorld: Vec3, targetNode: Node, onDone: () => void): void {
        if (!this._fxLayer) {
            onDone();
            return;
        }
        const fxUi = this._fxLayer.getComponent(UITransform)!;
        const startLocal = fxUi.convertToNodeSpaceAR(startWorld);
        const endWorld = targetNode.getComponent(UITransform)!.convertToWorldSpaceAR(Vec3.ZERO);
        const endLocal = fxUi.convertToNodeSpaceAR(endWorld);

        const mover = new Node('screw_fly_3d');
        mover.setParent(this._fxLayer);
        mover.setPosition(startLocal);

        const shaftNode = new Node('shaft');
        shaftNode.setParent(mover);
        const shUi = shaftNode.addComponent(UITransform);
        shUi.setContentSize(26, 54);
        shUi.setAnchorPoint(0.5, 1.0);
        shaftNode.setPosition(0, 4, 0);
        shaftNode.setScale(1, 0.05, 1);
        const shSp = shaftNode.addComponent(Sprite);
        shSp.sizeMode = Sprite.SizeMode.CUSTOM;
        const shaftSf = ThemeManager.ins.getScrewShaftSprite();
        const rawShaftCol = new Color().fromHEX(SCREW_FALLBACK_COLORS[colorId] || '#ffffff');
        if (shaftSf) {
            shSp.spriteFrame = shaftSf;
            shSp.color = new Color(
                Math.round(rawShaftCol.r * 0.62 + 255 * 0.38),
                Math.round(rawShaftCol.g * 0.62 + 255 * 0.38),
                Math.round(rawShaftCol.b * 0.62 + 255 * 0.38),
                255,
            );
        } else {
            shSp.color = rawShaftCol;
        }

        const headNode = new Node('head');
        headNode.setParent(mover);
        const hUi = headNode.addComponent(UITransform);
        hUi.setContentSize(60, 60);
        const hSp = headNode.addComponent(Sprite);
        hSp.sizeMode = Sprite.SizeMode.CUSTOM;
        const sf = ThemeManager.ins.getScrewSprite(colorId);
        if (sf) hSp.spriteFrame = sf;
        else hSp.color = new Color().fromHEX(SCREW_FALLBACK_COLORS[colorId] || '#ffffff');

        this.spawnCandySparkles(startLocal);

        MonetizationManager.ins.triggerHaptic('light');
        if (ThemeManager.ins.activeConfig.useGummyBounce) {
            tween(headNode)
                .to(0.06, { scale: new Vec3(1.28, 0.78, 1) }, { easing: 'quadOut' })
                .to(0.08, { scale: new Vec3(0.88, 1.22, 1) }, { easing: 'quadOut' })
                .to(0.07, { scale: Vec3.ONE }, { easing: 'sineOut' })
                .start();
        }

        const liftPos = new Vec3(startLocal.x, startLocal.y + 38, 0);
        const hoverEnd = new Vec3(endLocal.x, endLocal.y + 34, 0);
        const dist = Vec3.distance(liftPos, hoverEnd);
        const flyDur = Math.max(0.18, Math.min(0.32, dist / 2200));
        const ctrlX = (liftPos.x + hoverEnd.x) * 0.5 + (liftPos.x < hoverEnd.x ? -40 : 40);
        const ctrlY = Math.max(liftPos.y, hoverEnd.y) + 68;

        tween(shaftNode)
            .to(0.15, { scale: new Vec3(1, 1.0, 1) }, { easing: 'quadOut' })
            .start();
        tween(headNode)
            .to(0.15, { angle: 360 }, { easing: 'quadOut' })
            .start();
        tween(mover)
            .to(0.15, { position: liftPos, scale: new Vec3(1.24, 1.24, 1) }, { easing: 'quadOut' })
            .call(() => {
                const arc = { t: 0 };
                const fDur = Math.max(0.15, Math.min(0.24, flyDur));
                tween(headNode).to(fDur, { angle: 540 }).start();
                tween(arc)
                    .to(fDur, { t: 1 }, {
                        easing: 'sineInOut',
                        onUpdate: () => {
                            if (!mover.isValid) return;
                            const t = arc.t;
                            const inv = 1 - t;
                            const bx = inv * inv * liftPos.x + 2 * inv * t * ctrlX + t * t * hoverEnd.x;
                            const by = inv * inv * liftPos.y + 2 * inv * t * ctrlY + t * t * hoverEnd.y;
                            mover.setPosition(bx, by, 0);
                            const sc = 1.24 - 0.14 * t + 0.12 * Math.sin(t * Math.PI);
                            mover.setScale(sc, sc, 1);
                        },
                    })
                    .call(() => {
                        if (!mover.isValid) {
                            onDone();
                            return;
                        }
                        tween(shaftNode)
                            .to(0.12, { scale: new Vec3(1, 0.04, 1) }, { easing: 'quadIn' })
                            .start();
                        tween(headNode)
                            .to(0.12, { angle: 180 }, { easing: 'quadIn' })
                            .start();
                        tween(mover)
                            .to(0.12, { position: endLocal, scale: new Vec3(0.96, 0.96, 1) }, { easing: 'quadIn' })
                            .call(() => {
                                if (mover.isValid) mover.destroy();
                                onDone();
                            })
                            .start();
                    })
                    .start();
            })
            .start();
    }

    private showFlyGold(fromBoxNode: Node): void {
        if (!this._fxLayer) return;
        const collectNode = this._events?.getCollectBoxNode ? this._events.getCollectBoxNode() : null;
        if (!collectNode) return;
        const fxUi = this._fxLayer.getComponent(UITransform);
        const fromUi = fromBoxNode.getComponent(UITransform);
        const toUi = collectNode.getComponent(UITransform);
        if (!fxUi || !fromUi || !toUi) return;

        const startLocal = fxUi.convertToNodeSpaceAR(fromUi.convertToWorldSpaceAR(Vec3.ZERO));
        const endLocal = fxUi.convertToNodeSpaceAR(toUi.convertToWorldSpaceAR(Vec3.ZERO));
        const goldSf = ThemeManager.ins.getFlyGoldSprite() || ThemeManager.ins.getScrewSprite(1);

        for (let i = 0; i < 3; i++) {
            const item = new Node(`flyGold_${i}`);
            item.setParent(this._fxLayer);
            item.setPosition(startLocal);
            const iUi = item.addComponent(UITransform);
            iUi.setContentSize(41, 50);
            const sp = item.addComponent(Sprite);
            sp.sizeMode = Sprite.SizeMode.CUSTOM;
            if (goldSf) sp.spriteFrame = goldSf;

            const ctrlX = (startLocal.x + endLocal.x) * 0.5 + (Math.random() * 80 - 40);
            const ctrlY = (startLocal.y + endLocal.y) * 0.5 - (100 + Math.random() * 50);
            const spinDir = i % 2 === 0 ? 360 : -360;
            const isFirst = i === 0;
            const state = { t: 0 };

            tween(state)
                .delay(i * 0.1)
                .to(0.65, { t: 1 }, {
                    onUpdate: () => {
                        if (!item.isValid) return;
                        const t = state.t;
                        const inv = 1 - t;
                        const x = inv * inv * startLocal.x + 2 * inv * t * ctrlX + t * t * endLocal.x;
                        const y = inv * inv * startLocal.y + 2 * inv * t * ctrlY + t * t * endLocal.y;
                        item.setPosition(x, y, 0);
                        item.angle = spinDir * t;
                    },
                })
                .call(() => {
                    if (isFirst) {
                        AudioManager.ins.play(AudioClips.GET_GOLD);
                        tween(collectNode)
                            .to(0.08, { scale: new Vec3(1.16, 0.88, 1) })
                            .to(0.1, { scale: new Vec3(0.95, 1.06, 1) })
                            .to(0.08, { scale: Vec3.ONE })
                            .start();
                    }
                    if (item.isValid) item.destroy();
                })
                .start();
        }
    }

    private showTouchEffect(worldPos: Vec3): void {
        if (!this._fxLayer) return;
        const fxUi = this._fxLayer.getComponent(UITransform);
        if (!fxUi) return;
        const local = fxUi.convertToNodeSpaceAR(worldPos);

        const ringSf = ThemeManager.ins.getFxSprite('fx_ring');
        if (!ringSf) return;

        const ring = new Node('touch_ring');
        ring.setParent(this._fxLayer);
        ring.setPosition(local);
        ring.setScale(0.35, 0.35, 1);
        ring.addComponent(UITransform).setContentSize(76, 76);
        const rsp = ring.addComponent(Sprite);
        rsp.sizeMode = Sprite.SizeMode.CUSTOM;
        rsp.spriteFrame = ringSf;
        rsp.color = new Color(255, 224, 130, 240);
        const rop = ring.addComponent(UIOpacity);
        rop.opacity = 245;

        tween(ring)
            .to(0.26, { scale: new Vec3(1.55, 1.55, 1) }, { easing: 'quadOut' })
            .call(() => {
                if (ring.isValid) ring.destroy();
            })
            .start();
        tween(rop).to(0.26, { opacity: 0 }, { easing: 'quadIn' }).start();
    }

    // ==================== Skills & Revive ====================

    public useSkill(skill: SkillType): void {
        if (DataManager.ins.status !== GameStatus.RUNNING || this._isOver) return;

        if (skill === SkillType.UNLOCK_BOX) {
            this.unlockNextBox();
            return;
        }

        if (skill === SkillType.SMASH_BOARD && DataManager.ins.isSkill && DataManager.ins.skillIndex === SkillType.SMASH_BOARD) {
            this.cancelSmashMode();
            return;
        }

        if (skill === SkillType.UNLOCK_SLOT && !this._trayComp?.canUnlockSlot()) {
            this._events?.onToast('All holding slots are unlocked!');
            return;
        }
        if (skill === SkillType.CLEAR_TRAY && (!this._trayComp || this._trayComp.getScrews().length === 0)) {
            this._events?.onToast('Holding tray is empty');
            return;
        }

        if (skill === SkillType.SMASH_BOARD) {
            if (DataManager.ins.getSkillCount(skill) > 0) {
                this._smashGrantedByAd = false;
                DataManager.ins.isSkill = true;
                DataManager.ins.skillIndex = SkillType.SMASH_BOARD;
                this._events?.onSmashModeChanged(true);
            } else {
                MonetizationManager.ins.showRewardedAd('skill_refill', () => {
                    this._smashGrantedByAd = true;
                    DataManager.ins.isSkill = true;
                    DataManager.ins.skillIndex = SkillType.SMASH_BOARD;
                    this._events?.onSmashModeChanged(true);
                });
            }
            return;
        }

        const execute = () => {
            if (skill === SkillType.UNLOCK_SLOT) {
                const newSlot = this._trayComp?.unlockOneSlot();
                if (!newSlot) return;
                AudioManager.ins.play(AudioClips.SKILL_UNLOCK);
                newSlot.setScale(Vec3.ZERO);
                tween(newSlot).to(0.22, { scale: Vec3.ONE }, { easing: 'backOut' }).start();
                this._events?.onToast('+1 Holding Slot unlocked!');
            } else if (skill === SkillType.CLEAR_TRAY) {
                if (!this._trayComp) return;
                const screws = this._trayComp.getScrews();
                if (screws.length === 0) return;
                AudioManager.ins.play(AudioClips.SKILL_CLEAR);
                this._trayComp.clearAllPending();
                for (const sNode of screws) {
                    const parts = sNode.name.split('_');
                    this._screwRefreshArr.push([Number(parts[0]), Number(parts[1] || 0)]);
                    tween(sNode)
                        .to(0.2, { scale: Vec3.ZERO })
                        .call(() => this._trayComp!.resetSingleTarget(sNode))
                        .start();
                }
                this._events?.onToast('Holding tray cleared!');
            }
            this._events?.onCoinsChanged();
        };

        if (DataManager.ins.getSkillCount(skill) > 0) {
            DataManager.ins.consumeSkill(skill);
            execute();
        } else {
            MonetizationManager.ins.showRewardedAd('skill_refill', execute);
        }
    }

    public cancelSmashMode(): void {
        if (!DataManager.ins.isSkill) return;
        DataManager.ins.isSkill = false;
        DataManager.ins.skillIndex = -1;
        this._smashGrantedByAd = false;
        this._events?.onSmashModeChanged(false);
    }

    public onBoxLockClick(box: TargetBox): void {
        if (DataManager.ins.status !== GameStatus.RUNNING || this._isOver) return;
        if (!box.isLock()) return;
        MonetizationManager.ins.showRewardedAd('unlock_box', () => {
            if (!box.isLock()) return;
            AudioManager.ins.play(AudioClips.SKILL_UNLOCK);
            this.onBoxRefresh(box, -1, true);
            this._events?.onCoinsChanged();
            this._events?.onToast('Extra box unlocked!');
        });
    }

    public unlockNextBox(): void {
        if (!this._rootBoxes) return;
        for (const bNode of this._rootBoxes.children) {
            const box = bNode.getComponent(TargetBox);
            if (box && box.node.active && box.isLock()) {
                this.onBoxLockClick(box);
                return;
            }
        }
        this._events?.onToast('All boxes are unlocked!');
    }

    public revive(): void {
        if (!this._trayComp) return;
        DataManager.ins.status = GameStatus.RUNNING;
        this._isOver = false;
        this._inputBlocked = false;
        const screws = this._trayComp.getScrews();
        if (screws.length > 0) {
            AudioManager.ins.play(AudioClips.SKILL_CLEAR);
            this._trayComp.clearAllPending();
            for (const sNode of screws) {
                const parts = sNode.name.split('_');
                this._screwRefreshArr.push([Number(parts[0]), Number(parts[1] || 0)]);
                this._trayComp.resetSingleTarget(sNode);
            }
        }
    }

    public autoStep(): string {
        if (DataManager.ins.status !== GameStatus.RUNNING || this._isOver || this._inputBlocked) {
            return 'wait';
        }
        if (!this._rootBoxes || !this._trayComp) return 'wait';

        const activeBoxes: TargetBox[] = [];
        for (const bNode of this._rootBoxes.children) {
            const box = bNode.getComponent(TargetBox);
            if (box && box.isActive() && !box.checkWillFull()) {
                activeBoxes.push(box);
            }
        }
        activeBoxes.sort((a, b) => b.screwNum - a.screwNum);

        const movable: { node: Node; color: number; worldPos: Vec2; boardScrews: number }[] = [];
        for (let i = 0; i < this._screws.length; i++) {
            const sNode = this._screws[i];
            if (!sNode || !sNode.isValid) continue;
            const parentOp = sNode.parent?.getComponent(UIOpacity);
            if (parentOp && parentOp.opacity <= 0) continue;
            const sComp = sNode.getComponent(ScrewNode);
            if (!sComp || !sComp.mainBoard) continue;
            const bComp = sComp.mainBoard.getComponent(BoardNode);
            if (!bComp || !bComp.isReady || bComp.notActive) continue;
            if (!this.canScrewMove(sNode)) continue;
            const ui = sNode.getComponent(UITransform);
            if (!ui) continue;
            const w3 = ui.convertToWorldSpaceAR(Vec3.ZERO);
            movable.push({
                node: sNode,
                color: sComp.colorId,
                worldPos: new Vec2(w3.x, w3.y),
                boardScrews: bComp.getScrews().length,
            });
        }

        if (movable.length === 0) return 'none';

        for (const box of activeBoxes) {
            const matches = movable.filter((m) => m.color === box.colorId);
            if (matches.length > 0) {
                matches.sort((a, b) => a.boardScrews - b.boardScrews);
                this.handleTap(matches[0].worldPos);
                return 'box';
            }
        }

        if (this._trayComp.isActive()) {
            movable.sort((a, b) => a.boardScrews - b.boardScrews);
            this.handleTap(movable[0].worldPos);
            return 'tray';
        }

        return 'none';
    }

    public getBestLegalScrewNormalized(): { nx: number; ny: number; reason: 'box' | 'tray' } | null {
        if (DataManager.ins.status !== GameStatus.RUNNING || this._isOver || this._inputBlocked) {
            return null;
        }
        if (!this._rootBoxes || !this._trayComp) return null;

        const rootUi = this.node.getComponent(UITransform);
        if (!rootUi || rootUi.width <= 0 || rootUi.height <= 0) return null;

        const activeBoxes: TargetBox[] = [];
        for (const bNode of this._rootBoxes.children) {
            const box = bNode.getComponent(TargetBox);
            if (box && box.isActive() && !box.checkWillFull()) {
                activeBoxes.push(box);
            }
        }
        activeBoxes.sort((a, b) => b.screwNum - a.screwNum);

        const movable: { node: Node; color: number; nx: number; ny: number; boardScrews: number }[] = [];
        for (let i = 0; i < this._screws.length; i++) {
            const sNode = this._screws[i];
            if (!sNode || !sNode.isValid) continue;
            const parentOp = sNode.parent?.getComponent(UIOpacity);
            if (parentOp && parentOp.opacity <= 0) continue;
            const sComp = sNode.getComponent(ScrewNode);
            if (!sComp || !sComp.mainBoard) continue;
            const bComp = sComp.mainBoard.getComponent(BoardNode);
            if (!bComp || !bComp.isReady || bComp.notActive) continue;
            if (!this.canScrewMove(sNode)) continue;
            const sUi = sNode.getComponent(UITransform);
            if (!sUi) continue;
            const worldPos = sUi.convertToWorldSpaceAR(Vec3.ZERO);
            const localInRoot = rootUi.convertToNodeSpaceAR(worldPos);
            const nx = (localInRoot.x + rootUi.width * rootUi.anchorX) / rootUi.width;
            const ny = (localInRoot.y + rootUi.height * rootUi.anchorY) / rootUi.height;
            if (nx < 0.02 || nx > 0.98 || ny < 0.05 || ny > 0.95) continue;
            movable.push({
                node: sNode,
                color: sComp.colorId,
                nx,
                ny,
                boardScrews: bComp.getScrews().length,
            });
        }

        if (movable.length === 0) return null;

        for (const box of activeBoxes) {
            const matches = movable.filter((m) => m.color === box.colorId);
            if (matches.length > 0) {
                matches.sort((a, b) => a.boardScrews - b.boardScrews);
                return { nx: matches[0].nx, ny: matches[0].ny, reason: 'box' };
            }
        }

        if (this._trayComp.isActive()) {
            movable.sort((a, b) => a.boardScrews - b.boardScrews);
            return { nx: movable[0].nx, ny: movable[0].ny, reason: 'tray' };
        }

        return null;
    }

    public getLockedBoxTargetNormalized(boxIndex?: number): { nx: number; ny: number; w: number; h: number } | null {
        if (!this._rootBoxes || !this._rootBoxes.activeInHierarchy) return null;
        const rootUi = this.node.getComponent(UITransform);
        if (!rootUi || rootUi.width <= 0 || rootUi.height <= 0) return null;

        for (let i = 0; i < this._rootBoxes.children.length; i++) {
            if (typeof boxIndex === 'number' && i !== boxIndex) continue;
            const bNode = this._rootBoxes.children[i];
            const box = bNode.getComponent(TargetBox);
            if (!box || !bNode.activeInHierarchy || !box.isLock()) continue;
            const bUi = bNode.getComponent(UITransform);
            if (!bUi) continue;
            const worldPos = bUi.convertToWorldSpaceAR(Vec3.ZERO);
            const localInRoot = rootUi.convertToNodeSpaceAR(worldPos);
            const nx = (localInRoot.x + rootUi.width * rootUi.anchorX) / rootUi.width;
            const ny = (localInRoot.y + rootUi.height * rootUi.anchorY) / rootUi.height;
            return {
                nx,
                ny,
                w: (bUi.width * bNode.worldScale.x) / rootUi.width,
                h: (bUi.height * bNode.worldScale.y) / rootUi.height,
            };
        }
        return null;
    }

    public getDebugState(): Record<string, unknown> {
        return {
            level: DataManager.ins.level,
            status: DataManager.ins.status,
            progress: Math.round(DataManager.ins.levelProgress * 100),
            compBoxes: this._compNum,
            totalBoxes: this._boxNum,
            remainingScrews: this._screws.length,
            remainingBoards: this._boards.length,
            trayEmpty: this._trayComp ? this._trayComp.checkNearFull() : 0,
            trayFull: this._trayComp ? this._trayComp.checkFull() : false,
            canUnlockSlot: this._trayComp ? this._trayComp.canUnlockSlot() : false,
            isOver: this._isOver,
        };
    }

    // ==================== Helpers ====================

    private updateProgress(): void {
        const p = this._boxNum > 0 ? Math.min(1, this._compNum / this._boxNum) : 1;
        DataManager.ins.levelProgress = p;
        this._events?.onProgressChanged(p);
    }

    private markPartRemoved(colorId: number, partIndex: number): void {
        if (partIndex >= 0 && partIndex < this._screwArrCopy.length && this._screwArrCopy[partIndex][0] === colorId) {
            this._screwArrCopy[partIndex][0] = -1;
        }
    }

    private refreshScrewColorMap(colorId: number): void {
        if (this._screwColorMap.has(colorId)) {
            this._screwColorMap.set(colorId, Math.max(0, (this._screwColorMap.get(colorId) || 0) - 3));
        }
    }

    private takeFromRefreshArr(colorId: number, maxCount: number): [number, number][] {
        const res: [number, number][] = [];
        for (let i = this._screwRefreshArr.length - 1; i >= 0 && res.length < maxCount; i--) {
            if (this._screwRefreshArr[i][0] === colorId) {
                res.push(this._screwRefreshArr.splice(i, 1)[0]);
            }
        }
        return res;
    }

    private getActiveBoxColors(): number[] {
        const res: number[] = [];
        if (!this._rootBoxes) return res;
        for (const bNode of this._rootBoxes.children) {
            const box = bNode.getComponent(TargetBox);
            if (box && box.node.active && !box.isLock()) {
                if (box.nextIndex > 0) res.push(box.nextIndex);
                else if (box.colorId > 0) res.push(box.colorId);
            }
        }
        return res;
    }

    private getNextBoxColor(): number {
        const boxColors = this.getActiveBoxColors();
        const trayPairs = this._trayComp ? this._trayComp.getScrewColorsAndParts() : [];
        return selectNextBoxColor(
            boxColors,
            trayPairs,
            this._screwArrCopy,
            this._screwColorMap,
            this._boxRandomColorNum,
        );
    }

    public applySafeArea(topInset: number, bottomInset = 0): void {
        const insets = SafeAreaAdapter.getInsets();
        const extra = Math.max(0, Math.min(84, Math.round(topInset)));
        const bot = Math.max(0, Math.min(64, Math.round(bottomInset)));
        const vis = view.getVisibleSize();
        const screenW = Math.max(360, Math.round(vis.width) || 750);
        const screenH = Math.max(568, Math.round(vis.height) || 1334);
        const compact = screenH < 1200;
        const boxScale = compact ? 0.65 : 1;

        const rootUi = this.node.getComponent(UITransform);
        if (rootUi) {
            rootUi.setContentSize(screenW, screenH);
        }

        if (this._rootBoxes) {
            this._rootBoxes.setScale(boxScale, boxScale, 1);
            const rbW = this._rootBoxes.getComponent(Widget);
            if (rbW) {
                rbW.top = (compact ? 95 : 98) + extra;
                rbW.updateAlignment();
            }
        }
        if (this._boxInLayer) {
            this._boxInLayer.setScale(boxScale, boxScale, 1);
            const biW = this._boxInLayer.getComponent(Widget);
            if (biW) {
                biW.top = (compact ? 95 : 98) + extra;
                biW.updateAlignment();
            }
        }
        if (this._trayNode) {
            this._trayNode.setScale(boxScale, boxScale, 1);
            const trW = this._trayNode.getComponent(Widget);
            if (trW) {
                trW.top = (compact ? 234 : 304) + extra;
                trW.updateAlignment();
            }
        }

        const containerY = -45 - Math.round(extra * 0.45);
        if (this._boardsContainer) {
            this._boardsContainer.setPosition(0, containerY, 0);
        }

        const worldTop = screenH * 0.5 - (compact ? 300 : 380) - extra - 8;
        const worldBottom = -screenH * 0.5 + 160 + bot + 16;
        const halfSafeW = Math.max(240, screenW * 0.5 - Math.max(insets.left, insets.right) - 22);
        this._safeMinX = -halfSafeW;
        this._safeMaxX = halfSafeW;
        this._safeMinY = worldBottom - containerY;
        this._safeMaxY = Math.max(this._safeMinY + 120, worldTop - containerY);
    }

    public refreshThemeVisuals(): void {
        const palette = ThemeManager.ins.getBoardPalette();
        this._allColors = [...palette, ...palette, ...palette];
        const frameCol = ThemeManager.ins.getBoardFrameColor();

        for (const bNode of this._boards) {
            if (!bNode || !bNode.isValid) continue;
            const bComp = bNode.getComponent(BoardNode);
            if (!bComp || bComp.notActive) continue;
            const frameSp = bNode.getChildByName('frame')?.getComponent(Sprite) || bNode.getComponent(Sprite);
            const innerSp = bNode.getChildByName('board')?.getComponent(Sprite);
            if (frameSp) frameSp.color = frameCol.clone();
            if (innerSp) {
                innerSp.color = new Color().fromHEX(this._allColors[bComp.rootBoardsIndex % this._allColors.length]);
            }
        }
        for (const sNode of this._screws) {
            if (!sNode || !sNode.isValid) continue;
            sNode.getComponent(ScrewNode)?.applyThemeSprite();
        }
        if (this._rootBoxes) {
            for (const bNode of this._rootBoxes.children) {
                bNode.getComponent(TargetBox)?.refreshTheme();
            }
        }
        this._trayComp?.refreshTheme();
    }

    private spawnCandySparkles(localPos: Vec3): void {
        if (!this._fxLayer) return;
        const sparkleSf = ThemeManager.ins.getFxSprite('fx_sparkle');
        if (!sparkleSf) return;

        const offsets: [number, number, number][] = [
            [-28, 22, 28], [30, 26, 24], [-18, 44, 20], [22, -16, 22],
        ];
        for (let i = 0; i < offsets.length; i++) {
            const [ox, oy, sz] = offsets[i];
            const sp = new Node(`sparkle_${i}`);
            sp.setParent(this._fxLayer);
            sp.setPosition(localPos.x + ox * 0.4, localPos.y + oy * 0.4, 0);
            sp.setScale(0.2, 0.2, 1);
            sp.addComponent(UITransform).setContentSize(sz, sz);
            const sprite = sp.addComponent(Sprite);
            sprite.sizeMode = Sprite.SizeMode.CUSTOM;
            sprite.spriteFrame = sparkleSf;
            sprite.color = i % 2 === 0 ? new Color(255, 246, 168, 255) : Color.WHITE.clone();
            const op = sp.addComponent(UIOpacity);
            op.opacity = 255;

            tween(sp)
                .to(0.16, {
                    position: new Vec3(localPos.x + ox, localPos.y + oy + 18, 0),
                    scale: new Vec3(1.15, 1.15, 1),
                    angle: 45,
                }, { easing: 'quadOut' })
                .to(0.22, { scale: new Vec3(0.1, 0.1, 1), angle: 90 }, { easing: 'quadIn' })
                .call(() => {
                    if (sp.isValid) sp.destroy();
                })
                .start();
            tween(op).delay(0.16).to(0.22, { opacity: 0 }).start();
        }
    }

    private spawnCookieCrumbs(worldPos: Vec3): void {
        if (!this._fxLayer) return;
        const fxUi = this._fxLayer.getComponent(UITransform);
        if (!fxUi) return;
        const crumb0 = ThemeManager.ins.getFxSprite('fx_crumb_0');
        const sprinkle = ResManager.ins.getGameplaySprite('sprinkle') || LevelController.getProceduralSprinkleSprite();
        if (!crumb0 && !sprinkle) return;

        const local = fxUi.convertToNodeSpaceAR(worldPos);
        const startX = Math.max(-280, Math.min(280, local.x));
        const startY = Math.max(-460, Math.min(180, local.y + 120));
        const crumbColors = ['#e6a15c', '#f5c78e', '#FF78A5', '#FFD257', '#7CE08A', '#FFF9F0'];

        for (let i = 0; i < 12; i++) {
            const p = new Node(`crumb_${i}`);
            p.setParent(this._fxLayer);
            p.setPosition(startX + (Math.random() - 0.5) * 90, startY + (Math.random() - 0.5) * 40, 0);
            const sf = i % 3 === 0 ? (sprinkle || crumb0) : (crumb0 || sprinkle);
            const sz = 14 + Math.random() * 10;
            const aspect = (sf && sf.originalSize.width > 0 && sf.originalSize.height > 0)
                ? (sf.originalSize.height / sf.originalSize.width)
                : 1;
            p.addComponent(UITransform).setContentSize(sz, Math.max(6, sz * aspect));
            const sp = p.addComponent(Sprite);
            sp.sizeMode = Sprite.SizeMode.CUSTOM;
            if (sf) sp.spriteFrame = sf;
            sp.color = new Color().fromHEX(crumbColors[i % crumbColors.length]);
            const op = p.addComponent(UIOpacity);
            op.opacity = 240;

            const dx = (Math.random() - 0.5) * 210;
            const dy = 70 + Math.random() * 130;
            const dur = 0.42 + Math.random() * 0.25;
            tween(p)
                .to(dur, {
                    position: new Vec3(p.position.x + dx, p.position.y + dy - 160, 0),
                    angle: (Math.random() - 0.5) * 420,
                    scale: new Vec3(0.3, 0.3, 1),
                }, { easing: 'quadOut' })
                .call(() => {
                    if (p.isValid) p.destroy();
                })
                .start();
            tween(op).delay(dur * 0.45).to(dur * 0.55, { opacity: 0 }).start();
        }
    }
}
