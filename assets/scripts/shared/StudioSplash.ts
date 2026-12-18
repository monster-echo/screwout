import {
    _decorator,
    BlockInputEvents,
    Canvas,
    Color,
    Component,
    director,
    Graphics,
    Label,
    Layers,
    Node,
    sys,
    tween,
    UIOpacity,
    UITransform,
    Vec3,
    view,
    Widget,
} from 'cc';
import { SafeAreaAdapter } from './SafeAreaAdapter';

const { ccclass } = _decorator;

export interface StudioSplashOptions {
    /** 'light' (#FAF8F5) or 'dark' (#11141A). Default 'light'. */
    theme?: 'light' | 'dark';
    /**
     * 'auto' (default): uses 'cn' on WeChat/Douyin/Alipay/Kuaishou mini-games, 'global' elsewhere.
     * 'global': pure English NORTHEND GAMES.
     * 'cn': adds 终北科技 subtitle.
     */
    region?: 'auto' | 'global' | 'cn';
    /** Optional custom background color to match game first screen seamlessly. */
    bgColor?: Color;
    /** Hold time after entrance animation completes (seconds; defaults to 0.25 on mini-games, 0.45 elsewhere). */
    holdDuration?: number;
    /** Fade-out duration (seconds, default 0.24). */
    fadeOutDuration?: number;
    /** Optional async init task to run in parallel while the splash animates. */
    preloadTask?: () => Promise<void>;
    /** Allow player tap to skip after entrance finishes (default true). */
    tapToSkip?: boolean;
    /**
     * Show compact CN Healthy Gaming Advisory at the bottom safe area.
     * Defaults to true on domestic mini-games when region resolves to 'cn', false otherwise.
     */
    showCnHealthNotice?: boolean;
}

const BG_LIGHT = new Color(250, 248, 245, 255);
const BG_DARK = new Color(17, 20, 26, 255);
const CRIMSON_LIGHT = new Color(224, 32, 46, 255);
const CRIMSON_DARK = new Color(238, 44, 58, 255);
const INK_LIGHT_BG = new Color(22, 24, 30, 255);
const INK_DARK_BG = new Color(244, 246, 250, 255);
const MUTED_LIGHT_BG = new Color(118, 126, 138, 255);
const MUTED_DARK_BG = new Color(150, 158, 174, 255);

/**
 * Animated NORTHEND GAMES (Nintendo/Riot style) studio intro splash.
 *
 * Zero external assets required: renders crisp vector capsule + Polaris star + typography
 * at 60fps across iOS, Android, Web, WeChat & Douyin Mini Games.
 *
 * Typical usage in your boot script's `start()`:
 * ```ts
 * await StudioSplash.play({
 *     theme: 'light',
 *     region: 'global',
 *     preloadTask: async () => { await loadInitialResources(); },
 * });
 * ```
 */
@ccclass('NorthendStudioSplash')
export class StudioSplash extends Component {
    private static _playedThisSession = false;

    public static async play(opts: StudioSplashOptions = {}): Promise<void> {
        // Avoid replaying if returning to main scene in the same session
        if (StudioSplash._playedThisSession) {
            if (opts.preloadTask) {
                await opts.preloadTask();
            }
            return;
        }
        StudioSplash._playedThisSession = true;

        const scene = director.getScene();
        if (!scene) {
            if (opts.preloadTask) await opts.preloadTask();
            return;
        }
        const canvas = scene.getComponentInChildren(Canvas);
        const parent = canvas ? canvas.node : scene;

        const root = new Node('__NorthendStudioSplash__');
        root.layer = Layers.Enum.UI_2D;
        parent.addChild(root);
        root.setSiblingIndex(parent.children.length - 1);

        const comp = root.addComponent(StudioSplash);
        await comp.runAnimation(opts);
    }

    /** Reset session flag (useful for debug replay). */
    public static resetSession(): void {
        StudioSplash._playedThisSession = false;
    }

    /** Detect WeChat / Douyin / Alipay / Kuaishou mini-game runtime. */
    public static isMiniGameEnv(): boolean {
        const p = sys.platform;
        if (
            p === sys.Platform.WECHAT_GAME ||
            p === sys.Platform.BYTEDANCE_MINI_GAME ||
            p === sys.Platform.ALIPAY_MINI_GAME
        ) {
            return true;
        }
        const g = globalThis as Record<string, unknown>;
        return (
            typeof g.wx !== 'undefined' ||
            typeof g.tt !== 'undefined' ||
            typeof g.ks !== 'undefined'
        );
    }

    private async runAnimation(opts: StudioSplashOptions): Promise<void> {
        const isMiniGame = StudioSplash.isMiniGameEnv();
        const theme = opts.theme ?? 'light';
        const regionOpt = opts.region ?? 'auto';
        const region: 'global' | 'cn' = regionOpt === 'auto' ? (isMiniGame ? 'cn' : 'global') : regionOpt;
        const bgColor = opts.bgColor ?? (theme === 'light' ? BG_LIGHT : BG_DARK);
        const crimson = theme === 'light' ? CRIMSON_LIGHT : CRIMSON_DARK;
        const ink = theme === 'light' ? INK_LIGHT_BG : INK_DARK_BG;
        const muted = theme === 'light' ? MUTED_LIGHT_BG : MUTED_DARK_BG;
        const holdDuration = opts.holdDuration ?? (isMiniGame ? 0.25 : 0.45);
        const fadeOutDuration = opts.fadeOutDuration ?? 0.24;
        const showHealthNotice = opts.showCnHealthNotice ?? (isMiniGame && region === 'cn');

        const vis = view.getVisibleSize();
        const shortSide = Math.min(vis.width, vis.height);
        // Responsive sizing: capsule spans ~64% of portrait width
        const pillW = Math.min(shortSide * 0.66, 520);
        const pillH = pillW * 0.255;

        // Root full-screen container
        this.node.addComponent(UITransform).setContentSize(Math.max(vis.width, 2400), Math.max(vis.height, 2400));
        const widget = this.node.addComponent(Widget);
        widget.isAlignTop = widget.isAlignBottom = widget.isAlignLeft = widget.isAlignRight = true;
        widget.top = widget.bottom = widget.left = widget.right = 0;

        const rootOpacity = this.node.addComponent(UIOpacity);
        rootOpacity.opacity = 255;
        this.node.addComponent(BlockInputEvents);

        const bg = this.node.addComponent(Graphics);
        bg.fillColor = bgColor;
        bg.rect(-2000, -2000, 4000, 4000);
        bg.fill();

        // Center stage node
        const stage = new Node('Stage');
        stage.layer = Layers.Enum.UI_2D;
        this.node.addChild(stage);
        stage.setPosition(0, region === 'cn' ? 18 : 6, 0);

        // 1. Crimson capsule + NORTHEND white wordmark
        const pillNode = new Node('Capsule');
        pillNode.layer = Layers.Enum.UI_2D;
        stage.addChild(pillNode);
        pillNode.addComponent(UITransform).setContentSize(pillW, pillH);
        const pillOpacity = pillNode.addComponent(UIOpacity);
        pillOpacity.opacity = 0;
        pillNode.setScale(0.72, 0.72, 1);

        const pillG = pillNode.addComponent(Graphics);
        pillG.fillColor = crimson;
        pillG.roundRect(-pillW / 2, -pillH / 2, pillW, pillH, pillH / 2);
        pillG.fill();

        const titleNode = new Node('Title');
        titleNode.layer = Layers.Enum.UI_2D;
        pillNode.addChild(titleNode);
        titleNode.addComponent(UITransform).setContentSize(pillW * 0.92, pillH);
        const titleLbl = titleNode.addComponent(Label);
        titleLbl.string = 'NORTHEND';
        titleLbl.fontSize = Math.round(pillH * 0.44);
        titleLbl.lineHeight = Math.round(pillH * 0.56);
        titleLbl.isBold = true;
        titleLbl.spacingX = Math.round(pillW * 0.012);
        titleLbl.color = Color.WHITE;
        titleLbl.horizontalAlign = Label.HorizontalAlign.CENTER;
        titleLbl.verticalAlign = Label.VerticalAlign.CENTER;

        // 2. Polaris 4-point star above capsule
        const starNode = new Node('Polaris');
        starNode.layer = Layers.Enum.UI_2D;
        stage.addChild(starNode);
        const starY = pillH / 2 + pillH * 0.34;
        starNode.setPosition(0, starY, 0);
        starNode.setScale(0.01, 0.01, 1);
        starNode.angle = -90;
        const starOpacity = starNode.addComponent(UIOpacity);
        starOpacity.opacity = 0;
        const starG = starNode.addComponent(Graphics);
        this.drawFourPointStar(starG, pillH * 0.19, pillH * 0.056, crimson);

        // 3. GAMES subtitle below capsule
        const subNode = new Node('Games');
        subNode.layer = Layers.Enum.UI_2D;
        stage.addChild(subNode);
        const subTargetY = -pillH / 2 - pillH * 0.34;
        subNode.setPosition(0, subTargetY - 14, 0);
        subNode.addComponent(UITransform).setContentSize(pillW, pillH * 0.4);
        const subOpacity = subNode.addComponent(UIOpacity);
        subOpacity.opacity = 0;
        const subLbl = subNode.addComponent(Label);
        subLbl.string = 'GAMES';
        subLbl.fontSize = Math.round(pillH * 0.22);
        subLbl.lineHeight = Math.round(pillH * 0.30);
        subLbl.isBold = true;
        subLbl.spacingX = Math.round(pillW * 0.042);
        subLbl.color = ink;
        subLbl.horizontalAlign = Label.HorizontalAlign.CENTER;
        subLbl.verticalAlign = Label.VerticalAlign.CENTER;

        // 4. Optional CN studio line
        let cnNode: Node | null = null;
        let cnOpacity: UIOpacity | null = null;
        const cnTargetY = subTargetY - pillH * 0.32;
        if (region === 'cn') {
            cnNode = new Node('CnTagline');
            cnNode.layer = Layers.Enum.UI_2D;
            stage.addChild(cnNode);
            cnNode.setPosition(0, cnTargetY - 10, 0);
            cnNode.addComponent(UITransform).setContentSize(pillW, pillH * 0.35);
            cnOpacity = cnNode.addComponent(UIOpacity);
            cnOpacity.opacity = 0;
            const cnLbl = cnNode.addComponent(Label);
            cnLbl.string = '终 北 科 技';
            cnLbl.fontSize = Math.round(pillH * 0.16);
            cnLbl.lineHeight = Math.round(pillH * 0.24);
            cnLbl.color = muted;
            cnLbl.horizontalAlign = Label.HorizontalAlign.CENTER;
            cnLbl.verticalAlign = Label.VerticalAlign.CENTER;
        }

        // 5. Optional CN Healthy Gaming Advisory anchored above bottom safe area
        if (showHealthNotice) {
            const insets = SafeAreaAdapter.getInsets();
            const noticeNode = new Node('CnHealthNotice');
            noticeNode.layer = Layers.Enum.UI_2D;
            this.node.addChild(noticeNode);
            const noticeUi = noticeNode.addComponent(UITransform);
            const noticeW = Math.min(vis.width - 48, 680);
            noticeUi.setContentSize(noticeW, 64);
            const nw = noticeNode.addComponent(Widget);
            nw.isAlignBottom = true;
            nw.isAlignHorizontalCenter = true;
            nw.bottom = insets.bottom + 28;
            nw.horizontalCenter = 0;

            const noticeOpacity = noticeNode.addComponent(UIOpacity);
            noticeOpacity.opacity = 0;

            const noticeLbl = noticeNode.addComponent(Label);
            noticeLbl.overflow = Label.Overflow.SHRINK;
            noticeLbl.fontSize = Math.max(16, Math.round(shortSide * 0.022));
            noticeLbl.lineHeight = Math.round(noticeLbl.fontSize * 1.45);
            noticeLbl.color = muted;
            noticeLbl.horizontalAlign = Label.HorizontalAlign.CENTER;
            noticeLbl.verticalAlign = Label.VerticalAlign.CENTER;
            noticeLbl.string =
                '抵制不良游戏，拒绝盗版游戏。注意自我保护，谨防受骗上当。\n' +
                '适度游戏益脑，沉迷游戏伤身。合理安排时间，享受健康生活。';
            noticeUi.setContentSize(noticeW, 64);

            tween(noticeOpacity).delay(0.30).to(0.24, { opacity: 190 }).start();
        }

        // Kick off preloadTask in parallel so startup stays fast
        const preloadPromise = opts.preloadTask ? opts.preloadTask() : Promise.resolve();

        // Optional tap-to-skip once entrance finishes
        let skipResolve: (() => void) | null = null;
        let canSkip = false;
        if (opts.tapToSkip !== false) {
            this.node.on(Node.EventType.TOUCH_END, () => {
                if (canSkip && skipResolve) {
                    skipResolve();
                }
            });
        }

        // --- Choreography (clean Nintendo / Riot punch, ~0.65s entrance) ---
        // Beat 1: Capsule elastic pop-in (0.04s -> 0.36s)
        tween(pillOpacity).delay(0.04).to(0.18, { opacity: 255 }).start();
        tween(pillNode)
            .delay(0.04)
            .to(0.32, { scale: new Vec3(1, 1, 1) }, { easing: 'backOut' })
            .start();

        // Beat 2: Polaris star spins 90 deg and pops into place (0.24s -> 0.54s)
        tween(starOpacity).delay(0.24).to(0.16, { opacity: 255 }).start();
        tween(starNode)
            .delay(0.24)
            .to(0.30, { scale: new Vec3(1, 1, 1), angle: 0 }, { easing: 'backOut' })
            .start();

        // Beat 3: GAMES glides up smoothly (0.32s -> 0.58s)
        tween(subOpacity).delay(0.32).to(0.24, { opacity: 255 }).start();
        tween(subNode)
            .delay(0.32)
            .to(0.26, { position: new Vec3(0, subTargetY, 0) }, { easing: 'cubicOut' })
            .start();

        if (cnNode && cnOpacity) {
            tween(cnOpacity).delay(0.42).to(0.22, { opacity: 255 }).start();
            tween(cnNode)
                .delay(0.42)
                .to(0.24, { position: new Vec3(0, cnTargetY, 0) }, { easing: 'cubicOut' })
                .start();
        }

        // Wait for entrance (~0.62s)
        await this.delay(0.62);
        canSkip = true;

        // Wait for BOTH holdDuration (or tap skip) AND preloadTask
        const holdPromise = new Promise<void>((resolve) => {
            skipResolve = resolve;
            setTimeout(resolve, Math.round(holdDuration * 1000));
        });
        await Promise.all([holdPromise, preloadPromise]);

        // Smooth fade-out
        if (this.isValid) {
            await new Promise<void>((resolve) => {
                tween(rootOpacity)
                    .to(fadeOutDuration, { opacity: 0 }, { easing: 'cubicOut' })
                    .call(() => resolve())
                    .start();
            });
            if (this.node.isValid) {
                this.node.destroy();
            }
        }
    }

    private drawFourPointStar(g: Graphics, rOut: number, rIn: number, fill: Color): void {
        g.clear();
        g.fillColor = fill;
        for (let i = 0; i < 8; i++) {
            const ang = -Math.PI / 2 + i * (Math.PI / 4);
            const r = i % 2 === 0 ? rOut : rIn;
            const x = Math.cos(ang) * r;
            const y = Math.sin(ang) * r;
            if (i === 0) {
                g.moveTo(x, y);
            } else {
                g.lineTo(x, y);
            }
        }
        g.close();
        g.fill();
    }

    private delay(seconds: number): Promise<void> {
        return new Promise((resolve) => setTimeout(resolve, Math.round(seconds * 1000)));
    }
}
