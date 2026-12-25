import { GameData } from './GameData';
import {
    _decorator,
    BlockInputEvents,
    Color,
    Component,
    dynamicAtlasManager,
    Graphics,
    Layers,
    Node,
    PhysicsSystem2D,
    profiler,
    screen,
    Settings,
    settings,
    Sprite,
    sys,
    tween,
    UIOpacity,
    UITransform,
    view,
    Widget,
} from 'cc';
import { GameStatus, SkillType } from './core/GameTypes';
import { DataManager } from './core/DataManager';
import { AudioManager } from './core/AudioManager';
import { ResManager } from './core/ResManager';
import { MonetizationManager } from './core/MonetizationManager';
import { ThemeManager } from './core/ThemeManager';
import { LevelController } from './game/LevelController';
import { UIManager } from './ui/UIManager';
import { applySlicedFrame, UI_COLORS } from './ui/UIKit';
import { LifecycleGuard, SafeAreaAdapter, StudioSplash } from './shared';

const { ccclass } = _decorator;

@ccclass('GameApp')
export class GameApp extends Component {
    private _levelCtrl: LevelController | null = null;
    private _uiMgr: UIManager | null = null;
    private _topPanelNode: Node | null = null;
    private _topFrameSprite: Sprite | null = null;
    private _topDeckSlicedSf: ReturnType<typeof ThemeManager.ins.getTopFrameSprite> = null;
    private _isStartingLevel = false;
    private _startBlockerNode: Node | null = null;
    private _onResizeBound = () => this.handleViewportChange();

    protected async start(): Promise<void> {
        GameData.start();
        if (typeof dynamicAtlasManager !== 'undefined' && dynamicAtlasManager) {
            dynamicAtlasManager.enabled = false;
        }
        if (typeof profiler !== 'undefined' && profiler && typeof profiler.hideStats === 'function') {
            profiler.hideStats();
        }
        LifecycleGuard.init();

        DataManager.ins.load();
        AudioManager.ins.init(this.node);
        MonetizationManager.ins.requestPrivacyConsent();

        const rawSplashTime = settings?.querySettings?.(Settings.Category.SPLASH_SCREEN, 'totalTime');
        const splashTotalTime = Number(rawSplashTime ?? 0) || 0;
        const hasBuiltInSplash = splashTotalTime > 0 || sys.os === sys.OS.IOS;
        const backdropColor = new Color().fromHEX(UI_COLORS.CREAM_BACKDROP);
        const preloadTask = async () => {
            await Promise.all([
                ResManager.ins.loadCoreAssets(),
                AudioManager.ins.loadAll(),
            ]);
        };

        let bootCover: { node: Node; opacity: UIOpacity } | null = null;
        if (hasBuiltInSplash) {
            // Engine/native LaunchScreen already displayed NORTHEND GAMES; preload silently behind matching #FFF5F7 cover.
            bootCover = this.createBootCover(backdropColor);
            await preloadTask();
        } else {
            await StudioSplash.play({
                theme: 'light',
                region: 'auto',
                bgColor: backdropColor,
                preloadTask,
            });
        }

        const vis = view.getVisibleSize();
        const rootUi = this.node.getComponent(UITransform) || this.node.addComponent(UITransform);
        rootUi.setContentSize(vis.width || 750, vis.height || 1334);
        const rootW = this.node.getComponent(Widget) || this.node.addComponent(Widget);
        rootW.isAlignTop = rootW.isAlignBottom = rootW.isAlignLeft = rootW.isAlignRight = true;
        rootW.top = rootW.bottom = rootW.left = rootW.right = 0;
        rootW.updateAlignment();

        const insets = SafeAreaAdapter.getInsets();
        const topInset = Math.min(84, Math.round(insets.top));
        const bottomInset = Math.min(64, Math.round(insets.bottom));

        // 1. Royal Pâtisserie playfield background
        const bgNode = new Node('Backdrop');
        bgNode.setParent(this.node);
        bgNode.addComponent(UITransform).setContentSize(vis.width || 750, vis.height || 1334);
        const bgW = bgNode.addComponent(Widget);
        bgW.isAlignTop = bgW.isAlignBottom = bgW.isAlignLeft = bgW.isAlignRight = true;
        bgW.top = bgW.bottom = bgW.left = bgW.right = 0;
        const bgSp = bgNode.addComponent(Sprite);
        bgSp.sizeMode = Sprite.SizeMode.CUSTOM;
        const bgSf = ThemeManager.ins.getGameBgSprite();
        if (bgSf) {
            bgSp.spriteFrame = bgSf;
            bgSp.color = Color.WHITE.clone();
        } else {
            const dimmerSf = ResManager.ins.getUiSprite('ui_dimmer_2x2');
            if (dimmerSf) bgSp.spriteFrame = dimmerSf;
            bgSp.color = new Color().fromHEX('#FFF0E6');
        }

        // 2. Top scalloped pastry-tray HUD deck (9-slice + safe area expanded)
        const topPanel = new Node('root_bg');
        this._topPanelNode = topPanel;
        topPanel.setParent(this.node);
        topPanel.addComponent(UITransform).setContentSize(vis.width || 750, 420);
        const tpW = topPanel.addComponent(Widget);
        tpW.isAlignTop = true;
        tpW.isAlignLeft = true;
        tpW.isAlignRight = true;
        tpW.top = 0;
        tpW.left = 0;
        tpW.right = 0;
        const tpSp = topPanel.addComponent(Sprite);
        this._topFrameSprite = tpSp;
        this.layoutTopDeck(topInset);

        // 3. Stage / LevelController
        const stageNode = new Node('Stage');
        stageNode.setParent(this.node);
        this._levelCtrl = stageNode.addComponent(LevelController);
        this._levelCtrl.setupContainers({
            onProgressChanged: (p) => this._uiMgr?.setProgress(p),
            onWin: (totalScrews, milestoneProp) => this._uiMgr?.showWin(totalScrews, milestoneProp),
            onLoseFull: () => this._uiMgr?.showLose(),
            onToast: (m) => this._uiMgr?.showToast(m),
            onCoinsChanged: () => this._uiMgr?.refreshHeader(),
            onSmashModeChanged: (active) => this._uiMgr?.setSmashMode(active),
            getCollectBoxNode: () => this._uiMgr?.collectBoxNode || null,
        });
        this._levelCtrl.applySafeArea(topInset, bottomInset);

        // 4. Modular Sprite-Sheet UI
        const uiNode = new Node('UI');
        uiNode.setParent(this.node);
        this._uiMgr = uiNode.addComponent(UIManager);
        MonetizationManager.ins.setToastCallback((m) => this._uiMgr?.showToast(m));

        this._uiMgr.build({
            onStartGame: (lv) => {
                void this.startLevel(lv);
            },
            onRestart: () => {
                void this.startLevel(DataManager.ins.level);
            },
            onBackMenu: () => this.backToMenu(),
            onNextLevel: () => {
                if (this._isStartingLevel) return;
                DataManager.ins.advanceLevel();
                void this.startLevel(DataManager.ins.level);
            },
            onRevive: () => {
                this._levelCtrl?.revive();
            },
            onUseSkill: (skill: SkillType) => {
                this._levelCtrl?.useSkill(skill);
            },
            onCancelSmash: () => {
                this._levelCtrl?.cancelSmashMode();
            },
        });
        this._uiMgr.applySafeArea(topInset, bottomInset);

        screen.on('window-resize', this._onResizeBound, this);
        screen.on('orientation-change', this._onResizeBound, this);

        if (bootCover && bootCover.node.isValid) {
            if (bootCover.node.parent) {
                bootCover.node.setSiblingIndex(bootCover.node.parent.children.length - 1);
            }
            await new Promise<void>((resolve) => {
                tween(bootCover.opacity)
                    .to(0.16, { opacity: 0 }, { easing: 'cubicOut' })
                    .call(() => resolve())
                    .start();
            });
            if (bootCover.node.isValid) {
                bootCover.node.destroy();
            }
        }

        const g = globalThis as Record<string, any>;
        g.__SCREW_OUT__ = {
            ready: true,
            startLevel: (lv: number) => this.startLevel(lv),
            getBestMove: () => this._levelCtrl?.getBestLegalScrewNormalized() || null,
            getState: () => this._levelCtrl?.getDebugState() || { status: DataManager.ins.status },
            openGallery: () => this._uiMgr?.openGallery(),
            getUiTarget: (name: string) => this.resolveUiTarget(name),
        };
        g.__gameReady = true;
    }

    protected onDestroy(): void {
        screen.off('window-resize', this._onResizeBound, this);
        screen.off('orientation-change', this._onResizeBound, this);
    }

    private layoutTopDeck(topInset: number): void {
        if (!this._topPanelNode || !this._topFrameSprite) return;
        const vis = view.getVisibleSize();
        const compactTablet = Math.round(vis.height) < 1200;
        const topPanelH = (compactTablet ? 300 : 410) + topInset;
        const w = Math.max(360, Math.round(vis.width) || 750);

        const tpUi = this._topPanelNode.getComponent(UITransform);
        if (tpUi) tpUi.setContentSize(w, topPanelH);

        const tpW = this._topPanelNode.getComponent(Widget);
        if (tpW) {
            tpW.top = 0;
            tpW.left = 0;
            tpW.right = 0;
            tpW.updateAlignment();
        }

        const frameSf = ThemeManager.ins.getTopFrameSprite();
        if (frameSf) {
            if (!this._topDeckSlicedSf || !this._topDeckSlicedSf.isValid) {
                const cloned = frameSf.clone();
                if (cloned.rect.height >= 200 && topPanelH > 180) {
                    cloned.insetTop = Math.max(cloned.insetTop || 0, 110);
                }
                this._topDeckSlicedSf = cloned;
            }
            applySlicedFrame(this._topFrameSprite, this._topDeckSlicedSf, w, topPanelH);
            this._topFrameSprite.color = Color.WHITE.clone();
        } else {
            const dimmerSf = ResManager.ins.getUiSprite('ui_dimmer_2x2');
            this._topFrameSprite.sizeMode = Sprite.SizeMode.CUSTOM;
            if (dimmerSf) this._topFrameSprite.spriteFrame = dimmerSf;
            this._topFrameSprite.color = new Color().fromHEX('#FFFDF9');
        }
    }

    private handleViewportChange(): void {
        const vis = view.getVisibleSize();
        const rootUi = this.node.getComponent(UITransform);
        if (rootUi && vis.width > 0 && vis.height > 0) {
            rootUi.setContentSize(vis.width, vis.height);
        }
        this.node.getComponent(Widget)?.updateAlignment();

        const insets = SafeAreaAdapter.getInsets();
        const topInset = Math.min(84, Math.round(insets.top));
        const bottomInset = Math.min(64, Math.round(insets.bottom));

        this.layoutTopDeck(topInset);
        this._levelCtrl?.applySafeArea(topInset, bottomInset);
        this._uiMgr?.applySafeArea(topInset, bottomInset);
    }

    private resolveUiTarget(name: string): { nx: number; ny: number; w: number; h: number } | null {
        if (!name) return null;
        const lower = name.toLowerCase();
        if (lower === 'unlock_box' || lower === 'locked_box') {
            return this._levelCtrl?.getLockedBoxTargetNormalized() || null;
        }
        if (lower === 'box_locked_2') {
            return this._levelCtrl?.getLockedBoxTargetNormalized(2) || null;
        }
        if (lower === 'box_locked_3') {
            return this._levelCtrl?.getLockedBoxTargetNormalized(3) || null;
        }
        return this._uiMgr?.getUiTarget(name) || null;
    }

    private createBootCover(bgColor: Color): { node: Node; opacity: UIOpacity } | null {
        const parent = this.node.parent || this.node;
        if (!parent || !parent.isValid) return null;

        const vis = view.getVisibleSize();
        const cover = new Node('__BootPreloadCover__');
        cover.layer = Layers.Enum.UI_2D;
        parent.addChild(cover);
        cover.setSiblingIndex(parent.children.length - 1);

        cover.addComponent(UITransform).setContentSize(Math.max(vis.width || 750, 2400), Math.max(vis.height || 1334, 2400));
        const w = cover.addComponent(Widget);
        w.isAlignTop = w.isAlignBottom = w.isAlignLeft = w.isAlignRight = true;
        w.top = w.bottom = w.left = w.right = 0;

        const opacity = cover.addComponent(UIOpacity);
        opacity.opacity = 255;
        cover.addComponent(BlockInputEvents);

        const g = cover.addComponent(Graphics);
        g.fillColor = bgColor;
        g.rect(-2000, -2000, 4000, 4000);
        g.fill();

        return { node: cover, opacity };
    }

    private setStartInputBlocked(blocked: boolean): void {
        if (!this._startBlockerNode && blocked && this.node && this.node.isValid) {
            const vis = view.getVisibleSize();
            const blocker = new Node('__StartLevelBlocker__');
            blocker.layer = Layers.Enum.UI_2D;
            blocker.setParent(this.node);
            blocker.addComponent(UITransform).setContentSize(Math.max(vis.width || 750, 2400), Math.max(vis.height || 1334, 2400));
            const w = blocker.addComponent(Widget);
            w.isAlignTop = w.isAlignBottom = w.isAlignLeft = w.isAlignRight = true;
            w.top = w.bottom = w.left = w.right = 0;
            blocker.addComponent(BlockInputEvents);
            this._startBlockerNode = blocker;
        }
        if (this._startBlockerNode && this._startBlockerNode.isValid) {
            this._startBlockerNode.active = blocked;
            if (blocked && this._startBlockerNode.parent) {
                this._startBlockerNode.setSiblingIndex(this._startBlockerNode.parent.children.length - 1);
            }
        }
    }

    private async startLevel(levelNumber: number): Promise<void> {
        if (this._isStartingLevel) return;
        this._isStartingLevel = true;
        this.setStartInputBlocked(true);
        try {
            DataManager.ins.level = levelNumber;
            DataManager.ins.save();
            await this._levelCtrl?.startLevel(levelNumber);
            this._uiMgr?.showGameHUD(levelNumber);
        } finally {
            this._isStartingLevel = false;
            this.setStartInputBlocked(false);
        }
    }

    private backToMenu(): void {
        PhysicsSystem2D.instance.enable = false;
        DataManager.ins.status = GameStatus.MENU;
        this._uiMgr?.showMenu();
    }
}
