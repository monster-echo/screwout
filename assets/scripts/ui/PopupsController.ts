import { Label, Node, Sprite, UITransform, view } from 'cc';
import { AudioClips } from '../core/GameTypes';
import { AudioManager } from '../core/AudioManager';
import { DataManager } from '../core/DataManager';
import { MonetizationManager } from '../core/MonetizationManager';
import { SKILL_META } from '../core/PixelGalleryLogic';
import { ResManager } from '../core/ResManager';
import { PixelGalleryService } from '../meta/PixelGalleryData';
import { SafeInsets } from '../shared';
import {
    applySlicedFrame,
    bindTap,
    createAtlasSprite,
    createAtlasSpriteFit,
    createDimmer,
    createIconButton,
    createLabel,
    createSlicedButton,
    createSlicedPanel,
    drawHDArtInFrame,
    registerUiTarget,
    setSlicedButtonFrame,
    UI_COLORS,
} from './UIKit';

export interface PopupsCallbacks {
    onRestart: () => void;
    onBackMenu: () => void;
    onRevive: () => void;
    onOpenPaint: () => void;
    onToast: (msg: string) => void;
}

export class PopupsController {
    private _callbacks: PopupsCallbacks | null = null;

    // Pause
    private _pauseNode: Node | null = null;
    private _pauseCard: Node | null = null;
    private _pauseLevelLbl: Label | null = null;
    private _pauseSoundNode: Node | null = null;
    private _pauseSoundLbl: Label | null = null;
    private _pauseVibeNode: Node | null = null;
    private _pauseVibeLbl: Label | null = null;

    // Win
    private _winNode: Node | null = null;
    private _winCard: Node | null = null;
    private _winCountLbl: Label | null = null;
    private _winGreenBarTrack: Node | null = null;
    private _winMilestoneNode: Node | null = null;
    private _winMilestoneIcon: Sprite | null = null;
    private _winMilestoneLbl: Label | null = null;

    // Lose
    private _loseNode: Node | null = null;
    private _loseCard: Node | null = null;

    // Settings
    private _settingsNode: Node | null = null;
    private _settingsCard: Node | null = null;
    private _settingsRibbonNode: Node | null = null;
    private _settingsCloseNode: Node | null = null;
    private _settingsVersionNode: Node | null = null;
    private _soundBtnNode: Node | null = null;
    private _soundBtnLbl: Label | null = null;
    private _vibeBtnNode: Node | null = null;
    private _vibeBtnLbl: Label | null = null;
    private _privacyPolicyBtn: Node | null = null;
    private _adPrivacyBtn: Node | null = null;
    private _settingsCardHeight = 560;
    private _lastInsets: SafeInsets = { top: 0, bottom: 0, left: 0, right: 0 };

    // Gallery
    private _galleryNode: Node | null = null;
    private _galleryCard: Node | null = null;
    private _galleryCountLbl: Label | null = null;
    private _galleryListRoot: Node | null = null;

    public build(parent: Node, callbacks: PopupsCallbacks): void {
        this._callbacks = callbacks;
        this.buildPausePopup(parent);
        this.buildWinPopup(parent);
        this.buildLosePopup(parent);
        this.buildSettingsPopup(parent);
        this.buildGalleryModal(parent);
        this.applyLayout({ top: 0, bottom: 0, left: 0, right: 0 });
    }

    // ==================== Pause Popup ====================

    private buildPausePopup(parent: Node): void {
        this._pauseNode = createDimmer('GbzExitLayer', parent, UI_COLORS.DIMMER_PLUM, 165, true);
        const card = createSlicedPanel('panel', this._pauseNode, 'ui_panel_cream', 540, 640);
        this._pauseCard = card;

        const ribbon = createSlicedPanel('ribbon', card, 'ui_ribbon_header', 380, 80);
        ribbon.setPosition(0, 314, 0);
        createLabel('title', ribbon, 'PAUSED', 30, UI_COLORS.WHITE, 240, 44, {
            bold: true,
            wrap: false,
            outlineHex: UI_COLORS.OUTLINE_PLUM,
            outlineWidth: 2,
        }).node.setPosition(0, 5, 0);

        const closeBtn = createIconButton('btn_close', card, 'icon_close', 58, 58, () => {
            AudioManager.ins.play(AudioClips.GAME_CLICK);
            if (this._pauseNode) this._pauseNode.active = false;
        });
        closeBtn.setPosition(234, 276, 0);
        registerUiTarget(['pause_close', 'close'], closeBtn);

        this._pauseLevelLbl = createLabel('lv_sub', card, 'LEVEL 1', 24, UI_COLORS.INK_PRIMARY, 260, 34, {
            bold: true,
        });
        this._pauseLevelLbl.node.setPosition(0, 212, 0);

        // Quick inline Sound & Haptics toggle row
        const pSound = createSlicedButton(
            'p_sound',
            card,
            'btn_pill_pink',
            'SFX: ON',
            232,
            66,
            () => {
                DataManager.ins.soundEnabled = !DataManager.ins.soundEnabled;
                DataManager.ins.save();
                this.refreshSettingsLabels();
                if (DataManager.ins.soundEnabled) AudioManager.ins.play(AudioClips.GAME_CLICK);
            },
            {
                fontSize: 20,
                textHex: UI_COLORS.WHITE,
                outlineHex: UI_COLORS.OUTLINE_PLUM,
                iconFrame: 'icon_sound_on',
                iconSize: 24,
            },
        );
        pSound.setPosition(-122, 138, 0);
        this._pauseSoundNode = pSound;
        this._pauseSoundLbl = pSound.getComponentInChildren(Label);
        registerUiTarget(['p_sound'], pSound);

        const pVibe = createSlicedButton(
            'p_vibe',
            card,
            'btn_pill_teal',
            'HAPTIC: ON',
            232,
            66,
            () => {
                DataManager.ins.vibrateEnabled = !DataManager.ins.vibrateEnabled;
                DataManager.ins.save();
                this.refreshSettingsLabels();
                if (DataManager.ins.vibrateEnabled) MonetizationManager.ins.triggerHaptic('medium');
            },
            {
                fontSize: 20,
                textHex: UI_COLORS.WHITE,
                outlineHex: UI_COLORS.OUTLINE_FOREST,
                iconFrame: 'icon_haptic_on',
                iconSize: 24,
            },
        );
        pVibe.setPosition(122, 138, 0);
        this._pauseVibeNode = pVibe;
        this._pauseVibeLbl = pVibe.getComponentInChildren(Label);
        registerUiTarget(['p_vibe'], pVibe);

        const resumeBtn = createSlicedButton(
            'btn_continue',
            card,
            'btn_pill_green',
            'RESUME',
            360,
            78,
            () => {
                AudioManager.ins.play(AudioClips.GAME_CLICK);
                if (this._pauseNode) this._pauseNode.active = false;
            },
            { fontSize: 30, textHex: UI_COLORS.WHITE, outlineHex: UI_COLORS.OUTLINE_FOREST },
        );
        resumeBtn.setPosition(0, 32, 0);
        registerUiTarget(['resume', 'btn_resume', 'btn_continue'], resumeBtn);

        const restartBtn = createSlicedButton(
            'btn_restart',
            card,
            'btn_pill_orange',
            'RESTART',
            360,
            78,
            () => {
                AudioManager.ins.play(AudioClips.GAME_CLICK);
                if (this._pauseNode) this._pauseNode.active = false;
                this._callbacks?.onRestart();
            },
            { fontSize: 30, textHex: UI_COLORS.WHITE, outlineHex: UI_COLORS.OUTLINE_CARAMEL },
        );
        restartBtn.setPosition(0, -70, 0);
        registerUiTarget(['restart', 'btn_restart'], restartBtn);

        const homeBtn = createSlicedButton(
            'btn_home',
            card,
            'btn_pill_pink',
            'HOME',
            360,
            78,
            () => {
                AudioManager.ins.play(AudioClips.GAME_CLICK);
                if (this._pauseNode) this._pauseNode.active = false;
                this._callbacks?.onBackMenu();
            },
            { fontSize: 30, textHex: UI_COLORS.WHITE, outlineHex: UI_COLORS.OUTLINE_PLUM },
        );
        homeBtn.setPosition(0, -172, 0);
        registerUiTarget(['home', 'btn_home'], homeBtn);

        this._pauseNode.active = false;
    }

    // ==================== Win Popup ====================

    private buildWinPopup(parent: Node): void {
        this._winNode = createDimmer('GbzWinLayer', parent, UI_COLORS.DIMMER_PLUM, 175, true);
        const card = createSlicedPanel('card', this._winNode, 'ui_panel_cream', 580, 720);
        this._winCard = card;

        const ribbon = createSlicedPanel('ribbon', card, 'ui_ribbon_header', 420, 82);
        ribbon.setPosition(0, 344, 0);
        createLabel('win_title', ribbon, 'LEVEL COMPLETE!', 28, UI_COLORS.WHITE, 286, 44, {
            bold: true,
            wrap: false,
            outlineHex: UI_COLORS.OUTLINE_PLUM,
            outlineWidth: 2,
        }).node.setPosition(0, 5, 0);

        const boxStage = createSlicedPanel('box_stage', card, 'ui_panel_tint', 480, 290);
        boxStage.setPosition(0, 126, 0);

        const crateBack = createAtlasSpriteFit('win_crate_back', boxStage, 'crate_back', 240, 202, 'gameplay');
        crateBack.setPosition(0, -28, 0);

        const pile = new Node('win_pile');
        pile.setParent(boxStage);
        pile.setPosition(0, 6, 0);
        const pileSpecs: [number, number, number][] = [
            [-42, 22, 1], [-12, 28, 2], [18, 26, 3], [44, 18, 4],
            [-32, 4, 5], [0, 10, 6], [30, 6, 7],
            [-18, -10, 8], [14, -8, 10],
        ];
        for (const [px, py, cId] of pileSpecs) {
            const s = createAtlasSprite(`wp_${cId}`, pile, `screw_${cId}`, 42, 42, 'gameplay');
            s.setPosition(px, py, 0);
        }

        const crateFront = createAtlasSpriteFit('win_crate_front', boxStage, 'crate_front', 240, 202, 'gameplay');
        crateFront.setPosition(0, -28, 0);

        this._winCountLbl = createLabel('win_cnt', card, 'Awesome! Collected 15 Screws!', 26, UI_COLORS.INK_PRIMARY, 480, 44, {
            bold: true,
            wrap: false,
        });
        this._winCountLbl.node.setPosition(0, -68, 0);

        const gTrack = createSlicedPanel('green_bar_track', card, 'ui_progress_track', 460, 48);
        gTrack.setPosition(0, -142, 0);
        this._winGreenBarTrack = gTrack;
        const gBar = createSlicedPanel('green_bar', gTrack, 'ui_progress_fill', 440, 32);
        gBar.setPosition(0, 0, 0);
        createLabel('g_lbl', gTrack, '100%', 24, UI_COLORS.WHITE, 160, 34, {
            bold: true,
            outlineHex: UI_COLORS.OUTLINE_PLUM,
            outlineWidth: 2,
        });

        const milestonePill = createSlicedPanel('win_milestone', card, 'ui_panel_tint', 440, 68);
        milestonePill.setPosition(0, -142, 0);
        milestonePill.active = false;
        this._winMilestoneNode = milestonePill;

        const msIconNode = createAtlasSprite('ms_icon', milestonePill, 'icon_skill_clear', 46, 46, 'ui');
        msIconNode.setPosition(-164, 0, 0);
        this._winMilestoneIcon = msIconNode.getComponent(Sprite);

        this._winMilestoneLbl = createLabel('ms_lbl', milestonePill, 'LV 5 BONUS: +1 CLEAR', 22, UI_COLORS.INK_PRIMARY, 300, 42, {
            bold: true,
            wrap: false,
        });
        this._winMilestoneLbl.node.setPosition(24, 0, 0);

        const craftBtn = createSlicedButton(
            'btn_go_paint',
            card,
            'btn_pill_orange',
            'START CRAFTING',
            370,
            90,
            () => {
                AudioManager.ins.play(AudioClips.GAME_CLICK);
                if (this._winNode) this._winNode.active = false;
                this._callbacks?.onOpenPaint();
            },
            { fontSize: 30, textHex: UI_COLORS.WHITE, outlineHex: UI_COLORS.OUTLINE_CARAMEL },
        );
        craftBtn.setPosition(0, -248, 0);
        registerUiTarget(['win_craft', 'start_crafting', 'collect', 'craft', 'btn_go_paint'], craftBtn);

        this._winNode.active = false;
    }

    // ==================== Lose Popup ====================

    private buildLosePopup(parent: Node): void {
        this._loseNode = createDimmer('GbzLoseFullLayer', parent, UI_COLORS.DIMMER_PLUM, 165, true);
        const card = createSlicedPanel('card', this._loseNode, 'ui_panel_cream', 560, 520);
        this._loseCard = card;

        const ribbon = createSlicedPanel('ribbon', card, 'ui_ribbon_header', 380, 80);
        ribbon.setPosition(0, 248, 0);
        createLabel('lose_title', ribbon, 'TRAY FULL!', 30, UI_COLORS.WHITE, 240, 44, {
            bold: true,
            wrap: false,
            outlineHex: UI_COLORS.OUTLINE_PLUM,
            outlineWidth: 2,
        }).node.setPosition(0, 5, 0);

        createLabel('lose_sub', card, 'Watch an ad to clear the tray & continue!', 23, UI_COLORS.INK_PRIMARY, 440, 64, {
            bold: true,
            wrap: true,
        }).node.setPosition(0, 128, 0);

        const reviveBtn = createSlicedButton(
            'btn_revive_ad',
            card,
            'btn_pill_green',
            'FREE REVIVE (AD)',
            420,
            90,
            () => {
                AudioManager.ins.play(AudioClips.GAME_CLICK);
                MonetizationManager.ins.showRewardedAd('revive', () => {
                    if (this._loseNode) this._loseNode.active = false;
                    this._callbacks?.onRevive();
                });
            },
            {
                fontSize: 26,
                textHex: UI_COLORS.WHITE,
                outlineHex: UI_COLORS.OUTLINE_FOREST,
                iconFrame: 'icon_ad_badge',
                iconSize: 36,
            },
        );
        reviveBtn.setPosition(0, 4, 0);
        registerUiTarget(['revive', 'free_revive', 'btn_revive', 'btn_revive_ad'], reviveBtn);

        const retryBtn = createSlicedButton(
            'btn_retry',
            card,
            'btn_pill_orange',
            'TRY AGAIN',
            320,
            72,
            () => {
                AudioManager.ins.play(AudioClips.GAME_CLICK);
                if (this._loseNode) this._loseNode.active = false;
                this._callbacks?.onRestart();
            },
            { fontSize: 26, textHex: UI_COLORS.WHITE, outlineHex: UI_COLORS.OUTLINE_CARAMEL },
        );
        retryBtn.setPosition(0, -124, 0);
        registerUiTarget(['try_again', 'lose_retry', 'btn_retry'], retryBtn);

        this._loseNode.active = false;
    }

    // ==================== Settings Popup ====================

    private buildSettingsPopup(parent: Node): void {
        this._settingsNode = createDimmer('GbzSettingLayer', parent, UI_COLORS.DIMMER_PLUM, 165, true);
        const card = createSlicedPanel('panel', this._settingsNode, 'ui_panel_cream', 540, 560);
        this._settingsCard = card;

        const ribbon = createSlicedPanel('ribbon', card, 'ui_ribbon_header', 380, 80);
        ribbon.setPosition(0, 268, 0);
        this._settingsRibbonNode = ribbon;
        createLabel('title', ribbon, 'SETTINGS', 30, UI_COLORS.WHITE, 240, 44, {
            bold: true,
            wrap: false,
            outlineHex: UI_COLORS.OUTLINE_PLUM,
            outlineWidth: 2,
        }).node.setPosition(0, 5, 0);

        const closeBtn = createIconButton('btn_close', card, 'icon_close', 58, 58, () => {
            AudioManager.ins.play(AudioClips.GAME_CLICK);
            if (this._settingsNode) this._settingsNode.active = false;
        });
        closeBtn.setPosition(230, 236, 0);
        this._settingsCloseNode = closeBtn;
        registerUiTarget(['settings_close', 'close_settings', 'close'], closeBtn);

        const soundBtn = createSlicedButton(
            'btn_sound',
            card,
            'btn_pill_pink',
            'SOUND FX: ON',
            410,
            76,
            () => {
                DataManager.ins.soundEnabled = !DataManager.ins.soundEnabled;
                DataManager.ins.save();
                this.refreshSettingsLabels();
                if (DataManager.ins.soundEnabled) AudioManager.ins.play(AudioClips.GAME_CLICK);
            },
            {
                fontSize: 25,
                textHex: UI_COLORS.WHITE,
                outlineHex: UI_COLORS.OUTLINE_PLUM,
                iconFrame: 'icon_sound_on',
                iconSize: 32,
            },
        );
        soundBtn.setPosition(0, 114, 0);
        this._soundBtnNode = soundBtn;
        this._soundBtnLbl = soundBtn.getComponentInChildren(Label);
        registerUiTarget(['sound', 'btn_sound', 'settings_sound'], soundBtn);

        const vibeBtn = createSlicedButton(
            'btn_vibe',
            card,
            'btn_pill_teal',
            'HAPTICS: ON',
            410,
            76,
            () => {
                DataManager.ins.vibrateEnabled = !DataManager.ins.vibrateEnabled;
                DataManager.ins.save();
                this.refreshSettingsLabels();
                if (DataManager.ins.vibrateEnabled) MonetizationManager.ins.triggerHaptic('medium');
            },
            {
                fontSize: 25,
                textHex: UI_COLORS.WHITE,
                outlineHex: UI_COLORS.OUTLINE_FOREST,
                iconFrame: 'icon_haptic_on',
                iconSize: 32,
            },
        );
        vibeBtn.setPosition(0, 12, 0);
        this._vibeBtnNode = vibeBtn;
        this._vibeBtnLbl = vibeBtn.getComponentInChildren(Label);
        registerUiTarget(['haptics', 'vibrate', 'btn_haptics', 'settings_haptics', 'btn_vibe'], vibeBtn);

        const privacyPolicyBtn = createSlicedButton(
            'btn_privacy_policy',
            card,
            'btn_pill_purple',
            'PRIVACY POLICY',
            410,
            72,
            () => {
                AudioManager.ins.play(AudioClips.GAME_CLICK);
                MonetizationManager.ins.openPrivacyPolicy();
            },
            { fontSize: 23, textHex: UI_COLORS.WHITE, outlineHex: UI_COLORS.OUTLINE_PLUM },
        );
        privacyPolicyBtn.setPosition(0, -90, 0);
        this._privacyPolicyBtn = privacyPolicyBtn;
        registerUiTarget(['btn_privacy_policy', 'privacy_policy'], privacyPolicyBtn);

        const adPrivacyBtn = createSlicedButton(
            'btn_ad_privacy',
            card,
            'btn_pill_purple',
            'AD PRIVACY',
            410,
            72,
            () => {
                AudioManager.ins.play(AudioClips.GAME_CLICK);
                MonetizationManager.ins.showPrivacyOptions();
            },
            { fontSize: 23, textHex: UI_COLORS.WHITE, outlineHex: UI_COLORS.OUTLINE_PLUM },
        );
        adPrivacyBtn.setPosition(0, -130, 0);
        adPrivacyBtn.active = false;
        this._adPrivacyBtn = adPrivacyBtn;
        registerUiTarget(['btn_ad_privacy', 'ad_privacy'], adPrivacyBtn);

        const verLbl = createLabel(
            'ver_lbl',
            card,
            `Screw Out: Sweet Jam  v${MonetizationManager.APP_VERSION}`,
            20,
            '#5C2438',
            460,
            32,
            { bold: false },
        );
        verLbl.node.setPosition(0, -196, 0);
        this._settingsVersionNode = verLbl.node;

        MonetizationManager.ins.setPrivacyStateListener(() => this.refreshPrivacyControls());
        this.refreshPrivacyControls();
        this._settingsNode.active = false;
    }

    // ==================== Gallery Modal ====================

    private buildGalleryModal(parent: Node): void {
        this._galleryNode = createDimmer('XiangCeLayer', parent, UI_COLORS.DIMMER_PLUM, 165, true);
        const card = createSlicedPanel('panel', this._galleryNode, 'ui_panel_cream', 660, 950);
        this._galleryCard = card;

        const ribbon = createSlicedPanel('ribbon', card, 'ui_ribbon_header', 420, 82);
        ribbon.setPosition(0, 462, 0);
        createLabel('title', ribbon, 'MY ARTWORKS', 28, UI_COLORS.WHITE, 275, 44, {
            bold: true,
            wrap: false,
            outlineHex: UI_COLORS.OUTLINE_PLUM,
            outlineWidth: 2,
        }).node.setPosition(0, 5, 0);

        const closeBtn = createIconButton('btn_close', card, 'icon_close', 58, 58, () => {
            AudioManager.ins.play(AudioClips.GAME_CLICK);
            if (this._galleryNode) this._galleryNode.active = false;
        });
        closeBtn.setPosition(288, 430, 0);
        registerUiTarget(['gallery_close', 'close_gallery', 'close'], closeBtn);

        this._galleryCountLbl = createLabel('sub', card, 'Collected: 0 / 12', 24, UI_COLORS.INK_PRIMARY, 420, 34, {
            bold: true,
        });
        this._galleryCountLbl.node.setPosition(0, 378, 0);

        this._galleryListRoot = new Node('gallery_grid');
        this._galleryListRoot.setParent(card);
        this._galleryListRoot.setPosition(0, -24, 0);

        this._galleryNode.active = false;
    }

    private refreshGalleryModal(): void {
        if (!this._galleryListRoot) return;
        this._galleryListRoot.removeAllChildren();

        const seq = PixelGalleryService.getSequentialState();
        if (this._galleryCountLbl) {
            this._galleryCountLbl.string = `Collected: ${seq.completedCount} / ${seq.totalCount}`;
        }

        for (const item of seq.items) {
            const col = item.index % 3;
            const row = Math.floor(item.index / 3);
            const x = (col - 1) * 196;
            const y = 276 - row * 192;

            if (item.status === 'completed') {
                const tile = createSlicedPanel(`art_${item.art.id}`, this._galleryListRoot, 'ui_gallery_tile_done', 182, 178);
                tile.setPosition(x, y, 0);

                // Thumbnails use Sprite.Type.SIMPLE on ui_wood_frame (<240px)
                const wf = createAtlasSprite('wf', tile, 'ui_wood_frame', 124, 124, 'ui');
                wf.setPosition(0, 16, 0);
                const cNode = new Node('c');
                cNode.setParent(wf);
                drawHDArtInFrame(cNode, item.art, item.total, 94);

                const check = createAtlasSpriteFit('check', tile, 'icon_check_complete', 34, 34, 'ui');
                check.setPosition(62, 62, 0);

                const tLbl = createLabel('t', tile, item.art.title, 16, UI_COLORS.INK_PRIMARY, 170, 22, { bold: true });
                tLbl.node.setPosition(0, -64, 0);
            } else if (item.status === 'in_progress') {
                const tile = createSlicedPanel(`art_${item.art.id}`, this._galleryListRoot, 'ui_gallery_tile_active', 182, 178);
                tile.setPosition(x, y, 0);

                const wf = createAtlasSprite('wf', tile, 'ui_wood_frame', 116, 116, 'ui');
                wf.setPosition(0, 22, 0);
                const cNode = new Node('c');
                cNode.setParent(wf);
                drawHDArtInFrame(cNode, item.art, item.filled, 88);

                const barTrack = createSlicedPanel('p_track', tile, 'ui_progress_track', 152, 24);
                barTrack.setPosition(0, -58, 0);
                const barFill = createAtlasSprite('p_fill', barTrack, 'ui_progress_fill', 140, 16, 'ui');
                const bfSp = barFill.getComponent(Sprite);
                barFill.active = item.ratio > 0.001;
                if (bfSp) {
                    bfSp.type = Sprite.Type.FILLED;
                    bfSp.fillType = Sprite.FillType.HORIZONTAL;
                    bfSp.fillStart = 0;
                    bfSp.fillRange = Math.max(0.08, item.ratio);
                }
                createLabel('p_lbl', barTrack, `${item.pct}%`, 15, UI_COLORS.INK_PRIMARY, 120, 22, {
                    bold: true,
                });
            } else {
                const tile = createSlicedPanel(`art_${item.art.id}`, this._galleryListRoot, 'ui_gallery_tile_locked', 182, 178);
                tile.setPosition(x, y, 0);

                const mystery = createAtlasSpriteFit('q_icon', tile, 'icon_lock_mystery', 84, 84, 'ui');
                mystery.setPosition(0, 14, 0);

                createLabel('lock_lbl', tile, 'LOCKED', 16, UI_COLORS.INK_SECONDARY, 140, 22, {
                    bold: true,
                }).node.setPosition(0, -58, 0);

                bindTap(tile, () => {
                    AudioManager.ins.play(AudioClips.CLICK_ERROR);
                    MonetizationManager.ins.triggerHaptic('warning');
                    this._callbacks?.onToast('Complete current artwork to unlock!');
                });
            }
        }
    }

    // ==================== Controls & Reflow ====================

    public showWin(totalScrews = 15, milestoneProp: 'clear' | 'melt' | null = null): void {
        if (this._winCountLbl) {
            this._winCountLbl.string = `Awesome! Collected ${totalScrews} Screws!`;
        }
        if (milestoneProp) {
            if (this._winGreenBarTrack) this._winGreenBarTrack.active = false;
            if (this._winMilestoneNode) this._winMilestoneNode.active = true;
            const meta = SKILL_META[milestoneProp];
            if (this._winMilestoneIcon) {
                this._winMilestoneIcon.sizeMode = Sprite.SizeMode.CUSTOM;
                const sf = ResManager.ins.getUiSprite(meta.iconFrame);
                if (sf) this._winMilestoneIcon.spriteFrame = sf;
            }
            if (this._winMilestoneLbl) {
                this._winMilestoneLbl.string = `LV ${DataManager.ins.level} BONUS: +1 ${meta.shortName}`;
            }
        } else {
            if (this._winMilestoneNode) this._winMilestoneNode.active = false;
            if (this._winGreenBarTrack) this._winGreenBarTrack.active = true;
        }
        if (this._winNode) this._winNode.active = true;
    }

    public showLose(): void {
        if (this._loseNode) this._loseNode.active = true;
    }

    public openSettings(): void {
        this.refreshSettingsLabels();
        this.refreshPrivacyControls();
        if (this._settingsNode) this._settingsNode.active = true;
    }

    public openPause(): void {
        if (this._pauseLevelLbl) {
            this._pauseLevelLbl.string = `LEVEL ${DataManager.ins.level}`;
        }
        this.refreshSettingsLabels();
        if (this._pauseNode) this._pauseNode.active = true;
    }

    public openGallery(): void {
        this.refreshGalleryModal();
        if (this._galleryNode) this._galleryNode.active = true;
    }

    public hideAll(): void {
        if (this._pauseNode) this._pauseNode.active = false;
        if (this._winNode) this._winNode.active = false;
        if (this._loseNode) this._loseNode.active = false;
        if (this._settingsNode) this._settingsNode.active = false;
        if (this._galleryNode) this._galleryNode.active = false;
    }

    private fitCard(card: Node | null, w: number, h: number, insets: SafeInsets): void {
        if (!card || !card.isValid) return;
        const vis = view.getVisibleSize();
        const screenW = Math.max(360, Math.round(vis.width) || 750);
        const screenH = Math.max(568, Math.round(vis.height) || 1334);
        const availW = Math.max(320, screenW - insets.left - insets.right - 28);
        const availH = Math.max(460, screenH - insets.top - insets.bottom - 54);
        const yOffset = (insets.bottom - insets.top) * 0.35;
        const sc = Math.min(1, availW / w, availH / (h + 46));
        card.setScale(sc, sc, 1);
        card.setPosition(0, yOffset, 0);
    }

    private refreshPrivacyControls(): void {
        if (!this._settingsCard || !this._settingsCard.isValid) return;
        const showAdPrivacy = MonetizationManager.ins.isPrivacyOptionsRequired();
        this._settingsCardHeight = showAdPrivacy ? 648 : 560;

        const cardUi = this._settingsCard.getComponent(UITransform);
        if (cardUi) cardUi.setContentSize(540, this._settingsCardHeight);
        const cardSp = this._settingsCard.getComponent(Sprite);
        const panelSf = ResManager.ins.getUiSprite('ui_panel_cream');
        if (cardSp && panelSf) {
            applySlicedFrame(cardSp, panelSf, 540, this._settingsCardHeight);
        }

        if (showAdPrivacy) {
            this._settingsRibbonNode?.setPosition(0, 312, 0);
            this._settingsCloseNode?.setPosition(230, 280, 0);
            this._soundBtnNode?.setPosition(0, 158, 0);
            this._vibeBtnNode?.setPosition(0, 62, 0);
            this._privacyPolicyBtn?.setPosition(0, -34, 0);
            if (this._adPrivacyBtn) {
                this._adPrivacyBtn.active = true;
                this._adPrivacyBtn.setPosition(0, -130, 0);
            }
            this._settingsVersionNode?.setPosition(0, -236, 0);
        } else {
            this._settingsRibbonNode?.setPosition(0, 268, 0);
            this._settingsCloseNode?.setPosition(230, 236, 0);
            this._soundBtnNode?.setPosition(0, 114, 0);
            this._vibeBtnNode?.setPosition(0, 12, 0);
            this._privacyPolicyBtn?.setPosition(0, -90, 0);
            if (this._adPrivacyBtn) {
                this._adPrivacyBtn.active = false;
            }
            this._settingsVersionNode?.setPosition(0, -196, 0);
        }

        this.fitCard(this._settingsCard, 540, this._settingsCardHeight, this._lastInsets);
    }

    public applyLayout(insets: SafeInsets): void {
        this._lastInsets = { ...insets };
        this.fitCard(this._pauseCard, 540, 640, insets);
        this.fitCard(this._winCard, 580, 720, insets);
        this.fitCard(this._loseCard, 560, 520, insets);
        this.fitCard(this._settingsCard, 540, this._settingsCardHeight, insets);
        this.fitCard(this._galleryCard, 660, 950, insets);
    }

    private updateToggleIcon(btn: Node | null, frameName: string): void {
        if (!btn) return;
        const bgNode = btn.getChildByName('bg') || btn;
        const iconNode = bgNode.getChildByName('icon');
        const sp = iconNode?.getComponent(Sprite);
        const ui = iconNode?.getComponent(UITransform);
        const sf = ResManager.ins.getUiSprite(frameName);
        if (sp && sf) {
            applySlicedFrame(sp, sf, ui ? ui.width : 36, ui ? ui.height : 36);
        }
    }

    private refreshSettingsLabels(): void {
        const on = DataManager.ins.soundEnabled;
        if (this._soundBtnLbl) this._soundBtnLbl.string = `SOUND FX: ${on ? 'ON' : 'OFF'}`;
        setSlicedButtonFrame(this._soundBtnNode, on ? 'btn_pill_pink' : 'btn_pill_muted');
        this.updateToggleIcon(this._soundBtnNode, on ? 'icon_sound_on' : 'icon_sound_off');

        const vibeOn = DataManager.ins.vibrateEnabled;
        if (this._vibeBtnLbl) this._vibeBtnLbl.string = `HAPTICS: ${vibeOn ? 'ON' : 'OFF'}`;
        setSlicedButtonFrame(this._vibeBtnNode, vibeOn ? 'btn_pill_teal' : 'btn_pill_muted');
        this.updateToggleIcon(this._vibeBtnNode, vibeOn ? 'icon_haptic_on' : 'icon_haptic_off');

        if (this._pauseSoundLbl) this._pauseSoundLbl.string = `SFX: ${on ? 'ON' : 'OFF'}`;
        setSlicedButtonFrame(this._pauseSoundNode, on ? 'btn_pill_pink' : 'btn_pill_muted');
        this.updateToggleIcon(this._pauseSoundNode, on ? 'icon_sound_on' : 'icon_sound_off');

        if (this._pauseVibeLbl) this._pauseVibeLbl.string = `HAPTIC: ${vibeOn ? 'ON' : 'OFF'}`;
        setSlicedButtonFrame(this._pauseVibeNode, vibeOn ? 'btn_pill_teal' : 'btn_pill_muted');
        this.updateToggleIcon(this._pauseVibeNode, vibeOn ? 'icon_haptic_on' : 'icon_haptic_off');
    }
}
