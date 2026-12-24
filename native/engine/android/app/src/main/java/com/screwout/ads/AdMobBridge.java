package com.screwout.ads;

import android.app.Activity;
import android.content.Context;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.os.VibratorManager;
import android.util.Log;

import androidx.annotation.NonNull;

import com.cocos.lib.CocosHelper;
import com.cocos.lib.CocosJavascriptJavaBridge;
import com.google.android.gms.ads.AdError;
import com.google.android.gms.ads.AdRequest;
import com.google.android.gms.ads.FullScreenContentCallback;
import com.google.android.gms.ads.LoadAdError;
import com.google.android.gms.ads.MobileAds;
import com.google.android.gms.ads.RequestConfiguration;
import com.google.android.gms.ads.rewarded.RewardedAd;
import com.google.android.gms.ads.rewarded.RewardedAdLoadCallback;
import com.google.android.ump.ConsentInformation;
import com.google.android.ump.ConsentRequestParameters;
import com.google.android.ump.UserMessagingPlatform;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.lang.ref.WeakReference;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

/**
 * Google AdMob (Rewarded Video Only + UMP Consent + Haptics) Native Bridge
 * for Cocos Creator 3.8.6 (Android).
 */
public class AdMobBridge {
    private static final String TAG = "AdMobBridge";
    private static final String DEBUG_TEST_REWARDED_UNIT_ID = "ca-app-pub-3940256099942544/5224354917";
    private static final String META_TEST_DEVICE_IDS = "com.screwout.ads.TEST_DEVICE_IDENTIFIERS";
    private static final int[] PRELOAD_BACKOFF_SECONDS = { 2, 5, 15, 30 };
    private static final int MAX_PRELOAD_RETRIES = PRELOAD_BACKOFF_SECONDS.length;

    private static WeakReference<Activity> sActivityRef = new WeakReference<>(null);
    private static String sRewardedUnitId = "";

    private static boolean sInitRequested = false;
    private static volatile boolean sConsentInFlight = false;
    private static volatile boolean sPrivacyOptionsRequired = false;
    // No age screen. Treat every request as child-directed, including unknown ages.
    private static boolean sFamilySettingsApplied = false;
    private static boolean sMobileAdsInitialized = false;
    private static boolean sMobileAdsInitializing = false;
    private static RewardedAd sRewardedAd = null;
    private static RewardedAd sPresentingAd = null;
    private static boolean sRewardedLoading = false;
    private static volatile boolean sIsShowing = false;
    private static int sPreloadRetryAttempt = 0;
    private static Runnable sRetryRunnable = null;
    private static ConsentInformation sConsentInfo = null;
    private static final List<String> sTestDeviceIds = new ArrayList<>();

    private static final Handler sMainHandler = new Handler(Looper.getMainLooper());

    /** Call once from AppActivity.onCreate(Bundle) after super.onCreate(savedInstanceState). */
    public static void attachActivity(Activity activity) {
        sActivityRef = new WeakReference<>(activity);
        if (activity == null) {
            return;
        }
        try {
            ApplicationInfo appInfo = activity.getPackageManager()
                    .getApplicationInfo(activity.getPackageName(), PackageManager.GET_META_DATA);
            Bundle meta = appInfo != null ? appInfo.metaData : null;
            if (meta != null && meta.containsKey(META_TEST_DEVICE_IDS)) {
                Object rawVal = meta.get(META_TEST_DEVICE_IDS);
                if (rawVal != null) {
                    mergeAndApplyTestDeviceIds(String.valueOf(rawVal));
                }
            }
        } catch (Throwable t) {
            Log.w(TAG, "Failed to read manifest test device metadata: " + t.getMessage());
        }
    }

    /** Call from AppActivity.onResume() to keep Activity ref fresh and recover offline UMP. */
    public static void onResume(Activity activity) {
        if (activity == null || activity.isFinishing() || activity.isDestroyed()) {
            return;
        }
        sActivityRef = new WeakReference<>(activity);
        sMainHandler.post(() -> {
            final Activity act = getValidActivity();
            if (act == null) {
                return;
            }
            updatePrivacyOptionsRequired();
            if (!sInitRequested) {
                return;
            }
            if ((sConsentInfo == null || !sConsentInfo.canRequestAds()) && !sConsentInFlight) {
                requestConsentUpdate(act, null);
                return;
            }
            if (sMobileAdsInitialized && sRewardedAd == null && !sRewardedLoading
                    && sConsentInfo != null && sConsentInfo.canRequestAds()
                    && sPreloadRetryAttempt >= MAX_PRELOAD_RETRIES) {
                sPreloadRetryAttempt = 0;
                preloadRewarded(act);
            }
        });
    }

    /** Call from AppActivity.onDestroy() to avoid leaking Activity references or pending retries. */
    public static void detachActivity(Activity activity) {
        final Activity current = sActivityRef != null ? sActivityRef.get() : null;
        if (activity == null || current == null || current == activity) {
            if (sActivityRef != null) {
                sActivityRef.clear();
            }
            cancelScheduledRetry();
            sIsShowing = false;
            sPresentingAd = null;
        }
    }

    /** Configure optional AdMob test device IDs from JSON array or comma-separated string. */
    public static void setTestDeviceIdentifiers(final String idsJsonOrCsv) {
        mergeAndApplyTestDeviceIds(idsJsonOrCsv);
    }

    /** Invoked by TypeScript MonetizationManager.initAdMob(). */
    public static void init(final String rewardedId, final String _unused1, final String _unused2) {
        init(rewardedId);
    }

    public static void init(final String rewardedId) {
        final Activity act = getValidActivity();
        if (act == null) {
            Log.w(TAG, "init called without valid active Activity");
            return;
        }

        final boolean debugBuild = (act.getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
        if (debugBuild) {
            sRewardedUnitId = DEBUG_TEST_REWARDED_UNIT_ID;
        } else {
            sRewardedUnitId = rewardedId != null ? rewardedId.trim() : "";
        }

        sMainHandler.post(() -> {
            final Activity uiAct = getValidActivity();
            if (uiAct == null) {
                return;
            }
            if (!sFamilySettingsApplied) {
                try {
                    MobileAds.setRequestConfiguration(MobileAds.getRequestConfiguration().toBuilder()
                            .setTagForChildDirectedTreatment(RequestConfiguration.TAG_FOR_CHILD_DIRECTED_TREATMENT_TRUE)
                            .setMaxAdContentRating(RequestConfiguration.MAX_AD_CONTENT_RATING_G)
                            .build());
                    sFamilySettingsApplied = true;
                } catch (RuntimeException error) {
                    Log.e(TAG, "Failed to apply family ad settings. Ads disabled.", error);
                    return;
                }
            }
            applyTestDeviceIdsIfAny();

            if (sInitRequested) {
                updatePrivacyOptionsRequired();
                if (sConsentInfo != null && sConsentInfo.canRequestAds()) {
                    startMobileAdsSdk(uiAct);
                    if (sMobileAdsInitialized) {
                        preloadRewarded(uiAct);
                    }
                } else if (!sConsentInFlight) {
                    requestConsentUpdate(uiAct, null);
                }
                return;
            }

            sInitRequested = true;
            sConsentInfo = UserMessagingPlatform.getConsentInformation(uiAct);
            updatePrivacyOptionsRequired();

            if (sConsentInfo != null && sConsentInfo.canRequestAds()) {
                startMobileAdsSdk(uiAct);
            }
            requestConsentUpdate(uiAct, null);
        });
    }

    /** Synchronous privacy options visibility flag for Settings UI (thread-safe). */
    public static boolean isPrivacyOptionsRequired() {
        return sPrivacyOptionsRequired;
    }

    private static void updatePrivacyOptionsRequired() {
        if (sConsentInfo == null) {
            sPrivacyOptionsRequired = false;
            return;
        }
        sPrivacyOptionsRequired = sConsentInfo.getPrivacyOptionsRequirementStatus()
                == ConsentInformation.PrivacyOptionsRequirementStatus.REQUIRED;
    }

    private static void requestConsentUpdate(final Activity act, final Runnable afterConsentAvailable) {
        if (sConsentInFlight) {
            return;
        }
        final Activity safeAct = (act != null && !act.isFinishing() && !act.isDestroyed()) ? act : getValidActivity();
        if (safeAct == null) {
            return;
        }

        sConsentInFlight = true;
        final ConsentRequestParameters params = new ConsentRequestParameters.Builder()
                .setTagForUnderAgeOfConsent(true)
                .build();
        sConsentInfo = UserMessagingPlatform.getConsentInformation(safeAct);
        updatePrivacyOptionsRequired();

        sConsentInfo.requestConsentInfoUpdate(
                safeAct,
                params,
                () -> {
                    final Activity formAct = getValidActivity();
                    if (formAct == null) {
                        sConsentInFlight = false;
                        return;
                    }
                    UserMessagingPlatform.loadAndShowConsentFormIfRequired(formAct, formError -> {
                        sConsentInFlight = false;
                        updatePrivacyOptionsRequired();
                        final boolean canRequest = sConsentInfo != null && sConsentInfo.canRequestAds();
                        if (formError != null) {
                            Log.w(TAG, "UMP form error (" + formError.getErrorCode() + "): " + formError.getMessage());
                        }
                        notifyJs("consent_updated", buildJsonDetail(
                                null,
                                formError != null ? "form_error" : null,
                                formError != null ? formError.getErrorCode() : null,
                                formError != null ? formError.getMessage() : null,
                                null,
                                null,
                                null,
                                sPrivacyOptionsRequired,
                                canRequest
                        ));
                        if (canRequest) {
                            final Activity readyAct = getValidActivity();
                            if (readyAct != null) {
                                startMobileAdsSdk(readyAct);
                            }
                            if (afterConsentAvailable != null) {
                                afterConsentAvailable.run();
                            }
                        }
                    });
                },
                requestError -> {
                    sConsentInFlight = false;
                    updatePrivacyOptionsRequired();
                    final boolean canRequest = sConsentInfo != null && sConsentInfo.canRequestAds();
                    Log.w(TAG, "UMP request error (" + requestError.getErrorCode() + "): " + requestError.getMessage());
                    notifyJs("consent_updated", buildJsonDetail(
                            null,
                            "request_error",
                            requestError.getErrorCode(),
                            requestError.getMessage(),
                            null,
                            null,
                            null,
                            sPrivacyOptionsRequired,
                            canRequest
                    ));
                    if (canRequest) {
                        final Activity readyAct = getValidActivity();
                        if (readyAct != null) {
                            startMobileAdsSdk(readyAct);
                        }
                        if (afterConsentAvailable != null) {
                            afterConsentAvailable.run();
                        }
                    }
                }
        );
    }

    private static void startMobileAdsSdk(final Activity act) {
        if (!sFamilySettingsApplied || sMobileAdsInitialized || sMobileAdsInitializing) {
            return;
        }
        if (act == null || act.isFinishing() || act.isDestroyed()) {
            return;
        }
        sMobileAdsInitializing = true;
        applyTestDeviceIdsIfAny();
        MobileAds.initialize(act.getApplicationContext(), status -> sMainHandler.post(() -> {
            sMobileAdsInitializing = false;
            sMobileAdsInitialized = true;
            Log.i(TAG, "AdMob SDK initialized");
            notifyJs("sdk_ready", buildJsonDetail(null, null, null, null, null, null, null, null, null));
            final Activity readyAct = getValidActivity();
            if (readyAct != null) {
                preloadRewarded(readyAct);
            }
        }));
    }

    private static void cancelScheduledRetry() {
        if (sRetryRunnable != null) {
            sMainHandler.removeCallbacks(sRetryRunnable);
            sRetryRunnable = null;
        }
    }

    private static void preloadRewarded(final Activity act) {
        if (act == null || act.isFinishing() || act.isDestroyed()) {
            return;
        }
        if (sRewardedLoading || sRewardedAd != null || sRewardedUnitId.isEmpty()) {
            return;
        }
        if (!sFamilySettingsApplied || !sMobileAdsInitialized || sConsentInfo == null || !sConsentInfo.canRequestAds()) {
            return;
        }

        cancelScheduledRetry();
        sRewardedLoading = true;
        notifyJs("rewarded_loading", buildJsonDetail(
                null, null, null, null, sPreloadRetryAttempt, null, null, null, null));

        final AdRequest req = new AdRequest.Builder().build();
        RewardedAd.load(act, sRewardedUnitId, req, new RewardedAdLoadCallback() {
            @Override
            public void onAdLoaded(@NonNull RewardedAd ad) {
                sRewardedLoading = false;
                sPreloadRetryAttempt = 0;
                cancelScheduledRetry();
                sRewardedAd = ad;
                notifyJs("rewarded_loaded", buildJsonDetail(
                        null, null, null, null, null, null, null, null, null));
            }

            @Override
            public void onAdFailedToLoad(@NonNull LoadAdError err) {
                sRewardedLoading = false;
                sRewardedAd = null;
                Log.w(TAG, "Rewarded failed to load (" + err.getCode() + "): " + err.getMessage());

                if (sPreloadRetryAttempt < MAX_PRELOAD_RETRIES) {
                    final int delaySec = PRELOAD_BACKOFF_SECONDS[sPreloadRetryAttempt];
                    final int attemptNum = sPreloadRetryAttempt + 1;
                    sPreloadRetryAttempt++;
                    notifyJs("rewarded_load_failed", buildJsonDetail(
                            null, null, err.getCode(), err.getMessage(), attemptNum, delaySec, true, null, null));

                    cancelScheduledRetry();
                    sRetryRunnable = () -> {
                        sRetryRunnable = null;
                        final Activity retryAct = getValidActivity();
                        if (retryAct != null) {
                            preloadRewarded(retryAct);
                        }
                    };
                    sMainHandler.postDelayed(sRetryRunnable, delaySec * 1000L);
                } else {
                    notifyJs("rewarded_load_failed", buildJsonDetail(
                            null, null, err.getCode(), err.getMessage(), sPreloadRetryAttempt, null, false, null, null));
                }
            }
        });
    }

    /** Alias matching shared/cocos-kit RewardedAdService contract. */
    public static void showRewardedAd(final String placement) {
        showRewarded(placement);
    }

    public static void showRewarded(final String placement) {
        final String safePlacement = placement != null ? placement : "";
        sMainHandler.post(() -> {
            if (sIsShowing) {
                notifyJs("rewarded_failed", buildJsonDetail(
                        safePlacement, "busy", null, "Ad is already presenting", null, null, null, null, null));
                return;
            }

            final Activity act = getValidActivity();
            if (act == null) {
                notifyJs("rewarded_failed", buildJsonDetail(
                        safePlacement, "unavailable", null, "No active activity", null, null, null, null, null));
                return;
            }

            if (sConsentInfo == null || !sConsentInfo.canRequestAds()) {
                if (sInitRequested && !sConsentInFlight) {
                    requestConsentUpdate(act, null);
                }
                notifyJs("rewarded_failed", buildJsonDetail(
                        safePlacement, "consent_required", null, "Consent is required before showing ads", null, null, null, null, null));
                return;
            }

            if (sRewardedAd == null) {
                final boolean wasLoading = sRewardedLoading;
                sPreloadRetryAttempt = 0;
                preloadRewarded(act);
                notifyJs("rewarded_failed", buildJsonDetail(
                        safePlacement,
                        wasLoading ? "loading" : "not_ready",
                        null,
                        wasLoading ? "Rewarded ad is loading" : "Rewarded ad not ready",
                        null,
                        null,
                        null,
                        null,
                        null));
                return;
            }

            final RewardedAd ad = sRewardedAd;
            sRewardedAd = null;
            sIsShowing = true;
            sPresentingAd = ad;
            final boolean[] earned = { false };

            ad.setFullScreenContentCallback(new FullScreenContentCallback() {
                @Override
                public void onAdShowedFullScreenContent() {
                    if (sPresentingAd != ad) {
                        return;
                    }
                    notifyJs("rewarded_opened", buildJsonDetail(
                            safePlacement, null, null, null, null, null, null, null, null));
                }

                @Override
                public void onAdDismissedFullScreenContent() {
                    if (sPresentingAd != ad) {
                        return;
                    }
                    sIsShowing = false;
                    sPresentingAd = null;
                    if (earned[0]) {
                        notifyJs("rewarded_complete", buildJsonDetail(
                                safePlacement, "completed", null, null, null, null, null, null, null));
                    } else {
                        notifyJs("rewarded_dismissed", buildJsonDetail(
                                safePlacement, "dismissed", null, null, null, null, null, null, null));
                    }
                    final Activity nextAct = getValidActivity();
                    if (nextAct != null) {
                        sPreloadRetryAttempt = 0;
                        preloadRewarded(nextAct);
                    }
                }

                @Override
                public void onAdFailedToShowFullScreenContent(@NonNull AdError adError) {
                    if (sPresentingAd != ad) {
                        return;
                    }
                    sIsShowing = false;
                    sPresentingAd = null;
                    Log.w(TAG, "Rewarded failed to show (" + adError.getCode() + "): " + adError.getMessage());
                    notifyJs("rewarded_failed", buildJsonDetail(
                            safePlacement, "present_failed", adError.getCode(), adError.getMessage(), null, null, null, null, null));
                    final Activity nextAct = getValidActivity();
                    if (nextAct != null) {
                        sPreloadRetryAttempt = 0;
                        preloadRewarded(nextAct);
                    }
                }
            });

            try {
                ad.show(act, rewardItem -> {
                    if (sPresentingAd != ad) {
                        return;
                    }
                    earned[0] = true;
                    notifyJs("rewarded_earned", buildJsonDetail(
                            safePlacement, null, null, null, null, null, null, null, null));
                });
            } catch (Throwable t) {
                if (sPresentingAd == ad) {
                    sIsShowing = false;
                    sPresentingAd = null;
                }
                Log.w(TAG, "Rewarded ad.show threw: " + t.getMessage());
                notifyJs("rewarded_failed", buildJsonDetail(
                        safePlacement, "present_failed", null, t.getMessage(), null, null, null, null, null));
                final Activity nextAct = getValidActivity();
                if (nextAct != null) {
                    sPreloadRetryAttempt = 0;
                    preloadRewarded(nextAct);
                }
            }
        });
    }

    public static void showPrivacyOptions() {
        sMainHandler.post(() -> {
            final Activity act = getValidActivity();
            if (act == null) {
                Log.w(TAG, "showPrivacyOptions called without valid active Activity");
                notifyJs("privacy_options_failed", buildJsonDetail(
                        null, "unavailable", null, "No active activity", null, null, null, sPrivacyOptionsRequired, null));
                return;
            }
            if (sConsentInfo == null || !sPrivacyOptionsRequired) {
                Log.w(TAG, "showPrivacyOptions called when privacy options are not required");
                notifyJs("privacy_options_failed", buildJsonDetail(
                        null, "not_required", null, "Privacy options not required", null, null, null, sPrivacyOptionsRequired, null));
                return;
            }
            UserMessagingPlatform.showPrivacyOptionsForm(act, formError -> {
                updatePrivacyOptionsRequired();
                if (formError != null) {
                    Log.w(TAG, "Privacy options form error (" + formError.getErrorCode() + "): " + formError.getMessage());
                    notifyJs("privacy_options_failed", buildJsonDetail(
                            null, "form_error", formError.getErrorCode(), formError.getMessage(), null, null, null, sPrivacyOptionsRequired, null));
                    return;
                }
                notifyJs("privacy_options_closed", buildJsonDetail(
                        null, null, null, null, null, null, null, sPrivacyOptionsRequired, null));
            });
        });
    }

    /** Alias matching shared/cocos-kit HapticsKit contract. */
    public static void impact(final String style) {
        vibrate(style);
    }

    public static void vibrate(final String style) {
        final Activity act = getValidActivity();
        if (act == null) {
            return;
        }
        try {
            final Vibrator v;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                VibratorManager vm = (VibratorManager) act.getSystemService(Context.VIBRATOR_MANAGER_SERVICE);
                v = vm != null ? vm.getDefaultVibrator() : null;
            } else {
                v = (Vibrator) act.getSystemService(Context.VIBRATOR_SERVICE);
            }
            if (v == null || !v.hasVibrator()) {
                return;
            }
            long ms = 10;
            if ("heavy".equals(style) || "warning".equals(style)) {
                ms = 28;
            } else if ("medium".equals(style) || "success".equals(style)) {
                ms = 18;
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                v.vibrate(VibrationEffect.createOneShot(ms, VibrationEffect.DEFAULT_AMPLITUDE));
            } else {
                v.vibrate(ms);
            }
        } catch (Throwable ignored) {
        }
    }

    private static Activity getValidActivity() {
        final Activity act = sActivityRef != null ? sActivityRef.get() : null;
        if (act == null || act.isFinishing() || act.isDestroyed()) {
            return null;
        }
        return act;
    }

    private static void mergeAndApplyTestDeviceIds(final String idsJsonOrCsv) {
        final List<String> parsed = parseTestDeviceIds(idsJsonOrCsv);
        if (parsed.isEmpty()) {
            return;
        }
        synchronized (sTestDeviceIds) {
            final Set<String> merged = new LinkedHashSet<>(sTestDeviceIds);
            merged.addAll(parsed);
            sTestDeviceIds.clear();
            sTestDeviceIds.addAll(merged);
        }
        applyTestDeviceIdsIfAny();
    }

    private static void applyTestDeviceIdsIfAny() {
        final List<String> snapshot;
        synchronized (sTestDeviceIds) {
            if (sTestDeviceIds.isEmpty()) {
                return;
            }
            snapshot = new ArrayList<>(sTestDeviceIds);
        }
        sMainHandler.post(() -> {
            try {
                RequestConfiguration cfg = MobileAds.getRequestConfiguration()
                        .toBuilder()
                        .setTestDeviceIds(snapshot)
                        .build();
                MobileAds.setRequestConfiguration(cfg);
            } catch (Throwable t) {
                Log.w(TAG, "Failed to apply testDeviceIdentifiers: " + t.getMessage());
            }
        });
    }

    private static List<String> parseTestDeviceIds(final String raw) {
        final List<String> out = new ArrayList<>();
        if (raw == null) {
            return out;
        }
        final String trimmed = raw.trim();
        if (trimmed.isEmpty()) {
            return out;
        }
        final Set<String> seen = new LinkedHashSet<>();
        if (trimmed.startsWith("[")) {
            try {
                JSONArray arr = new JSONArray(trimmed);
                for (int i = 0; i < arr.length(); i++) {
                    String item = arr.optString(i, "").trim();
                    if (isValidTestDeviceToken(item)) {
                        seen.add(item);
                    }
                }
                out.addAll(seen);
                return out;
            } catch (JSONException ignored) {
                // Fall back to CSV split if malformed JSON
            }
        }
        for (String part : trimmed.split("[,\\s]+")) {
            String token = part.trim();
            if (isValidTestDeviceToken(token)) {
                seen.add(token);
            }
        }
        out.addAll(seen);
        return out;
    }

    private static boolean isValidTestDeviceToken(final String token) {
        return !token.isEmpty()
                && !"null".equalsIgnoreCase(token)
                && !"undefined".equalsIgnoreCase(token);
    }

    private static String buildJsonDetail(
            final String placement,
            final String reason,
            final Integer code,
            final String message,
            final Integer attempt,
            final Integer delaySec,
            final Boolean willRetry,
            final Boolean privacyRequired,
            final Boolean canRequestAds) {
        JSONObject obj = new JSONObject();
        try {
            if (placement != null) obj.put("placement", placement);
            if (reason != null) obj.put("reason", reason);
            if (code != null) obj.put("code", code.intValue());
            if (message != null) obj.put("message", message);
            if (attempt != null) obj.put("attempt", attempt.intValue());
            if (delaySec != null) obj.put("delaySec", delaySec.intValue());
            if (willRetry != null) obj.put("willRetry", willRetry.booleanValue());
            if (privacyRequired != null) obj.put("privacyRequired", privacyRequired.booleanValue());
            if (canRequestAds != null) obj.put("canRequestAds", canRequestAds.booleanValue());
        } catch (JSONException ignored) {
        }
        return obj.toString();
    }

    private static String escapeJsSingleQuotedString(final String value) {
        if (value == null || value.isEmpty()) {
            return "";
        }
        StringBuilder sb = new StringBuilder(value.length() + 16);
        for (int i = 0; i < value.length(); i++) {
            char c = value.charAt(i);
            switch (c) {
                case '\\':
                    sb.append("\\\\");
                    break;
                case '\'':
                    sb.append("\\'");
                    break;
                case '"':
                    sb.append("\\\"");
                    break;
                case '\n':
                    sb.append("\\n");
                    break;
                case '\r':
                    sb.append("\\r");
                    break;
                case '\u2028':
                    sb.append("\\u2028");
                    break;
                case '\u2029':
                    sb.append("\\u2029");
                    break;
                default:
                    sb.append(c);
                    break;
            }
        }
        return sb.toString();
    }

    private static void notifyJs(final String event, final String detail) {
        final String safeEvent = escapeJsSingleQuotedString(event);
        final String safeDetail = escapeJsSingleQuotedString(detail);
        final String js = "window.__SCREW_OUT_ADMOB_CB__ && window.__SCREW_OUT_ADMOB_CB__('"
                + safeEvent + "','" + safeDetail + "');";
        CocosHelper.runOnGameThread(() -> CocosJavascriptJavaBridge.evalString(js));
    }
}
