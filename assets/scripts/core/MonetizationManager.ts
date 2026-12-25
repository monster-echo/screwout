import { GameData } from '../GameData';
import { native, sys } from 'cc';
import { HapticsKit, HapticStyle, RewardedAdService } from '../shared';
import { DataManager } from './DataManager';
import { getActiveAdMobUnits, getConfiguredTestDeviceIdentifiers, isAdMobTestMode } from './AdMobConfig';
import {
    buildAnalyticsEvent,
    getRewardedAdFeedbackMessage,
    parseNativeBridgeDetail,
    PRIVACY_POLICY_URL,
    resolvePrivacyAction,
    RewardedAdLoadState,
    shouldShowAdPrivacyButton,
} from './MonetizationLogic';

export type RewardedPlacement =
    | 'unlock_box'
    | 'revive'
    | 'skill_refill'
    | 'paint_double_reward';

export type AdMobCallbackEvent =
    | 'att_status'
    | 'consent_updated'
    | 'sdk_ready'
    | 'rewarded_loading'
    | 'rewarded_loaded'
    | 'rewarded_load_failed'
    | 'rewarded_opened'
    | 'rewarded_earned'
    | 'rewarded_complete'
    | 'rewarded_dismissed'
    | 'rewarded_failed'
    | 'privacy_options_closed'
    | 'privacy_options_failed';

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

    public static readonly PRIVACY_POLICY_URL = PRIVACY_POLICY_URL;
    public static readonly APP_VERSION = '1.1.7';

    private static readonly ANDROID_BRIDGE = 'com/screwout/ads/AdMobBridge';
    private static readonly IOS_BRIDGE = 'AdMobBridge';

    private _initialized = false;
    private _toastCallback: ((msg: string) => void) | null = null;
    private _privacyStateListener: (() => void) | null = null;
    private _adLoadState: RewardedAdLoadState = 'idle';

    constructor() {
        // Forward native -> JS AdMob bridge events to RewardedAdService & telemetry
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

    public setPrivacyStateListener(cb: (() => void) | null): void {
        this._privacyStateListener = cb;
    }

    public getRewardedAdLoadState(): RewardedAdLoadState {
        return this._adLoadState;
    }

    /**
     * Initialize RewardedAdService, HapticsKit, and native AdMob SDK + UMP Consent + iOS ATT.
     */
    public initAdMob(): void {
        if (this._initialized) return;
        this._initialized = true;

        const units = getActiveAdMobUnits();
        const testDevices = getConfiguredTestDeviceIdentifiers();
        this.trackEvent('admob_init', {
            testMode: isAdMobTestMode(),
            testDeviceCount: testDevices.length,
        });

        RewardedAdService.init({
            iosAdUnitId: units.rewarded,
            androidAdUnitId: units.rewarded,
            androidBridgeClass: MonetizationManager.ANDROID_BRIDGE,
            iosBridgeClass: MonetizationManager.IOS_BRIDGE,
            presentTimeoutMs: 15000,
            adSessionTimeoutMs: 120000,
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
            if (testDevices.length > 0) {
                const payload = JSON.stringify(testDevices);
                if (sys.os === sys.OS.ANDROID) {
                    native.reflection.callStaticMethod(
                        MonetizationManager.ANDROID_BRIDGE,
                        'setTestDeviceIdentifiers',
                        '(Ljava/lang/String;)V',
                        payload,
                    );
                } else if (sys.os === sys.OS.IOS) {
                    native.reflection.callStaticMethod(
                        MonetizationManager.IOS_BRIDGE,
                        'setTestDeviceIdentifiers:',
                        payload,
                    );
                }
            }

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

    /**
     * Queries Google UMP's privacyOptionsRequirementStatus == REQUIRED via the native bridge.
     * Always returns false on web/mini-games or if native bridge is unavailable.
     */
    public isPrivacyOptionsRequired(): boolean {
        return shouldShowAdPrivacyButton(sys.isNative, sys.os, () => {
            if (sys.os === sys.OS.ANDROID) {
                return Boolean(
                    native.reflection.callStaticMethod(
                        MonetizationManager.ANDROID_BRIDGE,
                        'isPrivacyOptionsRequired',
                        '()Z',
                    ),
                );
            }
            if (sys.os === sys.OS.IOS) {
                return Boolean(
                    (native.reflection.callStaticMethod as (...args: unknown[]) => unknown)(
                        MonetizationManager.IOS_BRIDGE,
                        'isPrivacyOptionsRequired',
                    ),
                );
            }
            return false;
        });
    }

    /**
     * Open Google UMP Privacy Options form (for EEA/UK users in Settings).
     * Never falls back to openPrivacyPolicy().
     */
    public showPrivacyOptions(): void {
        resolvePrivacyAction('ad_privacy', {
            isNative: sys.isNative,
            os: sys.os,
            showNativePrivacyOptions: () => {
                if (sys.os === sys.OS.ANDROID) {
                    native.reflection.callStaticMethod(
                        MonetizationManager.ANDROID_BRIDGE,
                        'showPrivacyOptions',
                        '()V',
                    );
                    return true;
                }
                if (sys.os === sys.OS.IOS) {
                    (native.reflection.callStaticMethod as (...args: unknown[]) => unknown)(
                        MonetizationManager.IOS_BRIDGE,
                        'showPrivacyOptions',
                    );
                    return true;
                }
                return false;
            },
            onTrack: (event, params) => this.trackEvent(event, params),
            onError: (reason, err) => {
                console.warn('[AdMob] Ad privacy options unavailable:', reason, err ?? '');
                this._toastCallback?.('Ad privacy options are currently unavailable.');
            },
        });
    }

    public openPrivacyPolicy(): void {
        if (GameData.manage(PRIVACY_POLICY_URL)) return;
        resolvePrivacyAction('privacy_policy', {
            isNative: sys.isNative,
            os: sys.os,
            openUrl: (url) => sys.openURL(url),
            showNativePrivacyOptions: () => false,
            onTrack: (event, params) => this.trackEvent(event, params),
        });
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
        GameData.event(eventName, params);
        const payload = buildAnalyticsEvent(
            eventName,
            {
                platform: sys.os,
                level: DataManager.ins.level,
                theme: DataManager.ins.activeTheme,
                appVersion: MonetizationManager.APP_VERSION,
            },
            params,
        );
        console.log('[Analytics]', JSON.stringify(payload));
    }

    /** Show Rewarded Video Ad via RewardedAdService. Grants reward ONLY upon completion. */
    public showRewardedAd(
        placement: RewardedPlacement,
        onRewarded: () => void,
        onFailed?: () => void,
    ): void {
        this.initAdMob();
        if (RewardedAdService.isShowing) {
            this.trackEvent('ad_rewarded_ignored_busy', { placement });
            onFailed?.();
            return;
        }

        this.trackEvent('ad_rewarded_request', { placement, loadState: this._adLoadState });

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

            const reason = res.reason || 'unavailable';
            const failParams: Record<string, string | number | boolean> = { placement, reason };
            if (res.message) {
                failParams.message = res.message;
            }
            this.trackEvent('ad_rewarded_failed', failParams);

            const feedback = getRewardedAdFeedbackMessage(reason);
            if (feedback) {
                this._toastCallback?.(feedback);
            }
            onFailed?.();
        }).catch(() => {
            const feedback = getRewardedAdFeedbackMessage('error');
            if (feedback) {
                this._toastCallback?.(feedback);
            }
            onFailed?.();
        });
    }

    private handleNativeAdEvent(event: AdMobCallbackEvent, detail: string): void {
        const parsed = parseNativeBridgeDetail(detail);
        const params: Record<string, string | number | boolean> = {};
        if (parsed.placement !== undefined) params.placement = parsed.placement;
        if (parsed.reason !== undefined) params.reason = parsed.reason;
        if (parsed.code !== undefined) params.code = parsed.code;
        if (parsed.message !== undefined) params.message = parsed.message;
        if (parsed.attempt !== undefined) params.attempt = parsed.attempt;
        if (parsed.delaySec !== undefined) params.delaySec = parsed.delaySec;
        if (parsed.status !== undefined) params.status = parsed.status;
        if (parsed.privacyRequired !== undefined) params.privacyRequired = parsed.privacyRequired;
        if (parsed.canRequestAds !== undefined) params.canRequestAds = parsed.canRequestAds;
        if (parsed.willRetry !== undefined) params.willRetry = parsed.willRetry;
        if (Object.keys(params).length === 0 && detail) {
            params.detail = detail;
        }

        this.trackEvent(`admob_${event}`, params);

        const g = globalThis as Record<string, unknown>;
        const onResult = g.__northendOnRewardedAdResult as
            | ((rewarded: boolean, reason?: string, message?: string) => void)
            | undefined;
        const onProgress = g.__northendOnRewardedAdProgress as ((stage: string) => void) | undefined;

        switch (event) {
            case 'att_status':
                break;
            case 'consent_updated':
                this._privacyStateListener?.();
                break;
            case 'sdk_ready':
                break;
            case 'rewarded_loading':
                this._adLoadState = 'loading';
                break;
            case 'rewarded_loaded':
                this._adLoadState = 'ready';
                break;
            case 'rewarded_load_failed':
                this._adLoadState = parsed.willRetry ? 'retrying' : 'unavailable';
                break;
            case 'rewarded_opened':
                onProgress?.('opened');
                break;
            case 'rewarded_earned':
                break;
            case 'rewarded_complete':
                this._adLoadState = 'idle';
                onResult?.(true, 'completed', parsed.message);
                break;
            case 'rewarded_dismissed':
                this._adLoadState = 'idle';
                onResult?.(false, 'dismissed', parsed.message);
                break;
            case 'rewarded_failed': {
                const reason = parsed.reason || 'unavailable';
                if (reason !== 'busy') {
                    onResult?.(false, reason, parsed.message);
                }
                break;
            }
            case 'privacy_options_closed':
                this._privacyStateListener?.();
                break;
            case 'privacy_options_failed':
                console.warn('[AdMob] Privacy options failed:', parsed.reason || parsed.message || detail);
                this._toastCallback?.('Ad privacy options are currently unavailable.');
                this._privacyStateListener?.();
                break;
        }
    }
}
