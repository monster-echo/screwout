import { sys } from 'cc';
import { normalizeTestDeviceIdentifiers } from './MonetizationLogic';

export interface PlatformAdUnits {
    appId: string;
    rewarded: string;
}

/**
 * Google AdMob Configuration for Screw Out: Sweet Jam (Android & iOS).
 * Rewarded Video Only (zero IAP / zero interstitial / zero banner per workspace policy).
 */
export const ADMOB_CONFIG = {
    USE_TEST_ADS_ANDROID: false,
    USE_TEST_ADS_IOS: false,

    // Strictly empty in source control; QA devices can supply IDs via runtime global or build env.
    TEST_DEVICE_IDENTIFIERS: [] as readonly string[],

    // Official Google AdMob Test IDs (safe for dev & QA devices)
    TEST_ANDROID: {
        appId: 'ca-app-pub-3940256099942544~3347511713',
        rewarded: 'ca-app-pub-3940256099942544/5224354917',
    } as PlatformAdUnits,

    TEST_IOS: {
        appId: 'ca-app-pub-3940256099942544~1458002511',
        rewarded: 'ca-app-pub-3940256099942544/1712485313',
    } as PlatformAdUnits,

    // Production Android AdMob IDs (Google Play)
    PROD_ANDROID: {
        appId: 'ca-app-pub-2271052258925299~9087225241',
        rewarded: 'ca-app-pub-2271052258925299/4683790855',
    } as PlatformAdUnits,

    // Production iOS AdMob IDs (App Store)
    PROD_IOS: {
        appId: 'ca-app-pub-2271052258925299~1755530130',
        rewarded: 'ca-app-pub-2271052258925299/1563958447',
    } as PlatformAdUnits,
};

export function getConfiguredTestDeviceIdentifiers(): string[] {
    const runtimeIds = (globalThis as Record<string, unknown>).__SCREW_OUT_TEST_DEVICE_IDS__;
    return normalizeTestDeviceIdentifiers([
        ...ADMOB_CONFIG.TEST_DEVICE_IDENTIFIERS,
        ...normalizeTestDeviceIdentifiers(runtimeIds),
    ]);
}

export function isAdMobTestMode(): boolean {
    return sys.os === sys.OS.IOS ? ADMOB_CONFIG.USE_TEST_ADS_IOS : ADMOB_CONFIG.USE_TEST_ADS_ANDROID;
}

export function getActiveAdMobUnits(): PlatformAdUnits {
    const isIOS = sys.os === sys.OS.IOS;
    if (isAdMobTestMode()) {
        return isIOS ? ADMOB_CONFIG.TEST_IOS : ADMOB_CONFIG.TEST_ANDROID;
    }
    return isIOS ? ADMOB_CONFIG.PROD_IOS : ADMOB_CONFIG.PROD_ANDROID;
}
