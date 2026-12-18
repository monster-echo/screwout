import {
    BlockInputEvents,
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
import { ThemeManager } from '../core/ThemeManager';
import { PixelGalleryService } from '../meta/PixelGalleryData';
import { SafeInsets } from '../shared';
import {
    createAtlasSprite,
    createIconButton,
    createLabel,
    createSlicedButton,
    createSlicedPanel,
    drawHDArtInFrame,
    registerUiTarget,
    UI_COLORS,
} from './UIKit';

export interface MenuCallbacks {
    onStartGame: (level: number) => void;
    onOpenSettings: () => void;
    onOpenGallery: () => void;
}

export class MenuScreen {
    private _root: Node | null = null;
    private _bgSprite: Sprite | null = null;
    private _setBtn: Node | null = null;
    private _logoNode: Node | null = null;
    private _woodFrame: Node | null = null;
    private _pixelCanvas: Node | null = null;
    private _barTrack: Node | null = null;
    private _progressFill: Node | null = null;
    private _progressLbl: Label | null = null;
    private _bottomRow: Node | null = null;
    private _playBtnLbl: Label | null = null;

    public get node(): Node | null {
        return this._root;
    }

    public build(parent: Node, callbacks: MenuCallbacks): void {
        this._root = new Node('GbzMenuLayer');
        this._root.setParent(parent);
        this._root.addComponent(UITransform).setContentSize(750, 1334);
        const mW = this._root.addComponent(Widget);
        mW.isAlignTop = mW.isAlignBottom = mW.isAlignLeft = mW.isAlignRight = true;
        mW.top = mW.bottom = mW.left = mW.right = 0;
        this._root.addComponent(BlockInputEvents);

        // Background
        const bg = createAtlasSprite('bg', this._root, 'bg_menu_patisserie', 750, 1334, 'bg');
        const bgSp = bg.getComponent(Sprite);
        const menuBgSf = ThemeManager.ins.getMenuBgSprite();
        if (bgSp && menuBgSf) {
            bgSp.sizeMode = Sprite.SizeMode.CUSTOM;
            bgSp.spriteFrame = menuBgSf;
        }
        this._bgSprite = bgSp;
        const bgW = bg.addComponent(Widget);
        bgW.isAlignTop = bgW.isAlignBottom = bgW.isAlignLeft = bgW.isAlignRight = true;
        bgW.top = bgW.bottom = bgW.left = bgW.right = 0;

        // Top-left Settings gear (min 88x88 tap area)
        const setBtn = createIconButton('btn_setting', this._root, 'icon_settings', 78, 78, () => {
            AudioManager.ins.play(AudioClips.GAME_CLICK);
            callbacks.onOpenSettings();
        });
        this._setBtn = setBtn;
        const setW = setBtn.addComponent(Widget);
        setW.isAlignTop = true;
        setW.isAlignLeft = true;
        setW.top = 24;
        setW.left = 24;
        registerUiTarget(['settings', 'btn_settings', 'btn_setting'], setBtn);

        // Royal Pâtisserie 3D Hero Logo (1.314:1 fitted cleanly inside 490x374)
        const logo = new Node('game_logo');
        logo.setParent(this._root);
        logo.addComponent(UITransform).setContentSize(490, 373);
        const logoSp = logo.addComponent(Sprite);
        logoSp.sizeMode = Sprite.SizeMode.CUSTOM;
        this._logoNode = logo;
        this.refreshLogo();

        // Hero Centerpiece: 3D Oak Wooden Frame showing live Pixel Art progress
        const woodFrame = createSlicedPanel('wood_frame', this._root, 'ui_wood_frame', 520, 520);
        this._woodFrame = woodFrame;

        this._pixelCanvas = new Node('pixel_canvas');
        this._pixelCanvas.setParent(woodFrame);
        this._pixelCanvas.setPosition(0, 0, 0);

        // Progress bar directly under wooden frame (fill inset cleanly inside track channel)
        const barTrack = createSlicedPanel('jdt_track', this._root, 'ui_progress_track', 490, 44);
        this._barTrack = barTrack;
        this._progressFill = createAtlasSprite('jdt_fill', barTrack, 'ui_progress_fill', 470, 30, 'ui');
        const fillSp = this._progressFill.getComponent(Sprite);
        if (fillSp) {
            fillSp.type = Sprite.Type.FILLED;
            fillSp.fillType = Sprite.FillType.HORIZONTAL;
            fillSp.fillStart = 0;
            fillSp.fillRange = 0;
        }
        this._progressFill.setPosition(0, 0, 0);
        this._progressLbl = createLabel('jdt_lbl', barTrack, 'Completion: 0%', 21, UI_COLORS.INK_PRIMARY, 400, 36, {
            bold: true,
            wrap: false,
        });

        // Bottom Row: My Artworks Gallery + Hero Play CTA
        const bottomRow = new Node('bottom_row');
        this._bottomRow = bottomRow;
        bottomRow.setParent(this._root);
        bottomRow.addComponent(UITransform).setContentSize(690, 146);
        const brW = bottomRow.addComponent(Widget);
        brW.isAlignBottom = true;
        brW.isAlignHorizontalCenter = true;
        brW.bottom = 90;

        const galBtn = createIconButton('btn_gallery', bottomRow, 'icon_gallery', 88, 84, () => {
            AudioManager.ins.play(AudioClips.GAME_CLICK);
            callbacks.onOpenGallery();
        });
        galBtn.getComponent(UITransform)?.setContentSize(132, 136);
        galBtn.setPosition(-254, 4, 0);
        const galIcon = galBtn.getChildByName('icon');
        if (galIcon) galIcon.setPosition(0, 16, 0);
        const galLbl = createLabel('g_lbl', galBtn, 'MY ART', 20, UI_COLORS.INK_PRIMARY, 124, 26, {
            bold: true,
        });
        galLbl.node.setPosition(0, -45, 0);
        registerUiTarget(['gallery', 'my_art', 'btn_gallery'], galBtn);

        const startBtn = createSlicedButton(
            'btn_start',
            bottomRow,
            'btn_play_cta',
            'PLAY · LEVEL 1',
            430,
            124,
            () => {
                AudioManager.ins.play(AudioClips.GAME_CLICK);
                callbacks.onStartGame(DataManager.ins.level);
            },
            {
                fontSize: 33,
                textHex: UI_COLORS.WHITE,
                outlineHex: UI_COLORS.OUTLINE_CARAMEL,
            },
        );
        startBtn.setPosition(62, 0, 0);
        this._playBtnLbl = startBtn.getComponentInChildren(Label);
        registerUiTarget(['play', 'btn_play', 'btn_start'], startBtn);

        tween(startBtn)
            .repeatForever(
                tween()
                    .to(0.85, { scale: new Vec3(1.03, 1.03, 1) }, { easing: 'sineInOut' })
                    .to(0.85, { scale: Vec3.ONE }, { easing: 'sineInOut' }),
            )
            .start();

        this.applyLayout({ top: 0, bottom: 0, left: 0, right: 0 });
    }

    public setActive(active: boolean): void {
        if (this._root) this._root.active = active;
    }

    public refresh(): void {
        if (this._playBtnLbl) {
            this._playBtnLbl.string = `PLAY · LEVEL ${DataManager.ins.level}`;
        }
        const bgSf = ThemeManager.ins.getMenuBgSprite();
        if (this._bgSprite && bgSf) {
            this._bgSprite.sizeMode = Sprite.SizeMode.CUSTOM;
            this._bgSprite.spriteFrame = bgSf;
        }
        this.refreshLogo();
        this.renderPixelArt();
    }

    public applyLayout(insets: SafeInsets): void {
        const top = Math.max(0, Math.min(84, Math.round(insets.top)));
        const bot = Math.max(0, Math.min(64, Math.round(insets.bottom)));
        const left = Math.max(0, Math.round(insets.left));
        const vis = view.getVisibleSize();
        const screenH = Math.max(568, Math.round(vis.height) || 1334);
        const compact = screenH < 1200;

        const setW = this._setBtn?.getComponent(Widget);
        if (setW) {
            setW.top = 20 + top;
            setW.left = 20 + left;
            setW.updateAlignment();
        }

        const frameScale = compact ? 0.72 : 0.96;
        const frameY = compact
            ? -22
            : Math.max(-36, Math.min(18, Math.round(screenH * 0.01) - Math.round(top * 0.4)));
        if (this._woodFrame) {
            this._woodFrame.setScale(frameScale, frameScale, 1);
            this._woodFrame.setPosition(0, frameY, 0);
        }

        if (this._logoNode) {
            const logoScale = compact ? 0.68 : 1;
            this._logoNode.setScale(logoScale, logoScale, 1);
            const logoUi = this._logoNode.getComponent(UITransform);
            const logoHalfH = ((logoUi?.height || 373) * logoScale) * 0.5;
            const minLogoY = frameY + 260 * frameScale + logoHalfH + (compact ? 10 : 14);
            const maxLogoY = screenH * 0.5 - top - logoHalfH - (compact ? 14 : 24);
            const logoY = Math.min(maxLogoY, Math.max(minLogoY, (minLogoY + maxLogoY) * 0.5));
            this._logoNode.setPosition(0, logoY, 0);
        }

        if (this._barTrack) {
            const barScale = compact ? 0.84 : 0.96;
            this._barTrack.setScale(barScale, barScale, 1);
            const barY = frameY - (260 * frameScale + (compact ? 32 : 38));
            this._barTrack.setPosition(0, barY, 0);
        }

        const brW = this._bottomRow?.getComponent(Widget);
        if (brW) {
            brW.bottom = (compact ? 36 : 90) + bot;
            brW.updateAlignment();
        }
    }

    private refreshLogo(): void {
        if (!this._logoNode) return;
        const sp = this._logoNode.getComponent(Sprite);
        const ui = this._logoNode.getComponent(UITransform);
        const sf = ThemeManager.ins.getLogoSprite();
        if (sp && sf) {
            sp.sizeMode = Sprite.SizeMode.CUSTOM;
            sp.spriteFrame = sf;
            if (ui && sf.originalSize.width > 0 && sf.originalSize.height > 0) {
                const sc = Math.min(490 / sf.originalSize.width, 374 / sf.originalSize.height);
                ui.setContentSize(
                    Math.round(sf.originalSize.width * sc),
                    Math.round(sf.originalSize.height * sc),
                );
            }
        }
    }

    private renderPixelArt(): void {
        if (!this._pixelCanvas) return;
        const art = PixelGalleryService.getActiveArt();
        const filled = PixelGalleryService.getFilledCount(art.id);
        const total = art.cells.length;
        const pct = Math.round((filled / Math.max(1, total)) * 100);

        drawHDArtInFrame(this._pixelCanvas, art, filled, 388);

        if (this._progressLbl) {
            this._progressLbl.string = `${art.title} · ${pct}%`;
        }
        if (this._progressFill) {
            const ratio = Math.max(0, Math.min(1, filled / Math.max(1, total)));
            this._progressFill.active = ratio > 0.001;
            const sp = this._progressFill.getComponent(Sprite);
            if (sp) sp.fillRange = Math.max(0.06, ratio);
        }
    }
}
