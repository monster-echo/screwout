import { native, sys } from 'cc';
import { LifecycleGuard } from './LifecycleGuard';

export interface RewardedAdConfig {
    /** AdMob rewarded ad unit ID for iOS (native bridge). */
    iosAdUnitId?: string;
    /** AdMob rewarded ad unit ID for Android (native bridge). */
    androidAdUnitId?: string;
    /** WeChat Mini Game rewarded ad unit ID. */
    wxAdUnitId?: string;
    /** Douyin / TikTok Mini Game rewarded ad unit ID. */
    ttAdUnitId?: string;
    /** Native iOS Objective-C bridge class name (default 'AdMobBridge'). */
    iosBridgeClass?: string;
    /** Native Android Java bridge class path (default 'com/cocos/game/AdMobBridge'). */
    androidBridgeClass?: string;
    /** Timeout in ms before aborting a stuck ad request (default 20000). */
    timeoutMs?: number;
    /** Whether Web preview grants reward in mock mode (default true). */
    webMockGrantReward?: boolean;
}

export interface RewardedAdResult {
    rewarded: boolean;
    reason?: 'completed' | 'dismissed' | 'busy' | 'unavailable' | 'timeout' | 'error';
    message?: string;
}

type MiniGameAd = {
    load: () => Promise<void>;
    show: () => Promise<void>;
    onClose: (cb: (res?: { isEnded?: boolean }) => void) => void;
    offClose?: (cb: (res?: { isEnded?: boolean }) => void) => void;
    onError: (cb: (err: unknown) => void) => void;
    offError?: (cb: (err: unknown) => void) => void;
};

/**
 * Unified Rewarded-Video-Only Ad Service (per workspace monetization policy:
 * rewarded video only, zero IAP / zero subscriptions).
 *
 * Automatically routes to:
 *   - WeChat Mini Game (`wx.createRewardedVideoAd`)
 *   - Douyin Mini Game (`tt.createRewardedVideoAd`)
 *   - Native iOS / Android AdMob bridge (`AdMobBridge`)
 *   - Web / Editor mock for local testing
 *
 * Automatically pauses/resumes BGM & game lifecycle while an ad is showing,
 * prevents double-tap concurrent shows, and guards against hung callbacks.
 */
export class RewardedAdService {
    private static _cfg: RewardedAdConfig = {};
    private static _showing = false;
    private static _pendingResolve: ((res: RewardedAdResult) => void) | null = null;
    private static _pendingTimer: ReturnType<typeof setTimeout> | null = null;
    private static _miniAd: MiniGameAd | null = null;

    public static get isShowing(): boolean {
        return RewardedAdService._showing;
    }

    public static init(cfg: RewardedAdConfig): void {
        RewardedAdService._cfg = { ...cfg };

        // Expose global callback hook for native iOS/Android bridges
        const g = globalThis as Record<string, unknown>;
        g.__northendOnRewardedAdResult = (rewarded: boolean, reason?: string) => {
            RewardedAdService.finishNative({
                rewarded: Boolean(rewarded),
                reason: (reason as RewardedAdResult['reason']) || (rewarded ? 'completed' : 'dismissed'),
            });
        };
    }

    public static async show(placement = 'default'): Promise<RewardedAdResult> {
        if (RewardedAdService._showing) {
            return { rewarded: false, reason: 'busy' };
        }
        RewardedAdService._showing = true;
        LifecycleGuard.setExternalOverlayActive(true);

        try {
            const g = globalThis as Record<string, any>;

            // 1. Douyin Mini Game
            if (typeof g.tt !== 'undefined' && typeof g.tt.createRewardedVideoAd === 'function') {
                return await RewardedAdService.showMiniGameAd(g.tt, RewardedAdService._cfg.ttAdUnitId);
            }

            // 2. WeChat Mini Game
            if (typeof g.wx !== 'undefined' && typeof g.wx.createRewardedVideoAd === 'function') {
                return await RewardedAdService.showMiniGameAd(g.wx, RewardedAdService._cfg.wxAdUnitId);
            }

            // 3. Native iOS / Android (AdMob bridge)
            if (sys.isNative) {
                return await RewardedAdService.showNativeAd(placement);
            }

            // 4. Web / Editor preview mock
            const grant = RewardedAdService._cfg.webMockGrantReward ?? true;
            await new Promise((r) => setTimeout(r, 250));
            return { rewarded: grant, reason: grant ? 'completed' : 'dismissed' };
        } catch (err) {
            return {
                rewarded: false,
                reason: 'error',
                message: err instanceof Error ? err.message : String(err),
            };
        } finally {
            LifecycleGuard.setExternalOverlayActive(false);
            RewardedAdService._showing = false;
        }
    }

    private static async showMiniGameAd(sdk: any, adUnitId?: string): Promise<RewardedAdResult> {
        if (!adUnitId) {
            return { rewarded: false, reason: 'unavailable', message: 'Missing mini-game adUnitId' };
        }
        if (!RewardedAdService._miniAd) {
            RewardedAdService._miniAd = sdk.createRewardedVideoAd({ adUnitId });
        }
        const ad = RewardedAdService._miniAd!;

        return await new Promise<RewardedAdResult>((resolve) => {
            let settled = false;
            const done = (res: RewardedAdResult) => {
                if (settled) return;
                settled = true;
                ad.offClose?.(onClose);
                ad.offError?.(onError);
                resolve(res);
            };
            const onClose = (res?: { isEnded?: boolean }) => {
                const ended = res === undefined || res.isEnded !== false;
                done({ rewarded: ended, reason: ended ? 'completed' : 'dismissed' });
            };
            const onError = (err: unknown) => {
                done({ rewarded: false, reason: 'error', message: String(err) });
            };

            ad.onClose(onClose);
            ad.onError(onError);

            ad.show().catch(() => {
                ad.load()
                    .then(() => ad.show())
                    .catch((err: unknown) => done({ rewarded: false, reason: 'unavailable', message: String(err) }));
            });
        });
    }

    private static async showNativeAd(placement: string): Promise<RewardedAdResult> {
        const timeoutMs = RewardedAdService._cfg.timeoutMs ?? 20000;

        return await new Promise<RewardedAdResult>((resolve) => {
            RewardedAdService._pendingResolve = resolve;
            RewardedAdService._pendingTimer = setTimeout(() => {
                RewardedAdService.finishNative({ rewarded: false, reason: 'timeout' });
            }, timeoutMs);

            try {
                if (sys.os === sys.OS.IOS) {
                    const cls = RewardedAdService._cfg.iosBridgeClass || 'AdMobBridge';
                    native.reflection.callStaticMethod(cls, 'showRewardedAd:', placement);
                } else if (sys.os === sys.OS.ANDROID) {
                    const cls = RewardedAdService._cfg.androidBridgeClass || 'com/cocos/game/AdMobBridge';
                    native.reflection.callStaticMethod(cls, 'showRewardedAd', '(Ljava/lang/String;)V', placement);
                } else {
                    RewardedAdService.finishNative({ rewarded: false, reason: 'unavailable' });
                }
            } catch (err) {
                RewardedAdService.finishNative({
                    rewarded: false,
                    reason: 'error',
                    message: err instanceof Error ? err.message : String(err),
                });
            }
        });
    }

    private static finishNative(result: RewardedAdResult): void {
        if (RewardedAdService._pendingTimer) {
            clearTimeout(RewardedAdService._pendingTimer);
            RewardedAdService._pendingTimer = null;
        }
        const resolve = RewardedAdService._pendingResolve;
        RewardedAdService._pendingResolve = null;
        resolve?.(result);
    }
}
