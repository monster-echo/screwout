import { Label, Node, Sprite, UITransform, view, Widget } from 'cc';
import { AudioClips, SkillType } from '../core/GameTypes';
import { AudioManager } from '../core/AudioManager';
import { DataManager } from '../core/DataManager';
import { ResManager } from '../core/ResManager';
import { ThemeManager } from '../core/ThemeManager';
import { SafeInsets } from '../shared';
import {
    createAtlasSprite,
    createAtlasSpriteFit,
    createIconButton,
    createLabel,
    createSlicedButton,
    createSlicedPanel,
    bindTap,
    registerUiTarget,
    UI_COLORS,
} from './UIKit';

export interface HudCallbacks {
    onOpenPause: () => void;
    onUseSkill: (skill: SkillType) => void;
    onCancelSmash: () => void;
}

export class HudOverlay {
    private _root: Node | null = null;
    private _pauseBtn: Node | null = null;
    private _lvPill: Node | null = null;
    private _levelLabel: Label | null = null;
    private _boxProgNode: Node | null = null;
    private _collectBoxNode: Node | null = null;
    private _progressLabel: Label | null = null;
    private _smashBanner: Node | null = null;
    private _skillBarNode: Node | null = null;
    private _skillBadgeLabels: Map<SkillType, Label> = new Map();
    private _skillBadgeSprites: Map<SkillType, Sprite> = new Map();

    public get node(): Node | null {
        return this._root;
    }

    public get collectBoxNode(): Node | null {
        return this._collectBoxNode;
    }

    public build(parent: Node, callbacks: HudCallbacks): void {
        this._skillBadgeLabels.clear();
        this._skillBadgeSprites.clear();

        this._root = new Node('GbzMainLayer');
        this._root.setParent(parent);
        this._root.addComponent(UITransform).setContentSize(750, 1334);
        const hW = this._root.addComponent(Widget);
        hW.isAlignTop = hW.isAlignBottom = hW.isAlignLeft = hW.isAlignRight = true;
        hW.top = hW.bottom = hW.left = hW.right = 0;

        // Top-left Pause button (min 88x88 hit target)
        const pauseBtn = createIconButton('btn_pause', this._root, 'icon_pause', 74, 74, () => {
            AudioManager.ins.play(AudioClips.GAME_CLICK);
            callbacks.onOpenPause();
        });
        this._pauseBtn = pauseBtn;
        const pW = pauseBtn.addComponent(Widget);
        pW.isAlignTop = true;
        pW.isAlignLeft = true;
        pW.top = 20;
        pW.left = 20;
        registerUiTarget(['pause', 'btn_pause'], pauseBtn);

        // Top-center capsule "LEVEL N"
        const lvPill = createSlicedPanel('lv_pill', this._root, 'ui_level_pill', 256, 60);
        this._lvPill = lvPill;
        const lW = lvPill.addComponent(Widget);
        lW.isAlignTop = true;
        lW.isAlignHorizontalCenter = true;
        lW.top = 26;
        this._levelLabel = createLabel('lv_label', lvPill, 'LEVEL 1', 26, UI_COLORS.INK_PRIMARY, 200, 40, {
            bold: true,
            wrap: false,
        });
        this._levelLabel.node.setPosition(0, 2, 0);

        // Right-side 3D shipping crate progress
        const boxProg = new Node('c_item');
        this._boxProgNode = boxProg;
        boxProg.setParent(this._root);
        boxProg.addComponent(UITransform).setContentSize(120, 110);
        const bpW = boxProg.addComponent(Widget);
        bpW.isAlignTop = true;
        bpW.isAlignRight = true;
        bpW.top = 365;
        bpW.right = 14;

        const crate = createAtlasSpriteFit('xzx', boxProg, 'crate_back', 110, 80, 'gameplay');
        crate.setPosition(0, 12, 0);
        this._collectBoxNode = crate;

        this._progressLabel = createLabel('prog_lbl', boxProg, '0%', 24, UI_COLORS.INK_PRIMARY, 120, 34, {
            bold: true,
        });
        this._progressLabel.node.setPosition(0, -34, 0);

        // Melt-mode active banner with one-tap CANCEL button (positioned clear of right c_item crate)
        this._smashBanner = createSlicedPanel('SmashBanner', this._root, 'ui_banner_melt', 510, 66, true);
        const smW = this._smashBanner.addComponent(Widget);
        smW.isAlignTop = true;
        smW.isAlignHorizontalCenter = true;
        smW.horizontalCenter = -62;
        smW.top = 398;

        const smTxt = createLabel('SmashTxt', this._smashBanner, 'Tap any cookie to melt!', 22, UI_COLORS.WHITE, 286, 42, {
            bold: true,
            wrap: false,
            outlineHex: UI_COLORS.OUTLINE_CARAMEL,
            outlineWidth: 2,
        });
        smTxt.node.setPosition(-74, 0, 0);

        const cancelBtn = createSlicedButton(
            'btn_cancel_smash',
            this._smashBanner,
            'btn_pill_muted',
            'CANCEL',
            148,
            54,
            () => {
                AudioManager.ins.play(AudioClips.GAME_CLICK);
                callbacks.onCancelSmash();
            },
            {
                fontSize: 18,
                textHex: UI_COLORS.WHITE,
                outlineHex: UI_COLORS.OUTLINE_PLUM,
            },
        );
        cancelBtn.setPosition(160, 0, 0);
        registerUiTarget(['cancel_melt', 'cancel_smash', 'smash_cancel', 'btn_cancel_smash'], cancelBtn);
        this._smashBanner.active = false;

        // Bottom 3 ceramic booster skill cards (+1 SLOT / CLEAR / MELT)
        const skillBar = new Node('skills');
        this._skillBarNode = skillBar;
        skillBar.setParent(this._root);
        skillBar.addComponent(UITransform).setContentSize(960, 216);
        const sbW = skillBar.addComponent(Widget);
        sbW.isAlignBottom = true;
        sbW.isAlignHorizontalCenter = true;
        sbW.bottom = 26;

        const skillConfigs: {
            name: string;
            aliases: string[];
            type: SkillType;
            label: string;
            iconSprite: string;
            x: number;
        }[] = [
            {
                name: 'btn_skill_core',
                aliases: ['skill_slot', 'slot', 'btn_skill_core'],
                type: SkillType.UNLOCK_SLOT,
                label: '+1 SLOT',
                iconSprite: 'icon_skill_slot',
                x: -320,
            },
            {
                name: 'btn_skill_screw',
                aliases: ['skill_clear', 'clear', 'btn_skill_screw'],
                type: SkillType.CLEAR_TRAY,
                label: 'CLEAR',
                iconSprite: 'icon_skill_clear',
                x: 0,
            },
            {
                name: 'btn_skill_board',
                aliases: ['skill_melt', 'melt', 'smash', 'btn_skill_board'],
                type: SkillType.SMASH_BOARD,
                label: 'MELT',
                iconSprite: 'icon_skill_melt',
                x: 320,
            },
        ];

        for (const cfg of skillConfigs) {
            const btn = createSlicedPanel(cfg.name, skillBar, 'btn_skill_card', 224, 216);
            btn.setPosition(cfg.x, 0, 0);

            const icon = createAtlasSpriteFit('icon', btn, cfg.iconSprite, 108, 108, 'ui');
            icon.setPosition(0, 30, 0);

            const txtLbl = createLabel('txt', btn, cfg.label, 28, UI_COLORS.INK_PRIMARY, 188, 38, {
                bold: true,
            });
            txtLbl.node.setPosition(0, -58, 0);

            const badge = createAtlasSprite('plus', btn, 'icon_count_badge', 72, 72, 'ui');
            badge.setPosition(90, 86, 0);
            const badgeSp = badge.getComponent(Sprite);
            if (badgeSp) this._skillBadgeSprites.set(cfg.type, badgeSp);

            const countLbl = createLabel('cnt', badge, '1', 28, UI_COLORS.WHITE, 68, 38, {
                bold: true,
                outlineHex: UI_COLORS.OUTLINE_PLUM,
                outlineWidth: 2,
            });
            countLbl.node.setPosition(0, 2, 0);
            this._skillBadgeLabels.set(cfg.type, countLbl);

            bindTap(btn, () => {
                AudioManager.ins.play(AudioClips.GAME_CLICK);
                callbacks.onUseSkill(cfg.type);
            });
            registerUiTarget(cfg.aliases, btn);
        }

        this.applyLayout({ top: 0, bottom: 0, left: 0, right: 0 });
    }

    public setActive(active: boolean): void {
        if (this._root) this._root.active = active;
    }

    public setLevel(levelNumber: number): void {
        if (this._levelLabel) {
            this._levelLabel.string = `LEVEL ${levelNumber}`;
        }
    }

    public setProgress(ratio: number): void {
        const pct = Math.round(Math.max(0, Math.min(1, ratio)) * 100);
        if (this._progressLabel) {
            this._progressLabel.string = `${pct}%`;
        }
    }

    public setSmashMode(active: boolean): void {
        if (this._smashBanner) {
            this._smashBanner.active = active;
        }
    }

    public refreshSkills(): void {
        const dm = DataManager.ins;
        const types: SkillType[] = [SkillType.UNLOCK_SLOT, SkillType.CLEAR_TRAY, SkillType.SMASH_BOARD];
        for (const t of types) {
            const lbl = this._skillBadgeLabels.get(t);
            const sp = this._skillBadgeSprites.get(t);
            if (!lbl) continue;
            const cnt = dm.getSkillCount(t);
            lbl.string = cnt > 0 ? String(cnt) : 'AD';
            lbl.node.active = cnt > 0;
            if (sp) {
                const sf = ResManager.ins.getUiSprite(cnt > 0 ? 'icon_count_badge' : 'icon_ad_badge');
                if (sf) {
                    sp.sizeMode = Sprite.SizeMode.CUSTOM;
                    sp.spriteFrame = sf;
                }
                const ui = sp.node.getComponent(UITransform);
                if (ui) ui.setContentSize(cnt > 0 ? 72 : 90, cnt > 0 ? 72 : 64);
            }
        }
        const crateSp = this._collectBoxNode?.getComponent(Sprite);
        const crateSf = ThemeManager.ins.getCrateBackSprite();
        if (crateSp && crateSf) {
            crateSp.sizeMode = Sprite.SizeMode.CUSTOM;
            crateSp.spriteFrame = crateSf;
        }
    }

    public applyLayout(insets: SafeInsets): void {
        const top = Math.max(0, Math.min(84, Math.round(insets.top)));
        const bot = Math.max(0, Math.min(64, Math.round(insets.bottom)));
        const left = Math.max(0, Math.round(insets.left));
        const right = Math.max(0, Math.round(insets.right));
        const compact = Math.round(view.getVisibleSize().height) < 1200;

        const pW = this._pauseBtn?.getComponent(Widget);
        if (pW) {
            pW.top = 18 + top;
            pW.left = 18 + left;
            pW.updateAlignment();
        }
        const lW = this._lvPill?.getComponent(Widget);
        if (lW) {
            lW.top = 26 + top;
            lW.updateAlignment();
        }
        const bpW = this._boxProgNode?.getComponent(Widget);
        if (bpW) {
            bpW.top = (compact ? 92 : 365) + top;
            bpW.right = 14 + right;
            bpW.updateAlignment();
        }
        const smW = this._smashBanner?.getComponent(Widget);
        if (smW) {
            smW.top = (compact ? 300 : 398) + top;
            smW.horizontalCenter = compact ? 0 : -62;
            smW.updateAlignment();
        }
        if (this._skillBarNode) {
            const skillScale = compact ? 0.54 : 0.62;
            this._skillBarNode.setScale(skillScale, skillScale, 1);
            const sbW = this._skillBarNode.getComponent(Widget);
            if (sbW) {
                sbW.bottom = (compact ? 18 : 26) + bot;
                sbW.updateAlignment();
            }
        }
    }
}
