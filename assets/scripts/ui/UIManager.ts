import { _decorator, Component, Node, Tween, tween, UIOpacity, UITransform, Widget } from 'cc';
import { SkillType } from '../core/GameTypes';
import { DataManager } from '../core/DataManager';
import { SafeAreaAdapter, SafeInsets } from '../shared';
import { HudOverlay } from './HudOverlay';
import { MenuScreen } from './MenuScreen';
import { PaintScreen } from './PaintScreen';
import { PopupsController } from './PopupsController';
import { ToastView } from './ToastView';
import { clearUiTargets, getUiTargetNormalized } from './UIKit';

const { ccclass } = _decorator;

export interface UIActions {
    onStartGame: (level: number) => void;
    onRestart: () => void;
    onBackMenu: () => void;
    onNextLevel: () => void;
    onRevive: () => void;
    onUseSkill: (skill: SkillType) => void;
    onCancelSmash?: () => void;
}

@ccclass('UIManager')
export class UIManager extends Component {
    private _actions: UIActions | null = null;
    private _menu = new MenuScreen();
    private _hud = new HudOverlay();
    private _paint = new PaintScreen();
    private _popups = new PopupsController();
    private _toast = new ToastView();
    private _lastWonTotalScrews = 90;
    private _transitionSeq = 0;

    public get collectBoxNode(): Node | null {
        return this._hud.collectBoxNode;
    }

    public build(actions: UIActions): void {
        this._actions = actions;
        this.node.removeAllChildren();
        clearUiTargets();

        const ui = this.node.getComponent(UITransform) || this.node.addComponent(UITransform);
        ui.setContentSize(750, 1334);
        const w = this.node.getComponent(Widget) || this.node.addComponent(Widget);
        w.isAlignTop = w.isAlignBottom = w.isAlignLeft = w.isAlignRight = true;
        w.top = w.bottom = w.left = w.right = 0;
        w.updateAlignment();

        this._hud.build(this.node, {
            onOpenPause: () => this.openPause(),
            onUseSkill: (skill) => this._actions?.onUseSkill(skill),
            onCancelSmash: () => this._actions?.onCancelSmash?.(),
        });

        this._menu.build(this.node, {
            onStartGame: (lv) => this._actions?.onStartGame(lv),
            onOpenSettings: () => this.openSettings(),
            onOpenGallery: () => this.openGallery(),
        });

        this._paint.build(this, this.node, {
            onNextLevel: () => this._actions?.onNextLevel(),
            onOpenGallery: () => this.openGallery(),
            onToast: (msg) => this.showToast(msg),
            onRewardGranted: () => this.refreshHeader(),
        });

        this._popups.build(this.node, {
            onRestart: () => this._actions?.onRestart(),
            onBackMenu: () => this._actions?.onBackMenu(),
            onRevive: () => this._actions?.onRevive(),
            onOpenPaint: () => this.openPaintLayer(),
            onToast: (msg) => this.showToast(msg),
        });

        this._toast.build(this.node);

        // Initial menu render (no transition overlay needed behind StudioSplash)
        this.applyMenuImmediate();
    }

    private ensureOpacity(node: Node): UIOpacity {
        return node.getComponent(UIOpacity) || node.addComponent(UIOpacity);
    }

    private stopScreenTweens(): void {
        for (const node of [this._menu.node, this._hud.node, this._paint.node]) {
            if (!node || !node.isValid) continue;
            const op = node.getComponent(UIOpacity);
            if (op) {
                Tween.stopAllByTarget(op);
            }
        }
    }

    private applyMenuImmediate(): void {
        this.hidePopups();
        this._hud.setActive(false);
        this._menu.setActive(true);
        if (this._menu.node) this.ensureOpacity(this._menu.node).opacity = 255;
        this.refreshHeader();
    }

    public showMenu(): void {
        this._transitionSeq += 1;
        const seq = this._transitionSeq;
        this.stopScreenTweens();
        this.hidePopups();
        this.refreshHeader();

        const menuNode = this._menu.node;
        if (!menuNode) {
            this._hud.setActive(false);
            return;
        }

        const menuOp = this.ensureOpacity(menuNode);
        if (menuNode.active && menuOp.opacity >= 250) {
            menuOp.opacity = 255;
            this._hud.setActive(false);
            return;
        }

        this._menu.setActive(true);
        menuOp.opacity = 0;
        tween(menuOp)
            .to(0.12, { opacity: 255 }, { easing: 'cubicOut' })
            .call(() => {
                if (!this.isValid || seq !== this._transitionSeq) return;
                menuOp.opacity = 255;
                this._hud.setActive(false);
            })
            .start();
    }

    public showGameHUD(levelNumber = DataManager.ins.level): void {
        this._transitionSeq += 1;
        const seq = this._transitionSeq;
        this.stopScreenTweens();

        this._popups.hideAll();
        this._paint.stopShooting();

        this._hud.setActive(true);
        this._hud.setSmashMode(false);
        this._hud.setLevel(levelNumber);
        this.refreshHeader();
        this.setProgress(0);
        if (this._hud.node) {
            this.ensureOpacity(this._hud.node).opacity = 255;
        }

        const fadeOutOverlay = (node: Node | null, deactivate: () => void) => {
            if (!node || !node.active) {
                deactivate();
                if (node && node.isValid) this.ensureOpacity(node).opacity = 255;
                return;
            }
            const op = this.ensureOpacity(node);
            if (op.opacity <= 5) {
                deactivate();
                op.opacity = 255;
                return;
            }
            tween(op)
                .to(0.10, { opacity: 0 }, { easing: 'cubicOut' })
                .call(() => {
                    if (!this.isValid || seq !== this._transitionSeq) return;
                    deactivate();
                    op.opacity = 255;
                })
                .start();
        };

        fadeOutOverlay(this._menu.node, () => this._menu.setActive(false));
        fadeOutOverlay(this._paint.node, () => this._paint.setActive(false));
    }

    public openPaintLayer(): void {
        this._transitionSeq += 1;
        const seq = this._transitionSeq;
        this.stopScreenTweens();
        this._popups.hideAll();
        this._paint.open(this._lastWonTotalScrews);

        const paintNode = this._paint.node;
        if (!paintNode) {
            this._hud.setActive(false);
            return;
        }

        const paintOp = this.ensureOpacity(paintNode);
        paintOp.opacity = 0;
        tween(paintOp)
            .to(0.12, { opacity: 255 }, { easing: 'cubicOut' })
            .call(() => {
                if (!this.isValid || seq !== this._transitionSeq) return;
                paintOp.opacity = 255;
                this._hud.setActive(false);
            })
            .start();
    }

    public showWin(totalScrews = 15, milestoneProp: 'clear' | 'melt' | null = null): void {
        this.hidePopups();
        this._lastWonTotalScrews = totalScrews;
        this._popups.showWin(totalScrews, milestoneProp);
    }

    public showLose(): void {
        this.hidePopups();
        this._popups.showLose();
    }

    public openSettings(): void {
        this._popups.openSettings();
    }

    public openPause(): void {
        this._popups.openPause();
    }

    public openGallery(): void {
        this._popups.openGallery();
    }

    public applySafeArea(topInset: number, bottomInset: number): void {
        const insets = SafeAreaAdapter.getInsets();
        const merged: SafeInsets = {
            top: Math.max(topInset, insets.top),
            bottom: Math.max(bottomInset, insets.bottom),
            left: insets.left,
            right: insets.right,
        };
        this._menu.applyLayout(merged);
        this._hud.applyLayout(merged);
        this._paint.applyLayout(merged);
        this._popups.applyLayout(merged);
    }

    public hidePopups(): void {
        this._paint.setActive(false);
        this._popups.hideAll();
    }

    public setSmashMode(active: boolean): void {
        this._hud.setSmashMode(active);
    }

    public refreshHeader(): void {
        this._menu.refresh();
        this._hud.refreshSkills();
    }

    public setProgress(ratio: number): void {
        this._hud.setProgress(ratio);
    }

    public showToast(msg: string): void {
        this._toast.show(msg);
    }

    public getUiTarget(name: string): { nx: number; ny: number; w: number; h: number } | null {
        return getUiTargetNormalized(name);
    }
}
