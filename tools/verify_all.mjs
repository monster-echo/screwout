#!/usr/bin/env node
/**
 * Canonical Gate 1 Verification Orchestrator for Screw Out: Sweet Jam (100% self-contained).
 *
 * Pipeline:
 *   1. Asset validation + version parity check + zero external shared-dir check
 *   2. Pure-TS unit, regression, and monetization hardening tests
 *   3. Cocos Creator 3.8.6 headless web-mobile build + apply_brand_splash_ci.py + check_release.py
 *   4. Multi-viewport QA playtest (tools/qa_playtest_all_ui.mjs)
 *   5. Autoplay levels 1..5 + E2E rewards & guardrails
 *   6. Static Native SOP check + STAGE=debug build_android.sh + STAGE=sim build_ios.sh (fallback STAGE=xcode)
 *
 * Flags:
 *   --skip-web-build    Skip step 3 Cocos web-mobile rebuild (still runs apply_brand_splash_ci + check_release)
 *   --skip-native       Skip native Gradle/Xcode compilation (still runs static native SOP checks)
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');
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
        throw new Error(`Missing required file: ${relPath}`);
    }
    return fs.readFileSync(full, 'utf8');
}

function checkSelfContainedRepo() {
    console.log('\n=== [1c. Self-Contained Repo Check] ===');
    const scanDirs = ['assets', 'native', 'tools', 'tests', 'extensions', '.github'];
    const forbiddenRelShared = ['..', 'shared', ''].join('/');
    const forbiddenSharedTools = ['shared', 'build-tools'].join('/');
    const violations = [];

    const walk = (dir) => {
        if (!fs.existsSync(dir)) return;
        for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
            if (ent.name === 'node_modules' || ent.name === '__pycache__' || ent.name === '.git') continue;
            const full = path.join(dir, ent.name);
            if (ent.isDirectory()) {
                walk(full);
                continue;
            }
            if (!/\.(ts|tsx|js|mjs|cjs|py|sh|yml|yaml|json|md|xml|plist|gradle|txt|h|mm|java)$/i.test(ent.name)) {
                continue;
            }
            const rel = path.relative(PROJECT_ROOT, full).replace(/\\/g, '/');
            if (rel === 'tests/monetization_hardening.test.mjs') continue;
            const text = fs.readFileSync(full, 'utf8');
            const lines = text.split('\n');
            for (let i = 0; i < lines.length; i++) {
                const line = lines[i];
                if (line.includes(forbiddenRelShared) || line.includes(forbiddenSharedTools)) {
                    violations.push(`${rel}:${i + 1}: ${line.trim()}`);
                }
            }
        }
    };

    for (const d of scanDirs) {
        walk(path.join(PROJECT_ROOT, d));
    }
    if (violations.length > 0) {
        throw new Error(`Found external shared references:\n  - ${violations.join('\n  - ')}`);
    }
    console.log('[1c. Self-Contained Repo Check] OK (0 external shared references)');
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

    // 4. AdMobBridge.java & AdMobBridge.mm (100% Rewarded Video Only + engine copy sync)
    const javaBridge = readRequired('native/android/admob/AdMobBridge.java');
    const engineJavaBridge = readRequired('native/engine/android/app/src/main/java/com/screwout/ads/AdMobBridge.java');
    const mmBridge = readRequired('native/ios/admob/AdMobBridge.mm');
    const engineMmBridge = readRequired('native/engine/ios/AdMobBridge.mm');
    const hBridge = readRequired('native/ios/admob/AdMobBridge.h');
    const engineHBridge = readRequired('native/engine/ios/AdMobBridge.h');

    if (javaBridge !== engineJavaBridge) {
        failures.push('native/android/admob/AdMobBridge.java differs from native/engine/android/.../AdMobBridge.java');
    }
    if (mmBridge !== engineMmBridge || hBridge !== engineHBridge) {
        failures.push('native/ios/admob/AdMobBridge.{h,mm} differs from native/engine/ios/AdMobBridge.{h,mm}');
    }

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
    if (!plist.includes('SKAdNetworkItems')) {
        failures.push('Info.plist missing SKAdNetworkItems');
    }

    if (failures.length > 0) {
        throw new Error(`Native SOP static checks failed:\n  - ${failures.join('\n  - ')}`);
    }
    console.log('[6a. Native SOP Static Checks] OK');
}

function main() {
    // Step 1: Asset validation, version sync, and self-contained repo check
    runCmd('1a. Validate Assets & Promo Media', 'python3', ['tools/validate_assets.py']);
    runCmd('1b. Version Sync Check', 'python3', ['tools/set_versions.py', 'check']);
    checkSelfContainedRepo();

    // Step 2: Core Pure-TS, Regression & Monetization Hardening Unit Tests
    runCmd('2a. Core Logic Unit Tests', 'node', ['--experimental-strip-types', 'tests/core_logic.test.mjs']);
    runCmd('2b. Challenger Regression Tests', 'node', ['--experimental-strip-types', 'tests/challenger_regression.test.mjs']);
    runCmd('2c. Monetization Hardening Tests', 'node', ['--experimental-strip-types', 'tests/monetization_hardening.test.mjs']);

    // Step 3: Cocos web-mobile build + self-contained brand splash + release check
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
    runCmd('3b. Apply Brand Splash', 'python3', [path.join(PROJECT_ROOT, 'tools/apply_brand_splash_ci.py'), PROJECT_ROOT]);
    runCmd('3c. Release Health Check', 'python3', [path.join(PROJECT_ROOT, 'tools/check_release.py'), PROJECT_ROOT]);

    // Step 4: Multi-Viewport E2E UI Playtest
    runCmd('4. Multi-Viewport QA Playtest', 'node', ['tools/qa_playtest_all_ui.mjs']);

    // Step 5: Autoplay Levels 1..5 & E2E Rewards
    runCmd('5a. Autoplay Levels 1..5', 'node', ['tools/autoplay_all_levels.mjs', '--from', '1', '--to', '5', '--interval', '350']);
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
