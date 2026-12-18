import {
    BlockInputEvents,
    Canvas,
    Color,
    director,
    Label,
    LabelOutline,
    Node,
    Sprite,
    SpriteFrame,
    UIOpacity,
    UITransform,
    Vec3,
    Widget,
} from 'cc';
import { getVerticalFillRatio, PixelArtDef } from '../core/PixelGalleryLogic';
import { ResManager } from '../core/ResManager';

export const UI_COLORS = {
    INK_PRIMARY: '#4A1530',
    INK_SECONDARY: '#832B52',
    INK_MUTED: '#7A425B',
    WHITE: '#FFFFFF',
    PEGBOARD_BG: '#FFF9F2',
    DIMMER_PLUM: '#3B0A24',
    CREAM_BACKDROP: '#FFF5F7',
    OUTLINE_PLUM: '#4A1530',
    OUTLINE_CARAMEL: '#6B2506',
    OUTLINE_FOREST: '#0A4F34',
} as const;

export type AtlasSource = 'ui' | 'gameplay' | 'bg';

export interface LabelOptions {
    bold?: boolean;
    wrap?: boolean;
    outlineHex?: string;
    outlineWidth?: number;
    overflow?: Label['overflow'];
    align?: Label['horizontalAlign'];
}

export interface SlicedButtonOptions {
    fontSize?: number;
    textHex?: string;
    outlineHex?: string;
    iconFrame?: string;
    iconSize?: number;
    iconSide?: 'left' | 'right';
}

const _targetRegistry = new Map<string, Node[]>();

export function clearUiTargets(): void {
    _targetRegistry.clear();
}

export function registerUiTarget(aliases: string | string[], node: Node): void {
    const list = Array.isArray(aliases) ? aliases : [aliases];
    for (const raw of list) {
        const key = raw.toLowerCase();
        const existing = _targetRegistry.get(key) || [];
        if (!existing.includes(node)) {
            existing.push(node);
            _targetRegistry.set(key, existing);
        }
    }
}

export function isNodeEffectivelyVisible(node: Node): boolean {
    if (!node || !node.isValid || !node.activeInHierarchy) return false;
    if (Math.abs(node.worldScale.x) <= 0.01 || Math.abs(node.worldScale.y) <= 0.01) return false;
    let cur: Node | null = node;
    while (cur) {
        const op = cur.getComponent(UIOpacity);
        if (op && op.enabled && op.opacity <= 5) return false;
        cur = cur.parent;
    }
    return true;
}

export function getUiTargetNormalized(
    name: string,
): { nx: number; ny: number; w: number; h: number } | null {
    const nodes = _targetRegistry.get(name.toLowerCase());
    if (!nodes || nodes.length === 0) return null;

    const scene = director.getScene();
    const canvas = scene?.getComponentInChildren(Canvas);
    const canvasUi = canvas?.node.getComponent(UITransform);
    if (!canvasUi || canvasUi.width <= 0 || canvasUi.height <= 0) return null;

    for (let i = nodes.length - 1; i >= 0; i--) {
        const node = nodes[i];
        if (!isNodeEffectivelyVisible(node)) continue;
        const ui = node.getComponent(UITransform);
        if (!ui) continue;
        const worldPos = ui.convertToWorldSpaceAR(Vec3.ZERO);
        const local = canvasUi.convertToNodeSpaceAR(worldPos);
        const nx = (local.x + canvasUi.width * canvasUi.anchorX) / canvasUi.width;
        const ny = (local.y + canvasUi.height * canvasUi.anchorY) / canvasUi.height;
        return {
            nx,
            ny,
            w: ui.width * node.worldScale.x / canvasUi.width,
            h: ui.height * node.worldScale.y / canvasUi.height,
        };
    }
    return null;
}

export function getSpriteFrameFromSource(name: string, source: AtlasSource = 'ui'): SpriteFrame | null {
    if (source === 'gameplay') return ResManager.ins.getGameplaySprite(name);
    if (source === 'bg') return ResManager.ins.getBgSprite(name);
    return ResManager.ins.getUiSprite(name) || ResManager.ins.getGameplaySprite(name);
}

export function createAtlasSprite(
    name: string,
    parent: Node,
    frameName: string,
    w: number,
    h: number,
    source: AtlasSource = 'ui',
): Node {
    const node = new Node(name);
    node.setParent(parent);
    const ui = node.addComponent(UITransform);
    ui.setContentSize(w, h);
    const sp = node.addComponent(Sprite);
    sp.sizeMode = Sprite.SizeMode.CUSTOM;
    const sf = getSpriteFrameFromSource(frameName, source);
    if (sf) sp.spriteFrame = sf;
    return node;
}

export function createAtlasSpriteFit(
    name: string,
    parent: Node,
    frameName: string,
    maxW: number,
    maxH: number,
    source: AtlasSource = 'ui',
): Node {
    const sf = getSpriteFrameFromSource(frameName, source);
    let w = maxW;
    let h = maxH;
    if (sf && sf.originalSize.width > 0 && sf.originalSize.height > 0) {
        const sc = Math.min(maxW / sf.originalSize.width, maxH / sf.originalSize.height);
        w = Math.max(1, Math.round(sf.originalSize.width * sc));
        h = Math.max(1, Math.round(sf.originalSize.height * sc));
    }
    return createAtlasSprite(name, parent, frameName, w, h, source);
}

export function applySlicedFrame(sp: Sprite, sf: SpriteFrame | null, targetW: number, targetH: number): void {
    sp.sizeMode = Sprite.SizeMode.CUSTOM;
    if (!sf) return;
    sp.spriteFrame = sf;
    const hCap = (sf.insetLeft || 0) + (sf.insetRight || 0);
    const vCap = (sf.insetTop || 0) + (sf.insetBottom || 0);
    const hasInsets = hCap > 0 || vCap > 0;
    if (hasInsets && hCap < targetW && vCap < targetH) {
        sp.type = Sprite.Type.SLICED;
    } else {
        sp.type = Sprite.Type.SIMPLE;
    }
}

export function createSlicedPanel(
    name: string,
    parent: Node,
    frameName: string,
    w: number,
    h: number,
    blockInput = false,
): Node {
    const node = new Node(name);
    node.setParent(parent);
    const ui = node.addComponent(UITransform);
    ui.setContentSize(w, h);
    const sp = node.addComponent(Sprite);
    const sf = ResManager.ins.getUiSprite(frameName);
    applySlicedFrame(sp, sf, w, h);
    if (blockInput) {
        node.addComponent(BlockInputEvents);
    }
    return node;
}

export function createDimmer(
    name: string,
    parent: Node,
    hex: string = UI_COLORS.DIMMER_PLUM,
    alpha = 165,
    blockInput = true,
): Node {
    const root = new Node(name);
    root.setParent(parent);
    const ui = root.addComponent(UITransform);
    ui.setContentSize(750, 1334);
    const rootW = root.addComponent(Widget);
    rootW.isAlignTop = rootW.isAlignBottom = rootW.isAlignLeft = rootW.isAlignRight = true;
    rootW.top = rootW.bottom = rootW.left = rootW.right = 0;

    if (blockInput) {
        root.addComponent(BlockInputEvents);
    }

    const bg = new Node('dimmer_bg');
    bg.setParent(root);
    bg.addComponent(UITransform).setContentSize(750, 1334);
    const bgW = bg.addComponent(Widget);
    bgW.isAlignTop = bgW.isAlignBottom = bgW.isAlignLeft = bgW.isAlignRight = true;
    bgW.top = bgW.bottom = bgW.left = bgW.right = 0;

    const sp = bg.addComponent(Sprite);
    sp.sizeMode = Sprite.SizeMode.CUSTOM;
    const dimmerSf = ResManager.ins.getUiSprite('ui_dimmer_2x2');
    if (dimmerSf) {
        sp.spriteFrame = dimmerSf;
        sp.type = Sprite.Type.SIMPLE;
    }
    const col = new Color().fromHEX(hex);
    col.a = alpha;
    sp.color = col;

    return root;
}

export function createLabel(
    name: string,
    parent: Node,
    text: string,
    fontSize = 28,
    colorHex: string = UI_COLORS.INK_PRIMARY,
    w = 300,
    h = 44,
    opts: LabelOptions = {},
): Label {
    const node = new Node(name);
    const ui = node.addComponent(UITransform);
    ui.setContentSize(w, h);

    // Configure Label while node is unparented (inactiveInHierarchy) so Label.onEnable()
    // never fires with default Overflow.NONE + 'label' and clobbers UITransform to 91.72x50.4.
    const lbl = node.addComponent(Label);
    const font = ResManager.ins.getUiFont();
    if (font) {
        lbl.useSystemFont = false;
        lbl.font = font;
    } else {
        lbl.useSystemFont = true;
    }
    lbl.overflow = opts.overflow ?? Label.Overflow.SHRINK;
    lbl.string = text;
    lbl.fontSize = fontSize;
    lbl.lineHeight = fontSize + 8;
    lbl.isBold = opts.bold ?? true;
    lbl.enableWrapText = opts.wrap ?? false;
    lbl.color = new Color().fromHEX(colorHex);
    lbl.horizontalAlign = opts.align ?? Label.HorizontalAlign.CENTER;
    lbl.verticalAlign = Label.VerticalAlign.CENTER;

    const outlineWidth = opts.outlineWidth ?? 2;
    if (opts.outlineHex && outlineWidth > 0) {
        const outline = node.addComponent(LabelOutline);
        outline.color = new Color().fromHEX(opts.outlineHex);
        outline.width = outlineWidth;
    }

    ui.setContentSize(w, h);
    node.setParent(parent);

    return lbl;
}

export function bindTap(node: Node, onClick: () => void): void {
    const ui = node.getComponent(UITransform) || node.addComponent(UITransform);
    if (ui.width < 88 || ui.height < 88) {
        ui.setContentSize(Math.max(88, ui.width), Math.max(88, ui.height));
    }
    node.on(Node.EventType.TOUCH_START, () => node.setScale(0.94, 0.94, 1));
    node.on(Node.EventType.TOUCH_CANCEL, () => node.setScale(Vec3.ONE));
    node.on(Node.EventType.TOUCH_END, () => {
        node.setScale(Vec3.ONE);
        onClick();
    });
}

export function createIconButton(
    name: string,
    parent: Node,
    frameName: string,
    visW: number,
    visH: number,
    onClick: () => void,
): Node {
    const hitW = Math.max(88, visW);
    const hitH = Math.max(88, visH);
    const root = new Node(name);
    root.setParent(parent);
    root.addComponent(UITransform).setContentSize(hitW, hitH);

    const icon = createAtlasSpriteFit('icon', root, frameName, visW, visH, 'ui');
    icon.setPosition(0, 0, 0);
    bindTap(root, onClick);
    return root;
}

export function createSlicedButton(
    name: string,
    parent: Node,
    frameName: string,
    text: string,
    w: number,
    h: number,
    onClick: () => void,
    opts: SlicedButtonOptions = {},
): Node {
    const finalW = Math.max(88, w);
    const finalH = Math.max(52, h);

    const btn = new Node(name);
    btn.setParent(parent);
    const ui = btn.addComponent(UITransform);
    ui.setContentSize(finalW, Math.max(88, finalH) === 88 && finalH < 88 ? finalH : finalH);

    // Keep visual pill size exact (>= 52px tall), and if shorter than 88px use a transparent hit pad child/self
    // Note: for 52px..87px pills, we keep visual sprite as child and expand hit UITransform to min 88px height
    const needsPad = finalH < 88;
    const visualNode = needsPad ? new Node('bg') : btn;
    if (needsPad) {
        visualNode.setParent(btn);
        visualNode.addComponent(UITransform).setContentSize(finalW, finalH);
        ui.setContentSize(finalW, 88);
    } else {
        ui.setContentSize(finalW, finalH);
    }

    const sp = visualNode.addComponent(Sprite);
    const sf = ResManager.ins.getUiSprite(frameName) || ResManager.ins.getUiSprite('btn_pill_pink');
    applySlicedFrame(sp, sf, finalW, finalH);

    const fontSize = opts.fontSize ?? 26;
    const textHex = opts.textHex ?? UI_COLORS.WHITE;
    const outlineHex = opts.outlineHex ?? UI_COLORS.OUTLINE_PLUM;

    // Clear 9-slice rounded caps + gold trim/filigree cleanly inside trimmed pill bounds
    const capLeft = Math.max(26, sf?.insetLeft || 28);
    const capRight = Math.max(26, sf?.insetRight || 28);
    const sidePadL = Math.min(48, Math.max(capLeft + 2, Math.round(finalH * 0.44)));
    const sidePadR = Math.min(48, Math.max(capRight + 2, Math.round(finalH * 0.44)));

    let labelOffsetX = 0;
    let labelW = Math.max(72, finalW - sidePadL - sidePadR);
    if (opts.iconFrame) {
        const iconSz = opts.iconSize ?? Math.round(finalH * 0.48);
        const icon = createAtlasSpriteFit('icon', visualNode, opts.iconFrame, iconSz, iconSz, 'ui');
        const side = opts.iconSide ?? 'left';
        const isCompact = finalW <= 250;
        const iconGap = isCompact ? 6 : 12;
        if (side === 'left') {
            const edgePad = Math.min(42, Math.max(capLeft + (isCompact ? 2 : 4), Math.round(finalH * 0.46)));
            icon.setPosition(-finalW * 0.5 + edgePad + iconSz * 0.5, 0, 0);
            const leftBound = -finalW * 0.5 + edgePad + iconSz + iconGap;
            const rightBound = finalW * 0.5 - (isCompact ? capRight : sidePadR);
            labelOffsetX = Math.round((leftBound + rightBound) * 0.5);
            labelW = Math.max(72, Math.round(rightBound - leftBound));
        } else {
            const edgePad = Math.min(42, Math.max(capRight + (isCompact ? 2 : 4), Math.round(finalH * 0.46)));
            icon.setPosition(finalW * 0.5 - edgePad - iconSz * 0.5, 0, 0);
            const leftBound = -finalW * 0.5 + (isCompact ? capLeft : sidePadL);
            const rightBound = finalW * 0.5 - edgePad - iconSz - iconGap;
            labelOffsetX = Math.round((leftBound + rightBound) * 0.5);
            labelW = Math.max(72, Math.round(rightBound - leftBound));
        }
    }

    const lbl = createLabel('label', visualNode, text, fontSize, textHex, labelW, finalH - 10, {
        bold: true,
        wrap: false,
        outlineHex,
        outlineWidth: outlineHex ? 2 : 0,
    });
    lbl.node.setPosition(labelOffsetX, 2, 0);

    bindTap(btn, onClick);
    return btn;
}

export function setSlicedButtonFrame(btn: Node | null, frameName: string): void {
    if (!btn || !btn.isValid) return;
    const bgNode = btn.getChildByName('bg') || btn;
    const sp = bgNode.getComponent(Sprite);
    const ui = bgNode.getComponent(UITransform);
    if (!sp || !ui) return;
    const sf = ResManager.ins.getUiSprite(frameName);
    applySlicedFrame(sp, sf, ui.width, ui.height);
}

export function drawHDArtInFrame(
    canvasNode: Node,
    art: PixelArtDef,
    filledCount: number,
    sizePx: number,
): Sprite | null {
    canvasNode.removeAllChildren();
    const pegBg = sizePx < 180
        ? createAtlasSprite('peg_bg', canvasNode, 'ui_dimmer_2x2', sizePx, sizePx, 'ui')
        : createSlicedPanel('peg_bg', canvasNode, 'ui_panel_tint', sizePx, sizePx);
    const pegSp = pegBg.getComponent(Sprite);
    if (pegSp) {
        pegSp.color = new Color().fromHEX(UI_COLORS.PEGBOARD_BG);
    }

    const artSize = Math.round(sizePx * 0.9);

    const outlineSf = ResManager.ins.getPaintSprite(`art_${art.id}_outline`);
    if (outlineSf) {
        const oNode = new Node('outline');
        oNode.setParent(canvasNode);
        oNode.addComponent(UITransform).setContentSize(artSize, artSize);
        const oSp = oNode.addComponent(Sprite);
        oSp.sizeMode = Sprite.SizeMode.CUSTOM;
        oSp.spriteFrame = outlineSf;
    }

    const finishSf = ResManager.ins.getPaintSprite(`art_${art.id}_finish`);
    if (!finishSf) return null;

    const fNode = new Node('finish');
    fNode.setParent(canvasNode);
    fNode.addComponent(UITransform).setContentSize(artSize, artSize);
    const fSp = fNode.addComponent(Sprite);
    fSp.sizeMode = Sprite.SizeMode.CUSTOM;
    fSp.spriteFrame = finishSf;
    fSp.type = Sprite.Type.FILLED;
    fSp.fillType = Sprite.FillType.VERTICAL;
    fSp.fillStart = 1;
    fSp.fillRange = -getVerticalFillRatio(art, filledCount);
    return fSp;
}
