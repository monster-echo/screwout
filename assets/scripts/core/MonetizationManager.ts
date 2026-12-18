import { native, sys } from 'cc';
import { HapticsKit, HapticStyle, RewardedAdService } from '../shared';
import { DataManager } from './DataManager';
import { getActiveAdMobUnits, isAdMobTestMode } from './AdMobConfig';

export type RewardedPlacement =
    | 'unlock_box'
    | 'revive'
    | 'skill_refill'
    | 'paint_double_reward';

export type AdMobCallbackEvent =
    | 'sdk_ready'
    | 'rewarded_loaded'
    | 'rewarded_complete'
    | 'rewarded_dismissed'
    | 'rewarded_failed';

/**
 * Rewarded-Video-Only Monetization Manager (AdMob + UMP + iOS ATT + Mini-Games + Haptics).
 * Zero IAP, zero interstitials, zero banners per workspace monetization policy.
 */
export class MonetizationManager {
    private static _ins: MonetizationManager | null = null;
    public static get ins(): MonetizationManager {
        if (!this._ins) {
            this._ins = new MonetizationManager();
        }
        return this._ins;
    }

    public static readonly PRIVACY_POLICY_URL = 'https://screw-out-sweet-jam.rwecho.workers.dev/privacy';
    public static readonly APP_VERSION = '1.0.0';

    private static readonly ANDROID_BRIDGE = 'com/screwout/ads/AdMobBridge';
    private static readonly IOS_BRIDGE = 'AdMobBridge';

    private _initialized = false;
    private _toastCallback: ((msg: string) => void) | null = null;

    constructor() {
        // Forward native -> JS AdMob bridge events to RewardedAdService
        (globalThis as Record<string, unknown>).__SCREW_OUT_ADMOB_CB__ = (
            event: AdMobCallbackEvent,
            detail = '',
        ) => {
            this.handleNativeAdEvent(event, detail);
        };
    }

    public setToastCallback(cb: (msg: string) => void): void {
        this._toastCallback = cb;
    }

    /**
     * Initialize RewardedAdService, HapticsKit, and native AdMob SDK + UMP Consent + iOS ATT.
     */
    public initAdMob(): void {
        if (this._initialized) return;
        this._initialized = true;

        const units = getActiveAdMobUnits();
        this.trackEvent('admob_init', { testMode: isAdMobTestMode() });

        RewardedAdService.init({
            iosAdUnitId: units.rewarded,
            androidAdUnitId: units.rewarded,
            androidBridgeClass: MonetizationManager.ANDROID_BRIDGE,
            iosBridgeClass: MonetizationManager.IOS_BRIDGE,
            webMockGrantReward: true,
        });

        HapticsKit.init({
            storagePrefix: 'screwout',
            iosBridgeClass: MonetizationManager.IOS_BRIDGE,
            androidBridgeClass: MonetizationManager.ANDROID_BRIDGE,
        });
        HapticsKit.setEnabled(DataManager.ins.vibrateEnabled);

        if (!sys.isNative) return;
        try {
            if (sys.os === sys.OS.ANDROID) {
                native.reflection.callStaticMethod(
                    MonetizationManager.ANDROID_BRIDGE,
                    'init',
                    '(Ljava/lang/String;Ljava/lang/String;Ljava/lang/String;)V',
                    units.rewarded,
                    '',
                    '',
                );
            } else if (sys.os === sys.OS.IOS) {
                native.reflection.callStaticMethod(
                    MonetizationManager.IOS_BRIDGE,
                    'initWithRewarded:interstitial:banner:',
                    units.rewarded,
                    '',
                    '',
                );
            }
        } catch (err) {
            console.warn('[AdMob] Native bridge not linked yet:', err);
        }
    }

    /** Backwards-compatible alias called by GameApp on startup. */
    public requestPrivacyConsent(): void {
        this.initAdMob();
    }

    /** Open Google UMP Privacy Options form (required for EEA/UK users in Settings). */
    public showPrivacyOptions(): void {
        this.trackEvent('admob_privacy_options');
        if (sys.isNative) {
            try {
                if (sys.os === sys.OS.ANDROID) {
                    native.reflection.callStaticMethod(MonetizationManager.ANDROID_BRIDGE, 'showPrivacyOptions', '()V');
                    return;
                } else if (sys.os === sys.OS.IOS) {
                    (native.reflection.callStaticMethod as (...args: unknown[]) => unknown)(
                        MonetizationManager.IOS_BRIDGE,
                        'showPrivacyOptions',
                    );
                    return;
                }
            } catch {
                // Fall through to privacy URL
            }
        }
        this.openPrivacyPolicy();
    }

    public openPrivacyPolicy(): void {
        this.trackEvent('open_privacy_policy');
        sys.openURL(MonetizationManager.PRIVACY_POLICY_URL);
        if (!sys.isNative) {
            this._toastCallback?.('Opened Privacy Policy');
        }
    }

    public triggerHaptic(style: HapticStyle = 'light'): void {
        if (!DataManager.ins.vibrateEnabled) return;
        HapticsKit.setEnabled(true);
        HapticsKit.impact(style);
    }

    public trackEvent(eventName: string, params: Record<string, string | number | boolean> = {}): void {
        console.log('[Analytics]', JSON.stringify({
            event: eventName,
            platform: sys.os,
            level: DataManager.ins.level,
            theme: DataManager.ins.activeTheme,
            ...params,
        }));
    }

    /** Show Rewarded Video Ad via RewardedAdService. Grants reward ONLY upon completion. */
    public showRewardedAd(
        placement: RewardedPlacement,
        onRewarded: () => void,
        onFailed?: () => void,
    ): void {
        this.initAdMob();
        this.trackEvent('ad_rewarded_request', { placement });

        void RewardedAdService.show(placement).then((res) => {
            if (res.rewarded) {
                this.trackEvent('ad_rewarded_complete', {
                    placement,
                    mode: sys.isNative ? 'admob_native' : 'web_mock',
                });
                if (!sys.isNative) {
                    this._toastCallback?.('Ad completed! Reward granted.');
                }
                onRewarded();
                return;
            }

            this.trackEvent('admob_rewarded_failed', {
                placement,
                reason: res.reason || 'unavailable',
            });

            if (res.reason === 'dismissed') {
                this._toastCallback?.('Watch the full ad to claim your reward.');
            } else if (res.reason !== 'busy') {
                this._toastCallback?.('Ad is loading, please try again shortly.');
            }
            onFailed?.();
        }).catch(() => {
            onFailed?.();
        });
    }

    private handleNativeAdEvent(event: AdMobCallbackEvent, detail: string): void {
        this.trackEvent(`admob_${event}`, { detail });
        const g = globalThis as Record<string, unknown>;
        const cb = g.__northendOnRewardedAdResult as ((rewarded: boolean, reason?: string) => void) | undefined;

        if (event === 'rewarded_complete') {
            cb?.(true, 'completed');
        } else if (event === 'rewarded_dismissed') {
            cb?.(false, 'dismissed');
        } else if (event === 'rewarded_failed') {
            cb?.(false, 'unavailable');
        }
    }
}
