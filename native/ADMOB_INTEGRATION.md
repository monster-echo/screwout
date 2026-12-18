# Google AdMob Integration Guide (Screw Out: Sweet Jam)

Rewarded-Video-Only IAA integration (`assets/scripts/shared/RewardedAdService.ts` + AdMob/UMP/ATT native bridges) for Apple App Store (iOS), Google Play (Android), WeChat/Douyin Mini Games, and Web. Zero IAP, zero interstitials, zero banners.

- **Ad Unit Config:** `assets/scripts/core/AdMobConfig.ts` keeps production Rewarded Ad IDs in Release/TestFlight builds (`USE_TEST_ADS_* = false`, zero rewarded-ad bypasses). Native `DEBUG` / `FLAG_DEBUGGABLE` builds force Google's official test Rewarded IDs.
- **Pure Logic & Telemetry:** `assets/scripts/core/MonetizationLogic.ts` implements privacy routing, test device ID normalization, bounded preload backoff (`[2, 5, 15, 30]`s, max 4 retries), player-facing failure feedback, native JSON payload parsing, and structured telemetry.
- **Runtime Bridge:** `assets/scripts/core/MonetizationManager.ts` (synced `APP_VERSION` with `release/version.json`) initializes `RewardedAdService` (two-phase timeout: 15s present handshake → 120s active presentation session on `rewarded_opened`), `HapticsKit`, and native UMP/ATT.
- **Settings Privacy Controls (SRP):** `assets/scripts/ui/PopupsController.ts` exposes two single-responsibility buttons:
  - `btn_privacy_policy` (`PRIVACY POLICY`): always visible; opens `MonetizationManager.PRIVACY_POLICY_URL` via `sys.openURL(...)`.
  - `btn_ad_privacy` (`AD PRIVACY`): visible **only** when native `isPrivacyOptionsRequired()` reports `privacyOptionsRequirementStatus == REQUIRED`; invokes Google UMP privacy options without any URL fallback.

---

## 1. Native Bridge & Callback Contract (`__SCREW_OUT_ADMOB_CB__`)

Native bridges emit JSON payloads via `window.__SCREW_OUT_ADMOB_CB__(event, detail)`:
- `att_status` — iOS ATT completion (`status`).
- `consent_updated` — UMP update/form completion (`canRequestAds`, `privacyRequired`); refreshes Settings `Ad Privacy` visibility.
- `sdk_ready` — `GADMobileAds` / `MobileAds` initialized.
- `rewarded_loading` / `rewarded_loaded` / `rewarded_load_failed` — preload lifecycle (`attempt`, `willRetry`, `delaySec`, `code`, `message`).
- `rewarded_opened` — switches `RewardedAdService` from 15s handshake timeout to 120s active session timeout.
- `rewarded_earned` / `rewarded_complete` / `rewarded_dismissed` / `rewarded_failed` — presentation outcome (`placement`, `reason`, `code`, `message`).
- `privacy_options_closed` / `privacy_options_failed` — UMP privacy form outcome (`privacyRequired`, `reason`, `code`, `message`).

---

## 2. QA / TestFlight `testDeviceIdentifiers` Workflow

Personal device IDs are **never** committed in source control (`ADMOB_CONFIG.TEST_DEVICE_IDENTIFIERS` is empty `[]`). QA/TestFlight devices can enable AdMob test-ad mode while keeping production Ad Unit IDs via any of:
1. **JS Runtime Override:** Set `globalThis.__SCREW_OUT_TEST_DEVICE_IDS__` (array, JSON array string, or CSV) before `MonetizationManager.ins.initAdMob()`.
2. **iOS Build-Time Injection:** `ADMOB_TEST_DEVICE_IDS="id1,id2" STAGE=ipa ./tools/build_ios.sh` injects `AdMobTestDeviceIdentifiers` into the built/archived `.app/Info.plist` only (never into git-tracked `native/engine/ios/Info.plist`).
3. **Android Build-Time Injection:** `ADMOB_TEST_DEVICE_IDS="id1,id2" STAGE=release ./tools/build_android.sh` passes `-PADMOB_TEST_DEVICE_IDS=...` to Gradle `manifestPlaceholders` (`com.screwout.ads.TEST_DEVICE_IDENTIFIERS`).

---

## 3. Android (Google Play) Setup

Build via `./tools/build_android.sh` (100% self-contained), which syncs `native/android/admob/AdMobBridge.java`, `AppActivity` lifecycle hooks (`attachActivity`, `onResume`, `detachActivity`), `native/android/res/` adaptive icons, Android 16KB page-size flags (`-DANDROID_SUPPORT_FLEXIBLE_PAGE_SIZES=ON`, `useLegacyPackaging = false`, `-Wl,-z,max-page-size=16384`), and `tools/apply_brand_splash_ci.py`.

---

## 4. iOS (App Store / TestFlight) Setup

Build via `./tools/build_ios.sh` (100% self-contained), which syncs `native/ios/admob/AdMobBridge.{h,mm}` with `-fobjc-arc`, CocoaPods `Google-Mobile-Ads-SDK` + `GoogleUserMessagingPlatform`, ATT sequencing + `SKAdNetworkItems` in `Info.plist`, `PrivacyInfo.xcprivacy`, multi-size `Assets.car`, and `tools/apply_brand_splash_ci.py`.

---

## 5. Ad Placements Currently Wired in Game

| Placement | Format | Trigger |
| :--- | :--- | :--- |
| `unlock_box` | Rewarded | Tapping a locked pastry box (`box_locked`) during gameplay |
| `revive` | Rewarded | Tapping `FREE REVIVE (AD)` on Tray Full popup |
| `skill_refill` | Rewarded | Using `+1 SLOT` / `CLEAR` / `MELT` when inventory is `0` |
| `paint_double_reward` | Rewarded | Tapping `2X` double-claim button after completing a pixel artwork |

---

## 6. Verification Commands

```bash
python3 tools/set_versions.py check
node --experimental-strip-types tests/core_logic.test.mjs
node --experimental-strip-types tests/challenger_regression.test.mjs
node --experimental-strip-types tests/monetization_hardening.test.mjs
node tools/verify_all.mjs
```
