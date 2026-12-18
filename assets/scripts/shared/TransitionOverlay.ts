import {
    _decorator,
    BlockInputEvents,
    Canvas,
    Color,
    Component,
    director,
    Graphics,
    Layers,
    Node,
    Tween,
    tween,
    UIOpacity,
    UITransform,
    view,
    Widget,
} from 'cc';

const { ccclass } = _decorator;

export interface TransitionOptions {
    /** Fade-in duration in seconds (default 0.14). */
    fadeIn?: number;
    /** Fade-out duration in seconds (default 0.18). */
    fadeOut?: number;
    /** Extra frames to wait after task finishes so Widget layout & first frame settle (default 2). */
    settleFrames?: number;
    /** Backdrop color (default warm off-white #FAF8F5). */
    color?: Color;
    /** Show minimal spinner only if the task takes longer than this (ms, default 280). */
    spinnerDelayMs?: number;
    /** Spinner accent color (default NORTHEND crimson #E0202E). */
    spinnerColor?: Color;
}

const DEFAULT_BG = new Color(255, 245, 247, 255);
const DEFAULT_SPINNER = new Color(224, 32, 46, 255);

/**
 * Drop-in anti-flicker transition & delayed loading overlay.
 *
 * Eliminates the 1-3 frame flash when switching views, rebuilding levels, or calling
 * `director.loadScene()` by:
 *   1. Fading a full-screen opaque cover over the top of the UI (blocking stray taps)
 *   2. Running your async/sync switch or preloading the next scene underneath
 *   3. Waiting `settleFrames` (default 2) so Widget alignment & textures finish rendering
 *   4. Smoothly fading the cover out
 *
 * If the work takes longer than `spinnerDelayMs` (default 280ms), a minimal rotating
 * vector arc fades in automatically so players know the game is loading.
 */
@ccclass('NorthendTransitionOverlay')
export class TransitionOverlay extends Component {
    private static _instance: TransitionOverlay | null = null;
    private static _busy = false;

    private _opacity!: UIOpacity;
    private _bgGraphics!: Graphics;
    private _spinnerNode!: Node;
    private _spinnerOpacity!: UIOpacity;
    private _spinnerGraphics!: Graphics;
    private _blocker!: BlockInputEvents;
    private _spinning = false;
    private _lastBgHex = '';

    public static get isBusy(): boolean {
        return TransitionOverlay._busy;
    }

    /**
     * Wrap any view switch or level rebuild to prevent visual flicker.
     */
    public static async run<T>(
        task: () => Promise<T> | T,
        opts: TransitionOptions = {},
    ): Promise<T> {
        const inst = TransitionOverlay.ensureInstance();
        if (!inst) {
            return await task();
        }
        return inst.executeTransition(task, opts);
    }

    /**
     * Preload and switch to another Cocos scene without black-screen flicker.
     */
    public static async loadScene(
        sceneName: string,
        opts: TransitionOptions = {},
    ): Promise<void> {
        const inst = TransitionOverlay.ensureInstance(true);
        if (!inst) {
            director.loadScene(sceneName);
            return;
        }
        await inst.executeTransition(async () => {
            await new Promise<void>((resolve, reject) => {
                director.preloadScene(sceneName, (err) => {
                    if (err) {
                        reject(err);
                    } else {
                        resolve();
                    }
                });
            });
            await new Promise<void>((resolve, reject) => {
                const ok = director.loadScene(sceneName, (err) => {
                    if (err) {
                        reject(err);
                    } else {
                        resolve();
                    }
                });
                if (!ok) {
                    reject(new Error(`director.loadScene failed: ${sceneName}`));
                }
            });
        }, opts);
    }

    private static ensureInstance(persist = false): TransitionOverlay | null {
        if (TransitionOverlay._instance && TransitionOverlay._instance.isValid) {
            const inst = TransitionOverlay._instance;
            inst.bringToFront();
            if (persist && inst.node.parent === director.getScene()) {
                director.addPersistRootNode(inst.node);
            }
            return inst;
        }

        const scene = director.getScene();
        if (!scene) return null;

        const canvas = scene.getComponentInChildren(Canvas);
        const parent = canvas ? canvas.node : scene;

        const node = new Node('__NorthendTransitionOverlay__');
        node.layer = Layers.Enum.UI_2D;
        parent.addChild(node);

        const inst = node.addComponent(TransitionOverlay);
        inst.buildVisuals();

        if (persist && parent === scene) {
            director.addPersistRootNode(node);
        }

        TransitionOverlay._instance = inst;
        return inst;
    }

    private buildVisuals(): void {
        const ui = this.node.addComponent(UITransform);
        const vis = view.getVisibleSize();
        ui.setContentSize(Math.max(vis.width, 2400), Math.max(vis.height, 2400));

        const widget = this.node.addComponent(Widget);
        widget.isAlignTop = true;
        widget.isAlignBottom = true;
        widget.isAlignLeft = true;
        widget.isAlignRight = true;
        widget.top = 0;
        widget.bottom = 0;
        widget.left = 0;
        widget.right = 0;

        this._opacity = this.node.addComponent(UIOpacity);
        this._opacity.opacity = 0;

        this._blocker = this.node.addComponent(BlockInputEvents);
        this._blocker.enabled = false;

        this._bgGraphics = this.node.addComponent(Graphics);
        this.redrawBackdrop(DEFAULT_BG);

        // Delayed minimal spinner (vector arc, zero external asset dependency)
        this._spinnerNode = new Node('Spinner');
        this._spinnerNode.layer = Layers.Enum.UI_2D;
        this.node.addChild(this._spinnerNode);
        this._spinnerNode.addComponent(UITransform).setContentSize(96, 96);
        this._spinnerOpacity = this._spinnerNode.addComponent(UIOpacity);
        this._spinnerOpacity.opacity = 0;
        this._spinnerGraphics = this._spinnerNode.addComponent(Graphics);
        this.redrawSpinner(DEFAULT_SPINNER);

        this.node.active = false;
    }

    private redrawBackdrop(color: Color): void {
        const hex = `${color.r},${color.g},${color.b},${color.a}`;
        if (this._lastBgHex === hex) return;
        this._lastBgHex = hex;

        const g = this._bgGraphics;
        g.clear();
        g.fillColor = color;
        // Oversized rect guarantees full coverage across aspect ratio changes & notches
        g.rect(-2000, -2000, 4000, 4000);
        g.fill();
    }

    private redrawSpinner(color: Color): void {
        const g = this._spinnerGraphics;
        g.clear();
        g.lineWidth = 6;
        g.strokeColor = new Color(color.r, color.g, color.b, 55);
        g.circle(0, 0, 26);
        g.stroke();

        g.strokeColor = color;
        g.arc(0, 0, 26, 0, Math.PI * 0.65, false);
        g.stroke();
    }

    private bringToFront(): void {
        if (!this.node.parent) return;
        this.node.setSiblingIndex(this.node.parent.children.length - 1);
    }

    protected update(dt: number): void {
        if (this._spinning && this._spinnerNode.isValid) {
            this._spinnerNode.angle -= dt * 320;
        }
    }

    private async executeTransition<T>(
        task: () => Promise<T> | T,
        opts: TransitionOptions,
    ): Promise<T> {
        // If already transitioning, run task directly under existing cover
        if (TransitionOverlay._busy) {
            return await task();
        }

        TransitionOverlay._busy = true;
        const fadeIn = opts.fadeIn ?? 0.14;
        const fadeOut = opts.fadeOut ?? 0.18;
        const settleFrames = opts.settleFrames ?? 2;
        const bg = opts.color ?? DEFAULT_BG;
        const spinnerDelayMs = opts.spinnerDelayMs ?? 280;
        const spinnerColor = opts.spinnerColor ?? DEFAULT_SPINNER;

        this.redrawBackdrop(bg);
        this.redrawSpinner(spinnerColor);
        this.bringToFront();

        this.node.active = true;
        this._blocker.enabled = true;
        this._spinnerOpacity.opacity = 0;
        this._spinning = false;

        let spinnerTimer: ReturnType<typeof setTimeout> | null = null;
        try {
            await this.fadeTo(255, fadeIn);

            if (spinnerDelayMs >= 0) {
                spinnerTimer = setTimeout(() => {
                    if (!this.isValid) return;
                    this._spinning = true;
                    Tween.stopAllByTarget(this._spinnerOpacity);
                    tween(this._spinnerOpacity).to(0.15, { opacity: 255 }).start();
                }, spinnerDelayMs);
            }

            const result = await task();
            await this.waitFrames(settleFrames);
            return result;
        } finally {
            if (spinnerTimer) {
                clearTimeout(spinnerTimer);
            }
            if (this.isValid) {
                this._spinning = false;
                Tween.stopAllByTarget(this._spinnerOpacity);
                this._spinnerOpacity.opacity = 0;
                await this.fadeTo(0, fadeOut);
                this._blocker.enabled = false;
                this.node.active = false;
            }
            TransitionOverlay._busy = false;
        }
    }

    private fadeTo(target: number, duration: number): Promise<void> {
        Tween.stopAllByTarget(this._opacity);
        if (duration <= 0) {
            this._opacity.opacity = target;
            return Promise.resolve();
        }
        return new Promise((resolve) => {
            tween(this._opacity)
                .to(duration, { opacity: target })
                .call(() => resolve())
                .start();
        });
    }

    private waitFrames(count: number): Promise<void> {
        if (count <= 0) return Promise.resolve();
        return new Promise((resolve) => {
            let remaining = count;
            const tick = () => {
                remaining -= 1;
                if (remaining <= 0) {
                    resolve();
                } else {
                    requestAnimationFrame(tick);
                }
            };
            requestAnimationFrame(tick);
        });
    }
}
