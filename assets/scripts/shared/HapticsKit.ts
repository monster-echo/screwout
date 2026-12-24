import { native, sys } from 'cc';

export type HapticStyle = 'light' | 'medium' | 'heavy' | 'success' | 'warning';

export interface HapticsOptions {
    storagePrefix?: string;
    iosBridgeClass?: string;
    androidBridgeClass?: string;
}

/**
 * Unified tactile haptics helper across iOS, Android, WeChat/Douyin Mini Games, and Web.
 * Automatically persists user mute preference in localStorage.
 */
export class HapticsKit {
    private static _initialized = false;
    private static _enabled = true;
    private static _prefix = 'northend_haptics';
    private static _iosClass = 'HapticsBridge';
    private static _androidClass = 'com/cocos/game/HapticsBridge';
    private static _lastTrigger = 0;

    public static get enabled(): boolean {
        HapticsKit.init();
        return HapticsKit._enabled;
    }

    public static init(opts: HapticsOptions = {}): void {
        // DataManager can call setEnabled before the game supplies its native bridge.
        if (opts.iosBridgeClass) HapticsKit._iosClass = opts.iosBridgeClass;
        if (opts.androidBridgeClass) HapticsKit._androidClass = opts.androidBridgeClass;
        if (HapticsKit._initialized) return;
        HapticsKit._initialized = true;

        HapticsKit._prefix = opts.storagePrefix || 'northend_haptics';

        const saved = sys.localStorage.getItem(`${HapticsKit._prefix}_enabled`);
        HapticsKit._enabled = saved !== '0';
    }

    public static setEnabled(enabled: boolean): void {
        HapticsKit.init();
        HapticsKit._enabled = enabled;
        sys.localStorage.setItem(`${HapticsKit._prefix}_enabled`, enabled ? '1' : '0');
    }

    public static toggle(): boolean {
        HapticsKit.setEnabled(!HapticsKit.enabled);
        return HapticsKit._enabled;
    }

    public static impact(style: HapticStyle = 'light'): void {
        HapticsKit.init();
        if (!HapticsKit._enabled) return;

        // Throttle rapid bursts (30ms) so consecutive hits feel crisp instead of muddy
        const now = Date.now();
        if (now - HapticsKit._lastTrigger < 30) return;
        HapticsKit._lastTrigger = now;

        try {
            const g = globalThis as Record<string, any>;

            // 1. WeChat / Douyin Mini Games
            const mini = g.tt || g.wx;
            if (mini && typeof mini.vibrateShort === 'function') {
                const typeMap: Record<HapticStyle, string> = {
                    light: 'light',
                    medium: 'medium',
                    heavy: 'heavy',
                    success: 'medium',
                    warning: 'heavy',
                };
                mini.vibrateShort({ type: typeMap[style] });
                return;
            }

            // 2. Native iOS / Android bridge
            if (sys.isNative) {
                if (sys.os === sys.OS.IOS) {
                    native.reflection.callStaticMethod(HapticsKit._iosClass, 'impact:', style);
                } else if (sys.os === sys.OS.ANDROID) {
                    native.reflection.callStaticMethod(
                        HapticsKit._androidClass,
                        'impact',
                        '(Ljava/lang/String;)V',
                        style,
                    );
                }
                return;
            }

            // 3. Mobile Web Vibration API fallback
            if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
                const durMap: Record<HapticStyle, number | number[]> = {
                    light: 10,
                    medium: 18,
                    heavy: 30,
                    success: [12, 30, 18],
                    warning: [24, 24, 24],
                };
                navigator.vibrate(durMap[style]);
            }
        } catch {
            // Silently ignore unsupported bridges/devices
        }
    }
}
