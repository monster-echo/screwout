import { _decorator, Component, screen, sys, view, Widget } from 'cc';

const { ccclass, property } = _decorator;

export interface SafeInsets {
    top: number;
    bottom: number;
    left: number;
    right: number;
}

/**
 * Unified notch / Dynamic Island / home-indicator safe area adapter.
 *
 * Attach to any full-screen UI root (with a Widget component) or call
 * `SafeAreaAdapter.getInsets()` from code-built UIs.
 */
@ccclass('NorthendSafeAreaAdapter')
export class SafeAreaAdapter extends Component {
    @property
    public applyTop = true;

    @property
    public applyBottom = true;

    @property
    public applyHorizontal = true;

    @property
    public extraTop = 0;

    @property
    public extraBottom = 0;

    private _onResizeBound = () => this.apply();

    protected onEnable(): void {
        this.apply();
        screen.on('window-resize', this._onResizeBound, this);
        screen.on('orientation-change', this._onResizeBound, this);
    }

    protected onDisable(): void {
        screen.off('window-resize', this._onResizeBound, this);
        screen.off('orientation-change', this._onResizeBound, this);
    }

    /**
     * Compute safe insets in current Cocos visible-design coordinates.
     */
    public static getInsets(): SafeInsets {
        const vis = view.getVisibleSize();
        const safe = sys.getSafeAreaRect();
        if (!safe || safe.width <= 0 || safe.height <= 0) {
            return { top: 0, bottom: 0, left: 0, right: 0 };
        }
        const left = Math.max(0, safe.x);
        const bottom = Math.max(0, safe.y);
        const right = Math.max(0, vis.width - (safe.x + safe.width));
        const top = Math.max(0, vis.height - (safe.y + safe.height));
        return { top, bottom, left, right };
    }

    public apply(): void {
        const widget = this.getComponent(Widget) || this.addComponent(Widget);
        const insets = SafeAreaAdapter.getInsets();

        if (this.applyTop) {
            widget.isAlignTop = true;
            widget.top = insets.top + this.extraTop;
        }
        if (this.applyBottom) {
            widget.isAlignBottom = true;
            widget.bottom = insets.bottom + this.extraBottom;
        }
        if (this.applyHorizontal) {
            widget.isAlignLeft = true;
            widget.isAlignRight = true;
            widget.left = insets.left;
            widget.right = insets.right;
        }
        widget.updateAlignment();
    }
}
