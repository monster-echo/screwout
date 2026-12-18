import { Label, Node, Tween, tween, UIOpacity, UITransform, Vec3 } from 'cc';
import { createLabel, createSlicedPanel, UI_COLORS } from './UIKit';

export class ToastView {
    private _node: Node | null = null;
    private _label: Label | null = null;
    private _opacity: UIOpacity | null = null;

    public build(parent: Node): void {
        this._node = createSlicedPanel('Toast', parent, 'ui_toast_pill', 500, 68);
        this._node.setPosition(0, 140, 0);
        this._opacity = this._node.addComponent(UIOpacity);
        this._opacity.opacity = 0;
        this._label = createLabel('ToastLbl', this._node, '', 22, UI_COLORS.WHITE, 460, 48, {
            bold: true,
            outlineHex: UI_COLORS.OUTLINE_PLUM,
            outlineWidth: 2,
        });
        this._node.active = false;
    }

    public show(msg: string): void {
        if (!this._node || !this._label || !this._opacity) return;
        this._label.string = msg;
        const estW = Math.min(640, Math.max(300, msg.length * 15 + 88));
        const ui = this._node.getComponent(UITransform);
        if (ui) ui.setContentSize(estW, 68);
        const lblUi = this._label.node.getComponent(UITransform);
        if (lblUi) lblUi.setContentSize(estW - 64, 48);

        Tween.stopAllByTarget(this._node);
        Tween.stopAllByTarget(this._opacity);

        this._node.active = true;
        this._node.setSiblingIndex((this._node.parent?.children.length ?? 1) - 1);
        this._node.setScale(0.92, 0.92, 1);
        this._opacity.opacity = 255;

        tween(this._node)
            .to(0.16, { scale: Vec3.ONE }, { easing: 'backOut' })
            .start();

        tween(this._opacity)
            .delay(1.3)
            .to(0.32, { opacity: 0 })
            .call(() => {
                if (this._node) this._node.active = false;
            })
            .start();
    }
}
