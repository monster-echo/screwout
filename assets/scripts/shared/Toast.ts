import {
    _decorator,
    Canvas,
    Color,
    Component,
    director,
    Graphics,
    Label,
    Layers,
    Node,
    Tween,
    tween,
    UIOpacity,
    UITransform,
    Vec3,
    view,
} from 'cc';

const { ccclass } = _decorator;

/**
 * Zero-asset floating toast pill for instant non-blocking feedback
 * (e.g. "Ad loading, please try again" / "Saved").
 */
@ccclass('NorthendToast')
export class Toast extends Component {
    private static _activeNode: Node | null = null;

    public static show(message: string, durationSec = 1.6): void {
        const scene = director.getScene();
        if (!scene) return;
        const canvas = scene.getComponentInChildren(Canvas);
        const parent = canvas ? canvas.node : scene;

        // Replace any currently visible toast cleanly so messages never pile up
        if (Toast._activeNode && Toast._activeNode.isValid) {
            Tween.stopAllByTarget(Toast._activeNode);
            const prevOp = Toast._activeNode.getComponent(UIOpacity);
            if (prevOp) Tween.stopAllByTarget(prevOp);
            Toast._activeNode.destroy();
            Toast._activeNode = null;
        }

        const vis = view.getVisibleSize();
        const maxW = Math.min(vis.width - 80, 560);
        const fontSize = 26;
        const estW = Math.min(maxW, Math.max(200, message.length * fontSize * 0.85 + 64));
        const pillH = 66;

        const node = new Node('__NorthendToast__');
        node.layer = Layers.Enum.UI_2D;
        parent.addChild(node);
        node.setSiblingIndex(parent.children.length - 1);
        Toast._activeNode = node;

        const startY = -vis.height * 0.28;
        node.setPosition(0, startY - 18, 0);
        node.addComponent(UITransform).setContentSize(estW, pillH);

        const opacity = node.addComponent(UIOpacity);
        opacity.opacity = 0;

        const bg = node.addComponent(Graphics);
        bg.fillColor = new Color(22, 24, 30, 230);
        bg.roundRect(-estW / 2, -pillH / 2, estW, pillH, pillH / 2);
        bg.fill();

        const lblNode = new Node('Label');
        lblNode.layer = Layers.Enum.UI_2D;
        const lblUi = lblNode.addComponent(UITransform);
        lblUi.setContentSize(estW - 40, pillH);
        const lbl = lblNode.addComponent(Label);
        lbl.overflow = Label.Overflow.SHRINK;
        lbl.string = message;
        lbl.fontSize = fontSize;
        lbl.lineHeight = fontSize + 8;
        lbl.color = Color.WHITE;
        lbl.horizontalAlign = Label.HorizontalAlign.CENTER;
        lbl.verticalAlign = Label.VerticalAlign.CENTER;
        lblUi.setContentSize(estW - 40, pillH);
        node.addChild(lblNode);

        tween(opacity)
            .to(0.16, { opacity: 255 })
            .delay(durationSec)
            .to(0.22, { opacity: 0 })
            .call(() => {
                if (Toast._activeNode === node) Toast._activeNode = null;
                if (node.isValid) node.destroy();
            })
            .start();

        tween(node)
            .to(0.18, { position: new Vec3(0, startY, 0) }, { easing: 'cubicOut' })
            .start();
    }
}
