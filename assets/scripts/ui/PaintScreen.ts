import {
    BlockInputEvents,
    Component,
    Label,
    Node,
    Sprite,
    tween,
    UITransform,
    Vec3,
    view,
    Widget,
} from 'cc';
import { AudioClips } from '../core/GameTypes';
import { AudioManager } from '../core/AudioManager';
import { DataManager } from '../core/DataManager';
import { MonetizationManager } from '../core/MonetizationManager';
import { SKILL_META, SkillKey } from '../core/PixelGalleryLogic';
import { ResManager } from '../core/ResManager';
import { ThemeManager } from '../core/ThemeManager';
import { PixelArtDef, PixelGalleryService } from '../meta/PixelGalleryData';
import { SafeInsets } from '../shared';
import {
    createAtlasSprite,
    createAtlasSpriteFit,
    createIconButton,
    createLabel,
    createSlicedButton,
    createSlicedPanel,
    drawHDArtInFrame,
    registerUiTarget,
    UI_COLORS,
} from './UIKit';

export interface PaintCallbacks {
    onNextLevel: () => void;
    onOpenGallery: () => void;
    onToast: (msg: string) => void;
    onRewardGranted?: () => void;
}

export class PaintScreen {
    private _host: Component | null = null;
    private _callbacks: PaintCallbacks | null = null;
    private _root: Node | null = null;
    private _bgSprite: Sprite | null = null;
    private _woodFrame: Node | null = null;
    private _artCanvas: Node | null = null;
    private _finishSprite: Sprite | null = null;
    private _flyLayer: Node | null = null;
    private _barTrack: Node | null = null;
    private _crateRoot: Node | null = null;
    private _boxPile: Node | null = null;
    private _progFill: Node | null = null;
    private _progLbl: Label | null = null;
    private _tipLbl: Label | null = null;
    private _galBtn: Node | null = null;
    private _shotBtn: Node | null = null;
    private _shotLbl: Label | null = null;
    private _nextBtn: Node | null = null;
    private _rewardPanel: Node | null = null;
    private _rewardIcon: Sprite | null = null;
    private _rewardLabel: Label | null = null;
    private _doubleBtn: Node | null = null;
    private _doubleBtnLbl: Label | null = null;

    private _screwsLeft = 0;
    private _art: PixelArtDef | null = null;
    private _curIndex = 0;
    private _isAdvancing = false;
    private _isDoublingAd = false;
    private _pendingReward: { artId: string; artIndex: number; artTitle: string; propKey: SkillKey } | null = null;

    public get node(): Node | null {
        return this._root;
    }

    public build(host: Component, parent: Node, callbacks: PaintCallbacks): void {
        this._host = host;
        this._callbacks = callbacks;

        this._root = new Node('GbzPaintLayer');
        this._root.setParent(parent);
        this._root.addComponent(UITransform).setContentSize(750, 1334);
        const pW = this._root.addComponent(Widget);
        pW.isAlignTop = pW.isAlignBottom = pW.isAlignLeft = pW.isAlignRight = true;
        pW.top = pW.bottom = pW.left = pW.right = 0;
        this._root.addComponent(BlockInputEvents);

        // Background
        const bg = createAtlasSprite('bg', this._root, 'bg_menu_patisserie', 750, 1334, 'bg');
        const bgSp = bg.getComponent(Sprite);
        const themeBg = ThemeManager.ins.getMenuBgSprite();
        if (bgSp && themeBg) {
            bgSp.sizeMode = Sprite.SizeMode.CUSTOM;
            bgSp.spriteFrame = themeBg;
        }
        this._bgSprite = bgSp;
        const bgW = bg.addComponent(Widget);
        bgW.isAlignTop = bgW.isAlignBottom = bgW.isAlignLeft = bgW.isAlignRight = true;
        bgW.top = bgW.bottom = bgW.left = bgW.right = 0;

        // Upper-center: 3D Oak Wooden Frame
        const wf = createSlicedPanel('paint_wood_frame', this._root, 'ui_wood_frame', 520, 520);
        wf.setPosition(0, 250, 0);
        this._woodFrame = wf;

        this._artCanvas = new Node('paint_art_canvas');
        this._artCanvas.setParent(wf);
        this._artCanvas.setPosition(0, 0, 0);

        this._flyLayer = new Node('paint_fly_layer');
        this._flyLayer.setParent(wf);
        this._flyLayer.setPosition(0, 0, 0);

        // Progress bar directly under wooden frame (fill inset cleanly inside track channel)
        const barTrack = createSlicedPanel('paint_jdt_track', this._root, 'ui_progress_track', 490, 44);
        barTrack.setPosition(0, -44, 0);
        this._barTrack = barTrack;
        this._progFill = createAtlasSprite('paint_jdt_fill', barTrack, 'ui_progress_fill', 470, 30, 'ui');
        const pfSp = this._progFill.getComponent(Sprite);
        if (pfSp) {
            pfSp.type = Sprite.Type.FILLED;
            pfSp.fillType = Sprite.FillType.HORIZONTAL;
            pfSp.fillStart = 0;
            pfSp.fillRange = 0;
        }
        this._progFill.setPosition(0, 0, 0);
        this._progLbl = createLabel('paint_jdt_lbl', barTrack, 'Completion: 0%', 21, UI_COLORS.INK_PRIMARY, 400, 36, {
            bold: true,
            wrap: false,
        });

        // Lower-center: 3-layer 3D Shipping Crate
        const crateRoot = new Node('crate_root');
        crateRoot.setParent(this._root);
        crateRoot.setPosition(0, -248, 0);
        this._crateRoot = crateRoot;

        const crateSp = createAtlasSpriteFit('paint_crate', crateRoot, 'crate_back', 260, 220, 'gameplay');
        crateSp.setPosition(0, -14, 0);

        this._boxPile = new Node('crate_pile');
        this._boxPile.setParent(crateRoot);
        this._boxPile.setPosition(0, 24, 0);

        const crateFrontSp = createAtlasSpriteFit('paint_crate_front', crateRoot, 'crate_front', 260, 220, 'gameplay');
        crateFrontSp.setPosition(0, -14, 0);

        // Hint text above shoot button
        this._tipLbl = createLabel('tip_lbl', this._root, 'Hold to shoot continuously', 24, UI_COLORS.INK_PRIMARY, 460, 36, {
            bold: true,
            wrap: false,
        });
        this._tipLbl.node.setPosition(0, -402, 0);

        // Minimal completion reward summary + optional rewarded-video 2X claim (shown in finishShooting)
        const rewardPanel = new Node('paint_reward_panel');
        rewardPanel.setParent(this._root);
        rewardPanel.addComponent(UITransform).setContentSize(420, 170);
        rewardPanel.setPosition(0, -235, 0);
        this._rewardPanel = rewardPanel;

        const rewardPill = createSlicedPanel('reward_pill', rewardPanel, 'ui_panel_tint', 400, 64);
        rewardPill.setPosition(0, 44, 0);
        const rIconNode = createAtlasSprite('reward_icon', rewardPill, 'icon_skill_slot', 44, 44, 'ui');
        rIconNode.setPosition(-148, 0, 0);
        this._rewardIcon = rIconNode.getComponent(Sprite);
        this._rewardLabel = createLabel('reward_lbl', rewardPill, '+1 SLOT', 22, UI_COLORS.INK_PRIMARY, 280, 40, {
            bold: true,
            wrap: false,
        });
        this._rewardLabel.node.setPosition(28, 0, 0);

        this._doubleBtn = createSlicedButton(
            'btn_double_reward',
            rewardPanel,
            'btn_pill_green',
            '2X +1 SLOT',
            320,
            66,
            () => this.onDoubleClaimClick(),
            {
                fontSize: 21,
                textHex: UI_COLORS.WHITE,
                outlineHex: UI_COLORS.OUTLINE_FOREST,
                iconFrame: 'icon_ad_badge',
                iconSize: 30,
            },
        );
        this._doubleBtn.setPosition(0, -32, 0);
        this._doubleBtnLbl = this._doubleBtn.getComponentInChildren(Label);
        this._doubleBtn.active = false;
        registerUiTarget(['paint_double', 'double_reward', 'btn_double_reward'], this._doubleBtn);
        rewardPanel.active = false;

        // Bottom-left: MY ART Gallery button
        const galBtn = createIconButton('paint_gallery', this._root, 'icon_gallery', 86, 82, () => {
            if (this._isDoublingAd) return;
            AudioManager.ins.play(AudioClips.GAME_CLICK);
            this._callbacks?.onOpenGallery();
        });
        this._galBtn = galBtn;
        galBtn.getComponent(UITransform)?.setContentSize(128, 132);
        const galIcon = galBtn.getChildByName('icon');
        if (galIcon) galIcon.setPosition(0, 16, 0);
        const gW = galBtn.addComponent(Widget);
        gW.isAlignBottom = true;
        gW.isAlignLeft = true;
        gW.bottom = 112;
        gW.left = 30;
        const gLbl = createLabel('gl', galBtn, 'MY ART', 19, UI_COLORS.INK_PRIMARY, 120, 26, {
            bold: true,
        });
        gLbl.node.setPosition(0, -44, 0);
        registerUiTarget(['paint_gallery'], galBtn);

        // Bottom-center: Press-and-Hold SHOOT SCREWS button
        this._shotBtn = createSlicedButton(
            'btn_shot',
            this._root,
            'btn_pill_pink',
            'SHOOT SCREWS',
            370,
            90,
            () => {},
            {
                fontSize: 25,
                textHex: UI_COLORS.WHITE,
                outlineHex: UI_COLORS.OUTLINE_PLUM,
            },
        );
        const shW = this._shotBtn.addComponent(Widget);
        shW.isAlignBottom = true;
        shW.isAlignHorizontalCenter = true;
        shW.bottom = 102;
        this._shotLbl = this._shotBtn.getComponentInChildren(Label);
        this._shotBtn.off(Node.EventType.TOUCH_START);
        this._shotBtn.off(Node.EventType.TOUCH_END);
        this._shotBtn.off(Node.EventType.TOUCH_CANCEL);

        this._shotBtn.on(Node.EventType.TOUCH_START, () => {
            if (this._screwsLeft <= 0) return;
            this._shotBtn?.setScale(0.94, 0.94, 1);
            this.fireOneScrew();
            this._host?.unschedule(this.fireOneScrew);
            this._host?.schedule(this.fireOneScrew, 0.032);
        });
        const stopShoot = () => {
            this._shotBtn?.setScale(Vec3.ONE);
            this._host?.unschedule(this.fireOneScrew);
        };
        this._shotBtn.on(Node.EventType.TOUCH_END, stopShoot);
        this._shotBtn.on(Node.EventType.TOUCH_CANCEL, stopShoot);
        registerUiTarget(['shoot', 'paint_shoot', 'btn_shoot', 'btn_shot'], this._shotBtn);

        // Bottom-center: NEXT LEVEL button (defer hiding PaintScreen until next level builds & HUD activates)
        this._nextBtn = createSlicedButton(
            'btn_next',
            this._root,
            'btn_pill_orange',
            'NEXT LEVEL',
            360,
            90,
            () => {
                if (this._isAdvancing || this._isDoublingAd) return;
                this._isAdvancing = true;
                AudioManager.ins.play(AudioClips.GAME_CLICK);
                this.stopShooting();
                this._callbacks?.onNextLevel();
            },
            {
                fontSize: 30,
                textHex: UI_COLORS.WHITE,
                outlineHex: UI_COLORS.OUTLINE_CARAMEL,
            },
        );
        const nxW = this._nextBtn.addComponent(Widget);
        nxW.isAlignBottom = true;
        nxW.isAlignHorizontalCenter = true;
        nxW.bottom = 102;
        this._nextBtn.active = false;
        registerUiTarget(['next_level', 'paint_next', 'btn_next'], this._nextBtn);

        this._root.active = false;
        this.applyLayout({ top: 0, bottom: 0, left: 0, right: 0 });
    }

    public setActive(active: boolean): void {
        if (!active) {
            this.stopShooting();
            this._isAdvancing = false;
            this._isDoublingAd = false;
        }
        if (this._root) this._root.active = active;
    }

    public stopShooting(): void {
        this._host?.unschedule(this.fireOneScrew);
    }

    public open(lastWonTotalScrews: number): void {
        if (!this._root || !this._artCanvas || !this._flyLayer || !this._boxPile) return;
        this.stopShooting();
        this._isAdvancing = false;
        this._isDoublingAd = false;
        this._pendingReward = null;
        if (this._rewardPanel) this._rewardPanel.active = false;
        if (this._doubleBtn) this._doubleBtn.active = false;
        if (this._crateRoot) this._crateRoot.active = true;
        this._flyLayer.removeAllChildren();
        this._boxPile.removeAllChildren();
        this._root.active = true;

        const allArts = PixelGalleryService.getAllArts();
        let art = PixelGalleryService.getActiveArt();
        if (PixelGalleryService.isCompleted(art.id)) {
            const nextArt = allArts.find((a) => !PixelGalleryService.isCompleted(a.id));
            if (nextArt) {
                art = nextArt;
                PixelGalleryService.setActiveArt(art.id);
            }
        }
        this._art = art;
        this._curIndex = PixelGalleryService.getFilledCount(art.id);
        this._screwsLeft = Math.max(Math.ceil(art.cells.length / 3), Math.min(180, lastWonTotalScrews));

        const visualPileCount = Math.min(26, this._screwsLeft);
        for (let i = 0; i < visualPileCount; i++) {
            const cId = 1 + (i % 10);
            const s = createAtlasSprite(`pile_${i}`, this._boxPile, `screw_${cId}`, 38, 38, 'gameplay');
            const u = (Math.random() - 0.5) * 2;
            const v = (Math.random() - 0.5) * 2;
            const px = (u - v) * 44;
            const py = (u + v) * 18 + 6;
            s.setPosition(px, py, 0);
            s.angle = Math.random() * 360;
        }
        const pBg = ThemeManager.ins.getMenuBgSprite();
        if (this._bgSprite && pBg) {
            this._bgSprite.sizeMode = Sprite.SizeMode.CUSTOM;
            this._bgSprite.spriteFrame = pBg;
        }

        this._finishSprite = drawHDArtInFrame(this._artCanvas, art, this._curIndex, 388);
        this.updateUI();

        if (this._tipLbl) this._tipLbl.node.active = true;
        if (this._shotBtn) this._shotBtn.active = true;
        if (this._nextBtn) this._nextBtn.active = false;
    }

    public applyLayout(insets: SafeInsets): void {
        const top = Math.max(0, Math.min(84, Math.round(insets.top)));
        const bot = Math.max(0, Math.min(64, Math.round(insets.bottom)));
        const left = Math.max(0, Math.round(insets.left));
        const vis = view.getVisibleSize();
        const screenH = Math.max(568, Math.round(vis.height) || 1334);
        const compact = screenH < 1200;

        const frameScale = compact ? 0.78 : 1;
        const frameY = compact ? 190 - Math.round(top * 0.25) : 250 - Math.round(top * 0.35);
        if (this._woodFrame) {
            this._woodFrame.setScale(frameScale, frameScale, 1);
            this._woodFrame.setPosition(0, frameY, 0);
        }

        if (this._barTrack) {
            const barScale = compact ? 0.88 : 1;
            this._barTrack.setScale(barScale, barScale, 1);
            this._barTrack.setPosition(0, frameY - (260 * frameScale + 34), 0);
        }

        if (this._crateRoot) {
            const crateScale = compact ? 0.78 : 1;
            this._crateRoot.setScale(crateScale, crateScale, 1);
            this._crateRoot.setPosition(0, compact ? -195 : -248, 0);
        }

        if (this._rewardPanel) {
            this._rewardPanel.setPosition(0, compact ? -185 : -235, 0);
        }

        if (this._tipLbl) {
            this._tipLbl.node.setPosition(0, compact ? -312 : -398, 0);
        }

        const gW = this._galBtn?.getComponent(Widget);
        if (gW) {
            gW.bottom = (compact ? 38 : 108) + bot;
            gW.left = 26 + left;
            gW.updateAlignment();
        }
        const shW = this._shotBtn?.getComponent(Widget);
        if (shW) {
            shW.bottom = (compact ? 34 : 102) + bot;
            shW.updateAlignment();
        }
        const nxW = this._nextBtn?.getComponent(Widget);
        if (nxW) {
            nxW.bottom = (compact ? 34 : 102) + bot;
            nxW.updateAlignment();
        }
    }

    private updateUI(): void {
        if (!this._art) return;
        const total = this._art.cells.length;
        const ratio = Math.max(0, Math.min(1, this._curIndex / Math.max(1, total)));
        const pct = Math.round(ratio * 100);
        if (this._progLbl) this._progLbl.string = `Completion: ${pct}%`;
        if (this._progFill) {
            this._progFill.active = ratio > 0.001;
            const sp = this._progFill.getComponent(Sprite);
            if (sp) sp.fillRange = Math.max(0.06, ratio);
        }
        if (this._shotLbl) {
            this._shotLbl.string = `SHOOT SCREWS (${this._screwsLeft})`;
        }
        if (this._finishSprite) {
            this._finishSprite.fillRange = -PixelGalleryService.getVerticalFillRatio(this._art, this._curIndex);
        }
    }

    private fireOneScrew = (): void => {
        if (!this._art || !this._artCanvas || !this._flyLayer) {
            this.stopShooting();
            return;
        }
        if (this._screwsLeft <= 0) {
            this.finishShooting();
            return;
        }

        if (this._curIndex >= this._art.cells.length) {
            const nextArt = PixelGalleryService.getAllArts().find((a) => !PixelGalleryService.isCompleted(a.id));
            if (!nextArt) {
                this._screwsLeft = 0;
                this.finishShooting();
                return;
            }
            this._art = nextArt;
            PixelGalleryService.setActiveArt(nextArt.id);
            this._curIndex = PixelGalleryService.getFilledCount(nextArt.id);
            this._finishSprite = drawHDArtInFrame(this._artCanvas, nextArt, this._curIndex, 388);
        }

        if (this._boxPile && this._boxPile.children.length > Math.ceil(this._screwsLeft / 4)) {
            this._boxPile.children[this._boxPile.children.length - 1].destroy();
        }

        const art = this._art;
        const idx = this._curIndex;
        const [col, row, colorId] = art.cells[idx];
        const artSize = Math.round(388 * 0.9);
        const cellStep = artSize / art.gridSize;
        const half = artSize / 2;
        const tx = -half + (col + 0.5) * cellStep;
        const ty = half - (row + 0.5) * cellStep;

        const fly = createAtlasSprite(`shot_${idx}`, this._flyLayer, `screw_${colorId}`, 38, 38, 'gameplay');
        fly.setPosition((Math.random() - 0.5) * 120, -455, 0);
        fly.angle = Math.random() * 360;

        if (idx % 2 === 0) AudioManager.ins.play(AudioClips.SCREW_OUT, 0.7);

        tween(fly)
            .to(0.18, {
                position: new Vec3(tx, ty, 0),
                scale: new Vec3(cellStep / 38, cellStep / 38, 1),
                angle: 0,
            }, { easing: 'quadOut' })
            .call(() => {
                if (fly.isValid) fly.destroy();
            })
            .start();

        this._curIndex += 1;
        this._screwsLeft -= 1;
        DataManager.ins.gallery.filledCounts[art.id] = this._curIndex;

        if (this._curIndex >= art.cells.length) {
            const allArts = PixelGalleryService.getAllArts();
            const artIndex = allArts.findIndex((a) => a.id === art.id);
            const { granted, propKey } = DataManager.ins.claimPaintCompletionReward(art.id, artIndex);
            if (granted && propKey) {
                const meta = SKILL_META[propKey];
                this._pendingReward = {
                    artId: art.id,
                    artIndex,
                    artTitle: art.title,
                    propKey,
                };
                AudioManager.ins.play(AudioClips.BOX_FULL);
                this._callbacks?.onToast(`${art.title} 100% · +1 ${meta.shortName}`);
                this._callbacks?.onRewardGranted?.();
            }
        }

        DataManager.ins.save();
        this.updateUI();

        if (this._screwsLeft <= 0) {
            this.finishShooting();
        }
    };

    private onDoubleClaimClick(): void {
        if (this._isDoublingAd || !this._pendingReward) return;
        const { artId, artIndex, propKey } = this._pendingReward;
        if (DataManager.ins.hasClaimedPaintDoubleReward(artId)) return;

        AudioManager.ins.play(AudioClips.GAME_CLICK);
        this._isDoublingAd = true;
        MonetizationManager.ins.showRewardedAd(
            'paint_double_reward',
            () => {
                this._isDoublingAd = false;
                if (!this._root?.isValid || !this._root.active) return;
                const { granted } = DataManager.ins.claimPaintDoubleReward(artId, artIndex);
                if (granted) {
                    const meta = SKILL_META[propKey];
                    AudioManager.ins.play(AudioClips.GET_GOLD);
                    if (this._rewardLabel && this._rewardLabel.isValid) {
                        this._rewardLabel.string = `+2 ${meta.shortName} CLAIMED!`;
                    }
                    if (this._doubleBtn && this._doubleBtn.isValid) {
                        this._doubleBtn.active = false;
                    }
                    this._callbacks?.onToast(`2X Reward! +1 ${meta.shortName}`);
                    this._callbacks?.onRewardGranted?.();
                }
            },
            () => {
                this._isDoublingAd = false;
                if (!this._root?.isValid || !this._root.active) return;
                if (this._doubleBtn && this._doubleBtn.isValid) {
                    this._doubleBtn.active = !DataManager.ins.hasClaimedPaintDoubleReward(artId);
                }
            },
        );
    }

    private finishShooting(): void {
        this.stopShooting();
        if (this._boxPile) this._boxPile.removeAllChildren();
        if (this._tipLbl) this._tipLbl.node.active = false;
        if (this._shotBtn) this._shotBtn.active = false;
        if (this._pendingReward) {
            const meta = SKILL_META[this._pendingReward.propKey];
            const alreadyDoubled = DataManager.ins.hasClaimedPaintDoubleReward(this._pendingReward.artId);
            if (this._crateRoot) this._crateRoot.active = false;
            if (this._rewardPanel) this._rewardPanel.active = true;
            if (this._rewardIcon) {
                this._rewardIcon.sizeMode = Sprite.SizeMode.CUSTOM;
                const sf = ResManager.ins.getUiSprite(meta.iconFrame);
                if (sf) this._rewardIcon.spriteFrame = sf;
            }
            if (this._rewardLabel) {
                this._rewardLabel.string = alreadyDoubled
                    ? `+2 ${meta.shortName} CLAIMED!`
                    : `+1 ${meta.shortName}`;
            }
            if (this._doubleBtn) {
                this._doubleBtn.active = !alreadyDoubled;
            }
            if (this._doubleBtnLbl && !alreadyDoubled) {
                this._doubleBtnLbl.string = `2X +1 ${meta.shortName}`;
            }
        } else {
            if (this._rewardPanel) this._rewardPanel.active = false;
            if (this._doubleBtn) this._doubleBtn.active = false;
            if (this._crateRoot) this._crateRoot.active = true;
        }
        if (this._nextBtn) {
            this._nextBtn.active = true;
            this._nextBtn.setScale(Vec3.ZERO);
            tween(this._nextBtn).to(0.24, { scale: Vec3.ONE }, { easing: 'backOut' }).start();
        }
    }
}
