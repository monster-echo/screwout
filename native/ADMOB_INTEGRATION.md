# Google AdMob Integration Guide (Screw Out: Sweet Jam)

Rewarded-Video-Only IAA integration (`shared/cocos-kit/RewardedAdService` + AdMob/UMP/ATT native bridges) for Apple App Store (iOS), Google Play (Android), WeChat/Douyin Mini Games, and Web. Zero IAP, zero interstitials, zero banners.

- **Ad Unit Config:** `assets/scripts/core/AdMobConfig.ts` selects production Rewarded Ad IDs by default (`USE_TEST_ADS_* = false`). Native `DEBUG` builds always force Google's official test Rewarded IDs.
- **Runtime Bridge:** `assets/scripts/core/MonetizationManager.ts` (initializes `RewardedAdService`, `HapticsKit`, UMP/ATT on launch, and exposes Settings -> `AD PRIVACY & POLICY`).

---

## 1. Android (Google Play) Setup

Build via `./tools/build_android.sh`, which syncs `native/android/admob/AdMobBridge.java`, `native/android/res/` adaptive icons, Android 16KB page-size flags (`-DANDROID_SUPPORT_FLEXIBLE_PAGE_SIZES=ON`, `useLegacyPackaging = false`, `-Wl,-z,max-page-size=16384`), and `apply_brand_splash.py`.

---

## 2. iOS (App Store) Setup

Build via `./tools/build_ios.sh`, which syncs `native/ios/admob/AdMobBridge.{h,mm}` with `-fobjc-arc`, CocoaPods `Google-Mobile-Ads-SDK` + `GoogleUserMessagingPlatform`, ATT string, `PrivacyInfo.xcprivacy`, multi-size `Assets.car` (iPhone + iPad), and `apply_brand_splash.py`.

---

## 3. Ad Placements Currently Wired in Game

| Placement | Format | Trigger |
| :--- | :--- | :--- |
| `unlock_box` | Rewarded | Tapping a locked pastry box (`box_locked`) during gameplay |
| `revive` | Rewarded | Tapping `FREE REVIVE (AD)` on Tray Full popup |
| `skill_refill` | Rewarded | Using `+1 SLOT` / `CLEAR` / `MELT` when inventory is `0` |
