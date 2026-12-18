#!/usr/bin/env node
/**
 * Canonical Gate 1 Verification Orchestrator for Screw Out: Sweet Jam.
 *
 * Pipeline:
 *   1. python3 tools/validate_assets.py
 *   2. node --experimental-strip-types tests/core_logic.test.mjs
 *   3. Cocos Creator 3.8.6 headless web-mobile build + apply_brand_splash.py + check_release.py
 *   4. node tools/qa_playtest_all_ui.mjs
 *   5. node tools/autoplay_all_levels.mjs --from 1 --to 5 --interval 350
 *   6. Static Native SOP check + STAGE=debug build_android.sh + STAGE=sim build_ios.sh (fallback STAGE=xcode if offline pod install blocks)
 *
 * Flags:
 *   --skip-web-build    Skip step 3 Cocos web-mobile rebuild (still runs apply_brand_splash + check_release)
 *   --skip-native       Skip native Gradle/Xcode compilation (still runs static native SOP checks)
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');
const WORKSPACE_ROOT = path.resolve(PROJECT_ROOT, '..');
const COCOS_BIN = process.env.COCOS || '/Applications/Cocos/Creator/3.8.6/CocosCreator.app/Contents/MacOS/CocosCreator';

const args = new Set(process.argv.slice(2));
const SKIP_WEB_BUILD = args.has('--skip-web-build');
const SKIP_NATIVE = args.has('--skip-native');

function runCmd(label, cmd, cmdArgs, options = {}) {
    const allowedCodes = options.allowedCodes || [0];
    const cwd = options.cwd || PROJECT_ROOT;
    const env = { ...process.env, ...(options.env || {}) };
    console.log(`\n=== [${label}] ===`);
    console.log(`$ ${cmd} ${cmdArgs.join(' ')}`);
    const t0 = Date.now();
    const res = spawnSync(cmd, cmdArgs, {
        cwd,
        env,
        stdio: 'inherit',
        encoding: 'utf8',
    });
    const sec = ((Date.now() - t0) / 1000).toFixed(1);
    if (res.error) {
        throw new Error(`[${label}] Failed to spawn: ${res.error.message}`);
    }
    if (!allowedCodes.includes(res.status)) {
        throw new Error(`[${label}] Failed with exit code ${res.status} after ${sec}s`);
    }
    console.log(`[${label}] OK (${sec}s)`);
}

function readRequired(relPath) {
    const full = path.join(PROJECT_ROOT, relPath);
    if (!fs.existsSync(full)) {
        throw new Error(`Missing required native SOP file: ${relPath}`);
    }
    return fs.readFileSync(full, 'utf8');
}

function runStaticNativeSopChecks() {
    console.log('\n=== [6a. Native SOP Static Checks] ===');
    const failures = [];

    // 1. AndroidManifest.xml
    const manifest = readRequired('native/engine/android/app/AndroidManifest.xml');
    if (manifest.includes('android:extractNativeLibs="true"')) {
        failures.push('AndroidManifest.xml contains banned android:extractNativeLibs="true"');
    }
    if (!manifest.includes('com.google.android.gms.permission.AD_ID')) {
        failures.push('AndroidManifest.xml missing com.google.android.gms.permission.AD_ID');
    }
    if (!manifest.includes('android.permission.VIBRATE')) {
        failures.push('AndroidManifest.xml missing android.permission.VIBRATE');
    }

    // 2. Android CMakeLists.txt (16KB page size alignment)
    const cmake = readRequired('native/engine/android/CMakeLists.txt');
    if (!cmake.includes('16384')) {
        failures.push('native/engine/android/CMakeLists.txt missing -Wl,-z,max-page-size=16384');
    }

    // 3. Android Adaptive Icon resources
    const adaptiveXml = path.join(PROJECT_ROOT, 'native/android/res/mipmap-anydpi-v26/ic_launcher.xml');
    const adaptiveBg = path.join(PROJECT_ROOT, 'native/android/res/values/ic_launcher_background.xml');
    if (!fs.existsSync(adaptiveXml)) failures.push('Missing native/android/res/mipmap-anydpi-v26/ic_launcher.xml');
    if (!fs.existsSync(adaptiveBg)) failures.push('Missing native/android/res/values/ic_launcher_background.xml');

    // 4. AdMobBridge.java & AdMobBridge.mm (100% Rewarded Video Only)
    const javaBridge = readRequired('native/android/admob/AdMobBridge.java');
    const mmBridge = readRequired('native/ios/admob/AdMobBridge.mm');
    const bannedPatterns = [
        /InterstitialAd/i,
        /AdView\b/,
        /GADBannerView/,
        /showInterstitial/i,
        /showBanner/i,
        /loadInterstitial/i,
        /loadBanner/i,
    ];
    for (const pat of bannedPatterns) {
        if (pat.test(javaBridge)) failures.push(`AdMobBridge.java contains banned interstitial/banner pattern: ${pat}`);
        if (pat.test(mmBridge)) failures.push(`AdMobBridge.mm contains banned interstitial/banner pattern: ${pat}`);
    }
    if (!javaBridge.includes('showRewardedAd') || !javaBridge.includes('impact')) {
        failures.push('AdMobBridge.java missing showRewardedAd or impact static alias');
    }
    if (!mmBridge.includes('showRewardedAd:') || !mmBridge.includes('impact:')) {
        failures.push('AdMobBridge.mm missing showRewardedAd: or impact: class method');
    }

    // 5. iOS Info.plist
    const plist = readRequired('native/engine/ios/Info.plist');
    if (plist.includes('accelerometer') || plist.includes('opengles-1')) {
        failures.push('Info.plist contains deprecated UIRequiredDeviceCapabilities (accelerometer/opengles-1)');
    }
    if (!plist.includes('UIInterfaceOrientationPortrait') || !plist.includes('UIRequiresFullScreen')) {
        failures.push('Info.plist missing UIInterfaceOrientationPortrait or UIRequiresFullScreen');
    }

    if (failures.length > 0) {
        throw new Error(`Native SOP static checks failed:\n  - ${failures.join('\n  - ')}`);
    }
    console.log('[6a. Native SOP Static Checks] OK');
}

function main() {
    // Step 1: Asset & Promo Media Validation
    runCmd('1. Validate Assets & Promo Media', 'python3', ['tools/validate_assets.py']);

    // Step 2: Core Pure-TS & Regression Unit Tests
    runCmd('2a. Core Logic Unit Tests', 'node', ['--experimental-strip-types', 'tests/core_logic.test.mjs']);
    if (fs.existsSync(path.join(PROJECT_ROOT, 'tests/challenger_regression.test.mjs'))) {
        runCmd('2b. Challenger Regression Tests', 'node', ['--experimental-strip-types', 'tests/challenger_regression.test.mjs']);
    }

    // Step 3: Cocos web-mobile build + brand splash + check_release
    if (!SKIP_WEB_BUILD) {
        if (!fs.existsSync(COCOS_BIN)) {
            throw new Error(`Cocos Creator binary not found at ${COCOS_BIN}`);
        }
        runCmd(
            '3a. Cocos web-mobile Build',
            COCOS_BIN,
            ['--project', PROJECT_ROOT, '--build', 'platform=web-mobile;debug=false;buildPath=project://build'],
            { allowedCodes: [0, 36] },
        );
    }
    runCmd('3b. Apply Brand Splash', 'python3', [path.join(WORKSPACE_ROOT, 'shared/build-tools/apply_brand_splash.py'), PROJECT_ROOT]);
    runCmd('3c. Release Health Check', 'python3', [path.join(WORKSPACE_ROOT, 'shared/build-tools/check_release.py'), PROJECT_ROOT]);

    // Step 4: Multi-Viewport E2E UI Playtest
    runCmd('4. Multi-Viewport QA Playtest', 'node', ['tools/qa_playtest_all_ui.mjs']);

    // Step 5: Autoplay Levels 1..5
    runCmd('5a. Autoplay Levels 1..5', 'node', ['tools/autoplay_all_levels.mjs', '--from', '1', '--to', '5', '--interval', '350']);

    // Step 5b: E2E Rewards & Monetization Guardrails
    runCmd('5b. E2E Rewards & Guardrails', 'node', ['tools/e2e_rewards_verify.mjs']);

    // Step 6: Native SOP Static + Native Dry Builds
    runStaticNativeSopChecks();
    if (!SKIP_NATIVE) {
        runCmd('6b. Android Debug Build', 'bash', ['./tools/build_android.sh'], { env: { STAGE: 'debug' } });
        try {
            runCmd('6c. iOS Sim Build', 'bash', ['./tools/build_ios.sh'], { env: { STAGE: 'sim' } });
        } catch (err) {
            console.warn(`[6c. iOS Sim Build] Failed (${err.message}); retrying with STAGE=xcode fallback...`);
            runCmd('6c-fallback. iOS Xcode Project Build', 'bash', ['./tools/build_ios.sh'], { env: { STAGE: 'xcode' } });
        }
    }

    console.log('\n================================================');
    console.log('ALL GATE 1 VERIFICATION CHECKS PASSED!');
    console.log('================================================');
}

try {
    main();
} catch (err) {
    console.error(`\n[verify_all] FAILED: ${err.message}`);
    process.exit(1);
}
