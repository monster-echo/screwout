#!/usr/bin/env node
/**
 * Black-box acceptance & hardening tests for Screw Out: Sweet Jam (R1–R4).
 *
 * Covers:
 *   - R1: Single-responsibility Privacy Policy vs Ad Privacy controls (MonetizationLogic, MonetizationManager, PopupsController, native bridges)
 *   - R2: Rewarded-ad, UMP and age protection, TestFlight QA testDeviceIdentifiers, bounded backoff, actionable feedback, telemetry, two-phase timeout
 *   - R3: APP_VERSION parity with release/version.json & iOS/Android production hardening invariants
 *   - R4: Self-contained repo (zero external shared-dir references), zero IAP/interstitial/banner symbols, native bridge byte parity
 *
 * Run with Node 24:
 *   node --experimental-strip-types tests/monetization_hardening.test.mjs
 */
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import module from 'node:module';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');

// Provide a lightweight mutable 'cc' module mock + extensionless .ts resolver
// so pure-TS & Cocos-importing service modules (AdMobConfig, RewardedAdService)
// can be executed directly under Node --experimental-strip-types.
const mockNativeCalls = [];
const mockOpenUrls = [];
const mockCcState = {
    sys: {
        isNative: true,
        os: 'iOS',
        OS: { IOS: 'iOS', ANDROID: 'Android', WINDOWS: 'Windows', OSX: 'OS X' },
        openURL: (url) => {
            mockOpenUrls.push(url);
        },
    },
    native: {
        reflection: {
            callStaticMethod: (...args) => {
                mockNativeCalls.push(args);
                return undefined;
            },
        },
    },
    Game: { EVENT_HIDE: 'game_on_hide', EVENT_SHOW: 'game_on_show' },
    game: { on: () => {}, off: () => {} },
};
globalThis.__SCREW_OUT_MOCK_CC__ = mockCcState;

module.registerHooks({
    resolve(specifier, context, nextResolve) {
        if (specifier === 'cc') {
            return { shortCircuit: true, url: 'mock-cc:cc' };
        }
        if ((specifier.startsWith('./') || specifier.startsWith('../')) && context.parentURL?.startsWith('file:')) {
            const parentPath = fileURLToPath(context.parentURL);
            const candidate = path.resolve(path.dirname(parentPath), specifier);
            if (!fs.existsSync(candidate) || fs.statSync(candidate).isDirectory()) {
                if (fs.existsSync(candidate + '.ts')) {
                    return { shortCircuit: true, url: pathToFileURL(candidate + '.ts').href };
                }
                if (fs.existsSync(path.join(candidate, 'index.ts'))) {
                    return { shortCircuit: true, url: pathToFileURL(path.join(candidate, 'index.ts')).href };
                }
            }
        }
        return nextResolve(specifier, context);
    },
    load(url, context, nextLoad) {
        if (url === 'mock-cc:cc') {
            return {
                shortCircuit: true,
                format: 'module',
                source: [
                    'const c = globalThis.__SCREW_OUT_MOCK_CC__;',
                    'export const sys = c.sys;',
                    'export const native = c.native;',
                    'export const Game = c.Game;',
                    'export const game = c.game;',
                    'export default c;',
                ].join('\n'),
            };
        }
        return nextLoad(url, context);
    },
});

const readRepoFile = (relPath) => fs.readFileSync(path.join(PROJECT_ROOT, relPath), 'utf8');
const readRepoBuffer = (relPath) => fs.readFileSync(path.join(PROJECT_ROOT, relPath));

function stripTsComments(src) {
    return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

function collectFiles(dirRel, extensions, out = []) {
    const absDir = path.join(PROJECT_ROOT, dirRel);
    if (!fs.existsSync(absDir)) return out;
    const skipDirs = new Set(['library', 'temp', 'build', 'node_modules', '.git', '.tmp', 'export']);
    for (const ent of fs.readdirSync(absDir, { withFileTypes: true })) {
        if (ent.isDirectory()) {
            if (!skipDirs.has(ent.name)) collectFiles(path.join(dirRel, ent.name), extensions, out);
        } else if (extensions.some((ext) => ent.name.endsWith(ext))) {
            out.push(path.join(dirRel, ent.name));
        }
    }
    return out;
}

// ---------------------------------------------------------------------------
// R1: Single-Responsibility Privacy Controls (MonetizationLogic + Contracts)
// ---------------------------------------------------------------------------

test('R1: MonetizationLogic enforces privacy SRP, strict native UMP gating, and zero URL fallback', async () => {
    const logic = await import('../assets/scripts/core/MonetizationLogic.ts');

    assert.equal(
        logic.PRIVACY_POLICY_URL,
        'https://screw-out-sweet-jam.rwecho.workers.dev/privacy',
        'PRIVACY_POLICY_URL must match canonical privacy policy URL',
    );

    // Table-driven visibility gating for Ad Privacy button
    const visibilityCases = [
        { label: 'native iOS required=true', isNative: true, os: 'iOS', fn: () => true, expected: true },
        { label: 'native Android required=true', isNative: true, os: 'Android', fn: () => true, expected: true },
        { label: 'native iOS required=false', isNative: true, os: 'iOS', fn: () => false, expected: false },
        { label: 'native Android required=false', isNative: true, os: 'Android', fn: () => false, expected: false },
        { label: 'native iOS throws', isNative: true, os: 'iOS', fn: () => { throw new Error('bridge error'); }, expected: false },
        { label: 'non-native iOS required=true', isNative: false, os: 'iOS', fn: () => true, expected: false },
        { label: 'non-native Android required=true', isNative: false, os: 'Android', fn: () => true, expected: false },
        { label: 'web browser required=true', isNative: false, os: 'Browser', fn: () => true, expected: false },
        { label: 'native desktop macOS required=true', isNative: true, os: 'OS X', fn: () => true, expected: false },
    ];
    for (const tc of visibilityCases) {
        assert.equal(
            logic.shouldShowAdPrivacyButton(tc.isNative, tc.os, tc.fn),
            tc.expected,
            `shouldShowAdPrivacyButton failed for ${tc.label}`,
        );
    }

    // Action routing: privacy_policy opens PRIVACY_POLICY_URL unconditionally
    {
        const opened = [];
        let umpCalled = 0;
        const errors = [];
        logic.resolvePrivacyAction('privacy_policy', {
            isNative: false,
            openPrivacyPolicy: (url = logic.PRIVACY_POLICY_URL) => opened.push(url),
            openUrl: (url = logic.PRIVACY_POLICY_URL) => opened.push(url),
            showPrivacyOptions: () => { umpCalled += 1; },
            onError: (e) => errors.push(e),
        });
        assert.ok(opened.length >= 1, 'privacy_policy action must open PRIVACY_POLICY_URL');
        assert.equal(opened[0], logic.PRIVACY_POLICY_URL);
        assert.equal(umpCalled, 0, 'privacy_policy action must never invoke UMP form');
        assert.equal(errors.length, 0);
    }

    // Action routing: ad_privacy calls UMP form ONLY and NEVER falls back to openPrivacyPolicy
    for (const scenario of [
        { name: 'normal native call', isNative: true, showImpl: (calls) => { calls.ump += 1; } },
        { name: 'showPrivacyOptions throws', isNative: true, showImpl: () => { throw new Error('UMP unavailable'); } },
        { name: 'unsupported non-native platform', isNative: false, showImpl: (calls) => { calls.ump += 1; } },
    ]) {
        const calls = { opened: 0, ump: 0, errors: [] };
        assert.doesNotThrow(() => {
            logic.resolvePrivacyAction('ad_privacy', {
                isNative: scenario.isNative,
                isSupported: scenario.isNative,
                openPrivacyPolicy: () => { calls.opened += 1; },
                openUrl: () => { calls.opened += 1; },
                showPrivacyOptions: () => scenario.showImpl(calls),
                onError: (e) => calls.errors.push(e),
                logError: (e) => calls.errors.push(e),
            });
        }, `ad_privacy must handle "${scenario.name}" gracefully without throwing`);
        assert.equal(calls.opened, 0, `ad_privacy (${scenario.name}) must NEVER fall back to openPrivacyPolicy`);
        if (scenario.name === 'normal native call') {
            assert.equal(calls.ump, 1, 'ad_privacy on native must invoke showPrivacyOptions once');
        }
    }
});

test('R1: MonetizationManager, PopupsController, and native bridges maintain privacy SRP contracts', () => {
    const mmSrc = stripTsComments(readRepoFile('assets/scripts/core/MonetizationManager.ts'));
    assert.match(mmSrc, /isPrivacyOptionsRequired\s*\(\s*\)\s*:\s*boolean/);
    assert.match(mmSrc, /openPrivacyPolicy\s*\(\s*\)\s*:\s*void/);
    assert.match(mmSrc, /showPrivacyOptions\s*\(\s*\)\s*:\s*void/);

    const showPrivacyBlock = mmSrc.match(/public\s+showPrivacyOptions\s*\([^)]*\)\s*:\s*void\s*\{([\s\S]*?)\n    \}/);
    assert.ok(showPrivacyBlock, 'MonetizationManager.showPrivacyOptions() method body not found');
    assert.ok(
        !showPrivacyBlock[1].includes('openPrivacyPolicy') && !showPrivacyBlock[1].includes('openURL'),
        'MonetizationManager.showPrivacyOptions() must NEVER fall back to openPrivacyPolicy or sys.openURL',
    );

    const popupsSrc = stripTsComments(readRepoFile('assets/scripts/ui/PopupsController.ts'));
    assert.ok(!popupsSrc.includes('AD PRIVACY & POLICY'), 'Legacy combined "AD PRIVACY & POLICY" label must be removed');
    assert.ok(popupsSrc.includes("btn_privacy_policy"), 'PopupsController must register btn_privacy_policy');
    assert.ok(popupsSrc.includes("btn_ad_privacy"), 'PopupsController must register btn_ad_privacy');
    assert.ok(popupsSrc.includes('isPrivacyOptionsRequired()'), 'PopupsController must gate btn_ad_privacy via isPrivacyOptionsRequired()');
    assert.ok(popupsSrc.includes('openPrivacyPolicy()'), 'btn_privacy_policy must invoke openPrivacyPolicy()');
    assert.ok(popupsSrc.includes('showPrivacyOptions()'), 'btn_ad_privacy must invoke showPrivacyOptions()');

    const iosBridge = readRepoFile('native/ios/admob/AdMobBridge.mm');
    assert.match(iosBridge, /\+\s*\(\s*BOOL\s*\)\s*isPrivacyOptionsRequired\b/);
    assert.match(iosBridge, /\+\s*\(\s*void\s*\)\s*showPrivacyOptions\b/);
    const iosPrivacyMethod = iosBridge.match(/\+\s*\(\s*void\s*\)\s*showPrivacyOptions\s*\{([\s\S]*?)\n\}/);
    assert.ok(iosPrivacyMethod, 'iOS AdMobBridge.showPrivacyOptions body not found');
    assert.ok(!/openURL|PRIVACY_POLICY_URL/i.test(iosPrivacyMethod[1]), 'iOS showPrivacyOptions must never open a URL');

    const androidBridge = readRepoFile('native/android/admob/AdMobBridge.java');
    assert.match(androidBridge, /public\s+static\s+boolean\s+isPrivacyOptionsRequired\s*\(\s*\)/);
    assert.match(androidBridge, /public\s+static\s+void\s+showPrivacyOptions\s*\(\s*\)/);
    const androidPrivacyMethod = androidBridge.match(/public\s+static\s+void\s+showPrivacyOptions\s*\(\s*\)\s*\{([\s\S]*?)\n    \}/);
    assert.ok(androidPrivacyMethod, 'Android AdMobBridge.showPrivacyOptions body not found');
    assert.ok(!/ACTION_VIEW|PRIVACY_POLICY_URL|openURL/i.test(androidPrivacyMethod[1]), 'Android showPrivacyOptions must never open a URL');
});

// ---------------------------------------------------------------------------
// R2: Rewarded Ad, UMP and age protection, TestFlight QA Support & Telemetry
// ---------------------------------------------------------------------------

test('R2: AdMobConfig preserves production IDs, disables test mode, and supports runtime testDeviceIdentifiers', async () => {
    const { ADMOB_CONFIG, getConfiguredTestDeviceIdentifiers } = await import('../assets/scripts/core/AdMobConfig.ts');

    assert.equal(ADMOB_CONFIG.USE_TEST_ADS_ANDROID, false);
    assert.equal(ADMOB_CONFIG.USE_TEST_ADS_IOS, false);
    assert.equal(ADMOB_CONFIG.PROD_ANDROID.appId, 'ca-app-pub-2271052258925299~9087225241');
    assert.equal(ADMOB_CONFIG.PROD_ANDROID.rewarded, 'ca-app-pub-2271052258925299/4683790855');
    assert.equal(ADMOB_CONFIG.PROD_IOS.appId, 'ca-app-pub-2271052258925299~1755530130');
    assert.equal(ADMOB_CONFIG.PROD_IOS.rewarded, 'ca-app-pub-2271052258925299/1563958447');

    assert.ok(Array.isArray(ADMOB_CONFIG.TEST_DEVICE_IDENTIFIERS), 'TEST_DEVICE_IDENTIFIERS must exist as an array');
    assert.equal(ADMOB_CONFIG.TEST_DEVICE_IDENTIFIERS.length, 0, 'Committed TEST_DEVICE_IDENTIFIERS must be empty');

    const prevOverride = globalThis.__SCREW_OUT_TEST_DEVICE_IDS__;
    try {
        delete globalThis.__SCREW_OUT_TEST_DEVICE_IDS__;
        assert.deepEqual(getConfiguredTestDeviceIdentifiers(), []);

        globalThis.__SCREW_OUT_TEST_DEVICE_IDS__ = [' device-alpha ', 'device-beta', 'device-alpha', '', 'YOUR_TEST_DEVICE_ID'];
        assert.deepEqual(getConfiguredTestDeviceIdentifiers(), ['device-alpha', 'device-beta']);
    } finally {
        if (prevOverride === undefined) delete globalThis.__SCREW_OUT_TEST_DEVICE_IDS__;
        else globalThis.__SCREW_OUT_TEST_DEVICE_IDS__ = prevOverride;
    }
});

test('R2: MonetizationLogic backoff, testDeviceIdentifiers normalization, feedback copy, detail parsing, and telemetry', async () => {
    const logic = await import('../assets/scripts/core/MonetizationLogic.ts');

    // normalizeTestDeviceIdentifiers
    assert.deepEqual(logic.normalizeTestDeviceIdentifiers(undefined), []);
    assert.deepEqual(logic.normalizeTestDeviceIdentifiers(null), []);
    assert.deepEqual(logic.normalizeTestDeviceIdentifiers('   '), []);
    assert.deepEqual(
        logic.normalizeTestDeviceIdentifiers(' devA , devB, devA , , YOUR_TEST_DEVICE_ID , placeholder '),
        ['devA', 'devB'],
    );
    assert.deepEqual(
        logic.normalizeTestDeviceIdentifiers('["dev1", " dev2 ", "dev1", "", "null"]'),
        ['dev1', 'dev2'],
    );
    assert.deepEqual(
        logic.normalizeTestDeviceIdentifiers(['id-1', ' id-2 ', 'id-1', 42, null, '']),
        ['id-1', 'id-2'],
    );

    // computePreloadBackoffSeconds: [2, 5, 15, 30], null for >= 4
    assert.equal(logic.computePreloadBackoffSeconds(0), 2);
    assert.equal(logic.computePreloadBackoffSeconds(1), 5);
    assert.equal(logic.computePreloadBackoffSeconds(2), 15);
    assert.equal(logic.computePreloadBackoffSeconds(3), 30);
    assert.equal(logic.computePreloadBackoffSeconds(4), null);
    assert.equal(logic.computePreloadBackoffSeconds(10), null);
    assert.equal(logic.computePreloadBackoffSeconds(-1), null);
    assert.equal(logic.computePreloadBackoffSeconds(Number.NaN), null);

    // getRewardedAdFeedbackMessage
    for (const reason of ['dismissed', 'loading', 'consent_required', 'not_ready', 'unavailable', 'present_failed', 'timeout', 'error']) {
        const msg = logic.getRewardedAdFeedbackMessage(reason);
        assert.equal(typeof msg, 'string', `Expected actionable string for reason "${reason}"`);
        assert.ok(msg.trim().length >= 6, `Feedback message for "${reason}" too short: "${msg}"`);
    }
    assert.equal(logic.getRewardedAdFeedbackMessage('busy'), null);
    assert.equal(logic.getRewardedAdFeedbackMessage('completed'), null);

    // parseNativeBridgeDetail
    const parsedJson = logic.parseNativeBridgeDetail(
        JSON.stringify({ placement: 'revive', reason: 'not_ready', code: 3, message: 'No fill', attempt: 2, delaySec: 15, privacyRequired: true, canRequestAds: true }),
    );
    assert.equal(parsedJson.placement, 'revive');
    assert.equal(parsedJson.reason, 'not_ready');
    assert.equal(parsedJson.code, 3);
    assert.equal(parsedJson.message, 'No fill');
    assert.equal(parsedJson.attempt, 2);
    assert.equal(parsedJson.delaySec, 15);
    assert.equal(parsedJson.privacyRequired, true);
    assert.equal(parsedJson.canRequestAds, true);

    assert.doesNotThrow(() => logic.parseNativeBridgeDetail(''));
    assert.doesNotThrow(() => logic.parseNativeBridgeDetail('legacy plain error'));
    assert.doesNotThrow(() => logic.parseNativeBridgeDetail('{malformed-json'));
    const parsedLegacy = logic.parseNativeBridgeDetail('legacy plain error');
    assert.equal(parsedLegacy.message, 'legacy plain error');

    // buildAnalyticsEvent
    const extraParams = { placement: 'unlock_box', attempt: 1 };
    const evt = logic.buildAnalyticsEvent(
        'admob_rewarded_load_failed',
        { appVersion: '1.1.0', platform: 'iOS', isNative: true, level: 4 },
        extraParams,
    );
    assert.ok(evt && typeof evt === 'object');
    assert.equal(evt.event ?? evt.name ?? evt.eventName, 'admob_rewarded_load_failed');
    assert.equal(evt.placement ?? evt.params?.placement, 'unlock_box');
    assert.deepEqual(extraParams, { placement: 'unlock_box', attempt: 1 }, 'buildAnalyticsEvent must not mutate caller params');
});

test('R2: RewardedAdService two-phase timeout survives >20s once opened, blocks concurrent show, and completes cleanly', async () => {
    const { RewardedAdService } = await import('../assets/scripts/shared/RewardedAdService.ts');

    mockNativeCalls.length = 0;
    mockCcState.sys.isNative = true;
    mockCcState.sys.os = 'iOS';

    RewardedAdService.init({
        iosBridgeClass: 'AdMobBridge',
        androidBridgeClass: 'com/screwout/ads/AdMobBridge',
    });

    mock.timers.enable({ apis: ['setTimeout'] });
    try {
        // 1. Active ad opens at 4s, survives 35s (> old 20s timeout and > 15s Phase 1 timeout), blocks duplicate show, and completes
        const activePromise = RewardedAdService.show('revive');
        await Promise.resolve();
        await Promise.resolve();

        assert.equal(mockNativeCalls.length, 1);
        assert.deepEqual(mockNativeCalls[0], ['AdMobBridge', 'showRewardedAd:', 'revive']);
        assert.equal(RewardedAdService.isShowing, true);

        // Advance 4s (within 15s handshake), then notify native opened -> switches to 120s Phase 2 timer
        mock.timers.tick(4000);
        assert.equal(typeof globalThis.__northendOnRewardedAdProgress, 'function', 'RewardedAdService.init must register __northendOnRewardedAdProgress');
        globalThis.__northendOnRewardedAdProgress('opened');

        // Advance 35s: must NOT time out at 15s or 20s
        mock.timers.tick(35000);
        assert.equal(RewardedAdService.isShowing, true, 'Ad still presenting at 39s must not time out after rewarded_opened');

        // Concurrent duplicate show() must immediately resolve { rewarded: false, reason: 'busy' } without disturbing active ad
        const dupResult = await RewardedAdService.show('unlock_box');
        assert.deepEqual(dupResult, { rewarded: false, reason: 'busy' });
        assert.equal(mockNativeCalls.length, 1, 'Duplicate show() must not invoke native bridge');
        assert.equal(RewardedAdService.isShowing, true);

        // Native finishes with reward earned + dismissed -> rewarded_complete
        globalThis.__northendOnRewardedAdResult(true, 'completed');
        const activeResult = await activePromise;
        assert.deepEqual(activeResult, { rewarded: true, reason: 'completed' });
        assert.equal(RewardedAdService.isShowing, false);

        // 2. If rewarded_opened NEVER fires, Phase 1 handshake timeout triggers around 15s
        const hungPromise = RewardedAdService.show('paint_double_reward');
        await Promise.resolve();
        await Promise.resolve();
        assert.equal(RewardedAdService.isShowing, true);

        mock.timers.tick(16000);
        const hungResult = await hungPromise;
        assert.deepEqual(hungResult, { rewarded: false, reason: 'timeout' });
        assert.equal(RewardedAdService.isShowing, false);
    } finally {
        mock.timers.reset();
    }
});

test('R2: Native iOS & Android bridges implement age protection and UMP sequencing, show guards, bounded retry, and zero leaked device IDs', () => {
    const mm = readRepoFile('native/ios/admob/AdMobBridge.mm');
    assert.doesNotMatch(mm, /requestTrackingAuthorization|ATTrackingManager/);
    const init = mm.indexOf('[ins requestConsent]');
    assert.ok(init > 0);
    for (const flag of ['ageRestrictedTreatment = GADAgeRestrictedTreatmentChild',
        'maxAdContentRating = GADMaxAdContentRatingGeneral',
        'publisherPrivacyPersonalizationState = GADPublisherPrivacyPersonalizationStateDisabled',
        'coarseLocationCollectionEnabled = NO']) {
        assert.ok(mm.indexOf(flag) >= 0 && mm.indexOf(flag) < init, flag);
    }
    assert.match(mm, /params.tagForUnderAgeOfConsent = YES;/);
    assert.ok(mm.indexOf('params.tagForUnderAgeOfConsent = YES;') < mm.indexOf('requestConsentInfoUpdateWithParameters:'));
    assert.ok(mm.includes('if (!UMPConsentInformation.sharedInstance.canRequestAds) return;'));
    assert.ok(mm.includes('UMPConsentInformation') && mm.includes('UMPConsentForm'), 'AdMobBridge.mm must integrate Google UMP');
    assert.ok(mm.includes('isPresenting') && mm.includes('presentingAd'), 'AdMobBridge.mm must guard concurrent presentation & stale delegates');
    assert.match(mm, /(?:kMaxPreloadRetries|MAX_PRELOAD_RETRIES)\s*=\s*4\b/);
    assert.ok(mm.includes('setTestDeviceIdentifiers') && mm.includes('testDeviceIdentifiers'), 'AdMobBridge.mm must support configurable testDeviceIdentifiers');
    assert.ok(mm.includes('rewarded_opened'), 'AdMobBridge.mm must emit rewarded_opened');

    const java = readRepoFile('native/android/admob/AdMobBridge.java');
    assert.ok(java.includes('WeakReference<Activity>'), 'AdMobBridge.java must hold Activity via WeakReference');
    assert.ok(java.includes('onResume(') && java.includes('detachActivity('), 'AdMobBridge.java must expose onResume and detachActivity lifecycle hooks');
    assert.ok(java.includes('ConsentInformation') && java.includes('UserMessagingPlatform'), 'AdMobBridge.java must integrate Google UMP');
    assert.ok(java.includes('sIsShowing') && java.includes('sPresentingAd'), 'AdMobBridge.java must guard concurrent shows & stale callbacks');
    assert.match(java, /PRELOAD_BACKOFF_SECONDS\s*=\s*\{\s*2\s*,\s*5\s*,\s*15\s*,\s*30\s*\}/);
    assert.match(java, /MAX_PRELOAD_RETRIES\s*=\s*(?:4|PRELOAD_BACKOFF_SECONDS\.length)\b/);
    assert.ok(java.includes('setTestDeviceIdentifiers') && java.includes('setTestDeviceIds'), 'AdMobBridge.java must support configurable testDeviceIdentifiers');
    assert.ok(java.includes('rewarded_opened'), 'AdMobBridge.java must emit rewarded_opened');

    // Guard against leaked personal 32-char MD5/IDFA test device IDs in source control
    const filesToScan = [
        'assets/scripts/core/AdMobConfig.ts',
        'native/ios/admob/AdMobBridge.mm',
        'native/android/admob/AdMobBridge.java',
        'native/engine/ios/Info.plist',
        'native/engine/android/app/AndroidManifest.xml',
        'native/engine/android/app/build.gradle',
        'tools/build_ios.sh',
        'tools/build_android.sh',
    ];
    for (const rel of filesToScan) {
        const content = readRepoFile(rel);
        const matches = content.match(/["'][0-9a-fA-F]{32}["']/g) || [];
        assert.equal(matches.length, 0, `${rel} must not contain hardcoded 32-hex device IDs (${matches.join(', ')})`);
    }
});

// ---------------------------------------------------------------------------
// R3: Version Sync & Production Hardening
// ---------------------------------------------------------------------------

test('R3: MonetizationManager.APP_VERSION matches release/version.json and set_versions.py check succeeds', () => {
    const versionJson = JSON.parse(readRepoFile('release/version.json'));
    const mmSrc = readRepoFile('assets/scripts/core/MonetizationManager.ts');
    const verMatch = mmSrc.match(/APP_VERSION\s*=\s*['"]([^'"]+)['"]/);
    assert.ok(verMatch, 'MonetizationManager.APP_VERSION declaration not found');
    assert.equal(
        verMatch[1],
        versionJson.version,
        `MonetizationManager.APP_VERSION (${verMatch[1]}) must equal release/version.json (${versionJson.version})`,
    );

    const out = execFileSync('python3', ['tools/set_versions.py', 'check'], {
        cwd: PROJECT_ROOT,
        encoding: 'utf8',
    });
    assert.match(out, /OK|match|1\.1\.0|\d+\.\d+\.\d+/i);
});

test('R3: iOS Info.plist & Android manifest/gradle/proguard/AppActivity satisfy production hardening invariants', () => {
    // iOS Info.plist
    const plistRel = 'native/engine/ios/Info.plist';
    const plist = readRepoFile(plistRel);
    if (process.platform === 'darwin') {
        execFileSync('plutil', ['-lint', plistRel], { cwd: PROJECT_ROOT, encoding: 'utf8' });
    }
    assert.ok(plist.includes('<key>SKAdNetworkItems</key>'), 'Info.plist must include SKAdNetworkItems');
    assert.ok(plist.includes('cstr6suwn9.skadnetwork'), 'Info.plist must include Google AdMob SKAdNetworkIdentifier');
    assert.ok((plist.match(/<key>SKAdNetworkIdentifier<\/key>/g) || []).length >= 2, 'Info.plist must include standard Google/AdMob SKAdNetworkItems beyond single placeholder');
    assert.ok(plist.includes('ca-app-pub-2271052258925299~1755530130'), 'Info.plist must preserve production GADApplicationIdentifier');
    assert.doesNotMatch(plist, /NSUserTrackingUsageDescription/);
    assert.match(plist, /<key>GADDelayAppMeasurementInit<\/key>\s*<true\/>/);
    assert.ok(!plist.includes('AdMobTestDeviceIdentifiers'), 'Committed Info.plist must NOT contain AdMobTestDeviceIdentifiers');

    // AndroidManifest.xml
    const manifest = readRepoFile('native/engine/android/app/AndroidManifest.xml');
    assert.ok(manifest.includes('com.google.android.gms.permission.AD_ID'));
    assert.ok(manifest.includes('android.permission.VIBRATE'));
    assert.ok(manifest.includes('android:usesCleartextTraffic="false"'));
    assert.ok(manifest.includes('com.android.vending.BILLING') && manifest.includes('tools:node="remove"'));
    assert.ok(manifest.includes('android:screenOrientation="portrait"'));
    assert.ok(manifest.includes('com.screwout.ads.TEST_DEVICE_IDENTIFIERS'), 'AndroidManifest.xml must declare TEST_DEVICE_IDENTIFIERS meta-data placeholder');
    assert.ok(!manifest.includes('android:extractNativeLibs="true"'));

    // build.gradle
    const gradle = readRepoFile('native/engine/android/app/build.gradle');
    const ndkMatches = gradle.match(/ndkVersion\s+PROP_NDK_VERSION/g) || [];
    assert.equal(ndkMatches.length, 1, `build.gradle should have exactly 1 ndkVersion line, found ${ndkMatches.length}`);
    assert.ok(gradle.includes('ADMOB_TEST_DEVICE_IDS'), 'build.gradle must configure ADMOB_TEST_DEVICE_IDS manifestPlaceholder');
    assert.ok(gradle.includes('useLegacyPackaging = false'), 'build.gradle must keep 16KB uncompressed jniLibs packaging');

    // proguard-rules.pro
    const proguard = readRepoFile('native/engine/android/app/proguard-rules.pro');
    assert.match(proguard, /-keep\s+class\s+com\.screwout\.ads\.AdMobBridge[\s\S]*public\s+static\s+\*/);

    // AppActivity.java
    const appActivity = readRepoFile('native/engine/android/app/src/com/cocos/game/AppActivity.java');
    assert.ok(appActivity.includes('AdMobBridge.attachActivity(this)'), 'AppActivity.onCreate must call AdMobBridge.attachActivity(this)');
    assert.ok(appActivity.includes('AdMobBridge.onResume(this)'), 'AppActivity.onResume must call AdMobBridge.onResume(this)');
    assert.ok(appActivity.includes('AdMobBridge.detachActivity(this)'), 'AppActivity.onDestroy must call AdMobBridge.detachActivity(this)');
});

// ---------------------------------------------------------------------------
// R4: Workspace Policy Compliance & Native Bridge Byte-for-Byte Parity
// ---------------------------------------------------------------------------

test('R4: Zero external shared-dir references, zero banned monetization/ad symbols, and exact native bridge parity', () => {
    // 1. Self-contained repo: zero external parent-shared or shared build-tools references
    assert.ok(fs.existsSync(path.join(PROJECT_ROOT, 'assets/scripts/shared/index.ts')), 'Vendored assets/scripts/shared/index.ts must exist');

    const scanRoots = ['assets', 'native', 'tools', 'tests', 'settings', '.github'];
    const textExts = ['.ts', '.tsx', '.js', '.mjs', '.cjs', '.py', '.sh', '.json', '.xml', '.plist', '.gradle', '.yml', '.yaml', '.md', '.mm', '.h', '.java'];
    const forbiddenRelShared = ['..', 'shared', ''].join('/');
    const forbiddenSharedTools = ['shared', 'build-tools'].join('/');

    for (const root of scanRoots) {
        for (const rel of collectFiles(root, textExts)) {
            const text = readRepoFile(rel);
            assert.ok(
                !text.includes(forbiddenRelShared) && !text.includes(forbiddenSharedTools),
                `External shared reference found in ${rel}`,
            );
        }
    }

    // 2. Zero IAP / subscription / paid ad-removal / interstitial / banner symbols
    const bannedMonetizationRe = /\b(IAPManager|purchaseProduct|buyProduct|removeAds|remove_ads|noAds|StoreKit|SKPaymentQueue|BillingClient|launchBillingFlow)\b/i;
    const bannedAdFormatRe = /(InterstitialAd|\bAdView\b|GADBannerView|showInterstitial|showBanner|loadInterstitial|loadBanner)/i;

    for (const rel of collectFiles('assets/scripts', ['.ts'])) {
        const clean = stripTsComments(readRepoFile(rel));
        assert.ok(!bannedMonetizationRe.test(clean), `Banned IAP/paid-ad-removal symbol in ${rel}`);
        assert.ok(!bannedAdFormatRe.test(clean), `Banned interstitial/banner symbol in ${rel}`);
    }
    for (const rel of collectFiles('native', ['.mm', '.h', '.java'])) {
        const src = readRepoFile(rel);
        assert.ok(!bannedMonetizationRe.test(src), `Banned IAP/paid-ad-removal symbol in ${rel}`);
        assert.ok(!bannedAdFormatRe.test(src), `Banned interstitial/banner symbol in ${rel}`);
    }

    // 3. Byte-for-byte parity between native/{ios,android} canonical bridges and native/engine/ copies
    const parityPairs = [
        ['native/ios/admob/AdMobBridge.h', 'native/engine/ios/AdMobBridge.h'],
        ['native/ios/admob/AdMobBridge.mm', 'native/engine/ios/AdMobBridge.mm'],
        ['native/android/admob/AdMobBridge.java', 'native/engine/android/app/src/main/java/com/screwout/ads/AdMobBridge.java'],
    ];
    for (const [a, b] of parityPairs) {
        assert.equal(
            Buffer.compare(readRepoBuffer(a), readRepoBuffer(b)),
            0,
            `Native bridge parity mismatch: ${a} !== ${b}`,
        );
    }
});

test('Android applies family-safe request settings before initialization and requires consent before load', () => {
    const src = readRepoFile('native/android/admob/AdMobBridge.java');
    assert.match(src, /setTagForUnderAgeOfConsent\(true\)/);
    assert.doesNotMatch(src, /setTagForUnderAgeOfConsent\(false\)/);
    assert.match(src, /setTagForChildDirectedTreatment\(RequestConfiguration.TAG_FOR_CHILD_DIRECTED_TREATMENT_TRUE\)/);
    assert.match(src, /setMaxAdContentRating\(RequestConfiguration.MAX_AD_CONTENT_RATING_G\)/);
    assert.ok(src.indexOf('sFamilySettingsApplied = true;') < src.indexOf('startMobileAdsSdk(uiAct)'));
    assert.match(src, /if \(!sFamilySettingsApplied \|\| sMobileAdsInitialized \|\| sMobileAdsInitializing\)/);
    assert.match(src, /if \(!sFamilySettingsApplied \|\| !sMobileAdsInitialized \|\| sConsentInfo == null \|\| !sConsentInfo.canRequestAds\(\)\)/);
});
