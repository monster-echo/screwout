#import "AdMobBridge.h"
#import <UIKit/UIKit.h>
#import <AppTrackingTransparency/AppTrackingTransparency.h>
#import <GoogleMobileAds/GoogleMobileAds.h>
#import <UserMessagingPlatform/UserMessagingPlatform.h>
#include "cocos/bindings/jswrapper/SeApi.h"
#include "cocos/application/ApplicationManager.h"

@interface AdMobBridge () <GADFullScreenContentDelegate>
@property (nonatomic, copy) NSString *rewardedUnitId;
@property (nonatomic, copy) NSString *activePlacement;
@property (nonatomic, assign) BOOL sdkStarted;
@property (nonatomic, assign) BOOL rewardedLoading;
@property (nonatomic, assign) BOOL rewardEarnedInSession;
@property (nonatomic, strong) GADRewardedAd *rewardedAd;
@end

@implementation AdMobBridge

+ (instancetype)shared {
    static AdMobBridge *ins = nil;
    static dispatch_once_t onceToken;
    dispatch_once(&onceToken, ^{
        ins = [[AdMobBridge alloc] init];
    });
    return ins;
}

+ (UIViewController *)topViewController {
    UIWindow *keyWindow = nil;
    for (UIWindowScene *scene in UIApplication.sharedApplication.connectedScenes) {
        if (scene.activationState == UISceneActivationStateForegroundActive && [scene isKindOfClass:[UIWindowScene class]]) {
            for (UIWindow *w in scene.windows) {
                if (w.isKeyWindow) { keyWindow = w; break; }
            }
        }
    }
    UIViewController *vc = keyWindow.rootViewController;
    while (vc.presentedViewController) {
        vc = vc.presentedViewController;
    }
    return vc;
}

+ (void)notifyJs:(NSString *)event detail:(NSString *)detail {
    NSString *safe = [detail ?: @"" stringByReplacingOccurrencesOfString:@"'" withString:@"\\'"];
    NSString *js = [NSString stringWithFormat:@"window.__SCREW_OUT_ADMOB_CB__ && window.__SCREW_OUT_ADMOB_CB__('%@','%@');", event, safe];
    std::string script([js UTF8String]);
    CC_CURRENT_ENGINE()->getScheduler()->performFunctionInCocosThread([script]() {
        se::ScriptEngine::getInstance()->evalString(script.c_str());
    });
}

+ (void)initWithRewarded:(NSString *)rewardedId
            interstitial:(NSString *)interstitialId
                  banner:(NSString *)bannerId {
    (void)interstitialId;
    (void)bannerId;
    AdMobBridge *ins = [self shared];
#if DEBUG
    ins.rewardedUnitId = @"ca-app-pub-3940256099942544/1712485313";
#else
    ins.rewardedUnitId = rewardedId ?: @"";
#endif

    dispatch_async(dispatch_get_main_queue(), ^{
        [ins requestATTAndConsent];
    });
}

- (void)requestATTAndConsent {
    void (^runUMP)(void) = ^{
        UMPRequestParameters *params = [[UMPRequestParameters alloc] init];
        params.tagForUnderAgeOfConsent = NO;
        [UMPConsentInformation.sharedInstance
            requestConsentInfoUpdateWithParameters:params
            completionHandler:^(NSError * _Nullable requestError) {
                (void)requestError;
                UIViewController *vc = [AdMobBridge topViewController];
                [UMPConsentForm loadAndPresentIfRequiredFromViewController:vc
                    completionHandler:^(NSError * _Nullable formError) {
                        (void)formError;
                        if (UMPConsentInformation.sharedInstance.canRequestAds) {
                            [self startMobileAds];
                        }
                    }];
            }];
        if (UMPConsentInformation.sharedInstance.canRequestAds) {
            [self startMobileAds];
        }
    };

    if (@available(iOS 14, *)) {
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(1.0 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
            [ATTrackingManager requestTrackingAuthorizationWithCompletionHandler:^(ATTrackingManagerAuthorizationStatus status) {
                (void)status;
                dispatch_async(dispatch_get_main_queue(), runUMP);
            }];
        });
    } else {
        runUMP();
    }
}

- (void)startMobileAds {
    if (self.sdkStarted) return;
    self.sdkStarted = YES;
    [GADMobileAds.sharedInstance startWithCompletionHandler:^(GADInitializationStatus * _Nonnull status) {
        (void)status;
        [AdMobBridge notifyJs:@"sdk_ready" detail:@"ios"];
        [self preloadRewarded];
    }];
}

- (void)preloadRewarded {
    if (self.rewardedLoading || self.rewardedAd != nil || self.rewardedUnitId.length == 0) return;
    self.rewardedLoading = YES;
    [GADRewardedAd loadWithAdUnitID:self.rewardedUnitId
                            request:[GADRequest request]
                  completionHandler:^(GADRewardedAd * _Nullable ad, NSError * _Nullable error) {
        self.rewardedLoading = NO;
        if (error) {
            dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(15 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
                [self preloadRewarded];
            });
            return;
        }
        self.rewardedAd = ad;
        self.rewardedAd.fullScreenContentDelegate = self;
        [AdMobBridge notifyJs:@"rewarded_loaded" detail:@""];
    }];
}

+ (void)showRewardedAd:(NSString *)placement {
    [self showRewarded:placement];
}

+ (void)showRewarded:(NSString *)placement {
    dispatch_async(dispatch_get_main_queue(), ^{
        AdMobBridge *ins = [self shared];
        UIViewController *vc = [self topViewController];
        if (!ins.rewardedAd || !vc) {
            [ins preloadRewarded];
            [self notifyJs:@"rewarded_failed" detail:placement];
            return;
        }
        GADRewardedAd *ad = ins.rewardedAd;
        ins.rewardedAd = nil;
        ins.activePlacement = placement ?: @"";
        ins.rewardEarnedInSession = NO;
        [ad presentFromRootViewController:vc userDidEarnRewardHandler:^{
            ins.rewardEarnedInSession = YES;
            [AdMobBridge notifyJs:@"rewarded_complete" detail:ins.activePlacement];
        }];
    });
}

+ (void)showPrivacyOptions {
    dispatch_async(dispatch_get_main_queue(), ^{
        UIViewController *vc = [self topViewController];
        if (!vc) return;
        [UMPConsentForm presentPrivacyOptionsFormFromViewController:vc completionHandler:^(NSError * _Nullable err) {
            (void)err;
        }];
    });
}

+ (void)impact:(NSString *)style {
    [self vibrate:style];
}

+ (void)vibrate:(NSString *)style {
    dispatch_async(dispatch_get_main_queue(), ^{
        if ([style isEqualToString:@"success"]) {
            UINotificationFeedbackGenerator *gen = [[UINotificationFeedbackGenerator alloc] init];
            [gen notificationOccurred:UINotificationFeedbackTypeSuccess];
            return;
        }
        if ([style isEqualToString:@"warning"]) {
            UINotificationFeedbackGenerator *gen = [[UINotificationFeedbackGenerator alloc] init];
            [gen notificationOccurred:UINotificationFeedbackTypeWarning];
            return;
        }
        UIImpactFeedbackStyle s = UIImpactFeedbackStyleLight;
        if ([style isEqualToString:@"heavy"]) {
            s = UIImpactFeedbackStyleHeavy;
        } else if ([style isEqualToString:@"medium"]) {
            s = UIImpactFeedbackStyleMedium;
        }
        UIImpactFeedbackGenerator *gen = [[UIImpactFeedbackGenerator alloc] initWithStyle:s];
        [gen impactOccurred];
    });
}

#pragma mark - GADFullScreenContentDelegate

- (void)adDidDismissFullScreenContent:(id<GADFullScreenPresentingAd>)ad {
    if ([ad isKindOfClass:[GADRewardedAd class]]) {
        if (!self.rewardEarnedInSession) {
            [AdMobBridge notifyJs:@"rewarded_dismissed" detail:self.activePlacement];
        }
        [self preloadRewarded];
    }
}

- (void)ad:(id<GADFullScreenPresentingAd>)ad didFailToPresentFullScreenContentWithError:(NSError *)error {
    (void)error;
    if ([ad isKindOfClass:[GADRewardedAd class]]) {
        [AdMobBridge notifyJs:@"rewarded_failed" detail:self.activePlacement];
        [self preloadRewarded];
    }
}

@end
