#import "AdMobBridge.h"
#import <UIKit/UIKit.h>
#import <AppTrackingTransparency/AppTrackingTransparency.h>
#import <GoogleMobileAds/GoogleMobileAds.h>
#import <UserMessagingPlatform/UserMessagingPlatform.h>
#include <atomic>
#include "cocos/bindings/jswrapper/SeApi.h"
#include "cocos/application/ApplicationManager.h"

static NSInteger const kMaxPreloadRetries = 4;

@interface AdMobBridge () <GADFullScreenContentDelegate> {
    std::atomic<bool> _privacyOptionsRequired;
}
@property (nonatomic, copy) NSString *rewardedUnitId;
@property (nonatomic, copy) NSString *activePlacement;
@property (nonatomic, assign) BOOL initialized;
@property (nonatomic, assign) BOOL consentInFlight;
@property (nonatomic, assign) BOOL sdkStarting;
@property (nonatomic, assign) BOOL sdkStarted;
@property (nonatomic, assign) BOOL rewardedLoading;
@property (nonatomic, assign) BOOL isPresenting;
@property (nonatomic, assign) BOOL rewardEarnedInSession;
@property (nonatomic, assign) NSInteger retryAttempt;
@property (nonatomic, assign) NSUInteger preloadToken;
@property (nonatomic, strong, nullable) GADRewardedAd *rewardedAd;
@property (nonatomic, strong, nullable) GADRewardedAd *presentingAd;
@property (nonatomic, strong) NSMutableArray<NSString *> *configuredTestDeviceIds;
@property (nonatomic, assign) BOOL observersRegistered;
@property (nonatomic, strong, nullable) id<NSObject> didBecomeActiveObserver;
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

- (instancetype)init {
    self = [super init];
    if (self) {
        _privacyOptionsRequired.store(false, std::memory_order_relaxed);
        _configuredTestDeviceIds = [NSMutableArray array];
        _activePlacement = @"";
        _rewardedUnitId = @"";
    }
    return self;
}

+ (UIViewController *)topViewController {
    UIWindow *keyWindow = nil;
    for (UIWindowScene *scene in UIApplication.sharedApplication.connectedScenes) {
        if (scene.activationState == UISceneActivationStateForegroundActive &&
            [scene isKindOfClass:[UIWindowScene class]]) {
            for (UIWindow *w in scene.windows) {
                if (w.isKeyWindow) {
                    keyWindow = w;
                    break;
                }
            }
            if (!keyWindow) {
                for (UIWindow *w in scene.windows) {
                    if (!w.hidden) {
                        keyWindow = w;
                        break;
                    }
                }
            }
        }
        if (keyWindow) break;
    }
    if (!keyWindow) {
        for (UIWindowScene *scene in UIApplication.sharedApplication.connectedScenes) {
            if ([scene isKindOfClass:[UIWindowScene class]]) {
                for (UIWindow *w in scene.windows) {
                    if (w.isKeyWindow || !w.hidden) {
                        keyWindow = w;
                        break;
                    }
                }
            }
            if (keyWindow) break;
        }
    }
    UIViewController *vc = keyWindow.rootViewController;
    while (vc.presentedViewController && !vc.presentedViewController.isBeingDismissed) {
        vc = vc.presentedViewController;
    }
    return vc;
}

+ (NSString *)escapeJsString:(NSString *)str {
    if (!str) return @"";
    NSMutableString *s = [str mutableCopy];
    [s replaceOccurrencesOfString:@"\\" withString:@"\\\\" options:0 range:NSMakeRange(0, s.length)];
    [s replaceOccurrencesOfString:@"'" withString:@"\\'" options:0 range:NSMakeRange(0, s.length)];
    [s replaceOccurrencesOfString:@"\"" withString:@"\\\"" options:0 range:NSMakeRange(0, s.length)];
    [s replaceOccurrencesOfString:@"\n" withString:@"\\n" options:0 range:NSMakeRange(0, s.length)];
    [s replaceOccurrencesOfString:@"\r" withString:@"\\r" options:0 range:NSMakeRange(0, s.length)];
    [s replaceOccurrencesOfString:@"\t" withString:@"\\t" options:0 range:NSMakeRange(0, s.length)];
    [s replaceOccurrencesOfString:@"\u2028" withString:@"\\u2028" options:0 range:NSMakeRange(0, s.length)];
    [s replaceOccurrencesOfString:@"\u2029" withString:@"\\u2029" options:0 range:NSMakeRange(0, s.length)];
    return s;
}

+ (NSString *)jsonStringFromDictionary:(NSDictionary *)dict {
    if (!dict || dict.count == 0) return @"{}";
    NSError *err = nil;
    NSData *data = [NSJSONSerialization dataWithJSONObject:dict options:0 error:&err];
    if (err || !data) {
        return @"{}";
    }
    NSString *json = [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
    return json ?: @"{}";
}

+ (void)notifyJs:(NSString *)event detailDict:(NSDictionary *)dict {
    [self notifyJs:event detail:[self jsonStringFromDictionary:dict]];
}

+ (void)notifyJs:(NSString *)event detail:(NSString *)detail {
    if (CC_APPLICATION_MANAGER() == nullptr || CC_CURRENT_APPLICATION() == nullptr) {
        return;
    }
    auto engine = CC_CURRENT_ENGINE();
    if (!engine) {
        return;
    }
    auto scheduler = engine->getScheduler();
    if (!scheduler) {
        return;
    }
    NSString *safeEvent = [self escapeJsString:event ?: @""];
    NSString *safeDetail = [self escapeJsString:detail ?: @""];
    NSString *js = [NSString stringWithFormat:
        @"window.__SCREW_OUT_ADMOB_CB__ && window.__SCREW_OUT_ADMOB_CB__('%@','%@');",
        safeEvent, safeDetail];
    const char *utf8 = [js UTF8String];
    if (!utf8) return;
    std::string script(utf8);
    scheduler->performFunctionInCocosThread([script]() {
        se::ScriptEngine *se = se::ScriptEngine::getInstance();
        if (se != nullptr && se->isValid()) {
            se->evalString(script.c_str());
        }
    });
}

+ (NSArray<NSString *> *)parseDeviceIdentifierInput:(id)raw {
    NSMutableArray<NSString *> *parsed = [NSMutableArray array];
    NSMutableSet<NSString *> *seen = [NSMutableSet set];
    NSCharacterSet *ws = [NSCharacterSet whitespaceAndNewlineCharacterSet];

    void (^addCandidate)(id) = ^(id item) {
        if (![item isKindOfClass:[NSString class]]) return;
        NSString *trimmed = [(NSString *)item stringByTrimmingCharactersInSet:ws];
        if (trimmed.length == 0) return;
        if (![seen containsObject:trimmed]) {
            [seen addObject:trimmed];
            [parsed addObject:trimmed];
        }
    };

    if ([raw isKindOfClass:[NSArray class]]) {
        for (id item in (NSArray *)raw) {
            addCandidate(item);
        }
        return parsed;
    }

    if ([raw isKindOfClass:[NSString class]]) {
        NSString *str = [(NSString *)raw stringByTrimmingCharactersInSet:ws];
        if (str.length == 0) return parsed;
        if ([str hasPrefix:@"["]) {
            NSData *data = [str dataUsingEncoding:NSUTF8StringEncoding];
            if (data) {
                id jsonObj = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
                if ([jsonObj isKindOfClass:[NSArray class]]) {
                    for (id item in (NSArray *)jsonObj) {
                        addCandidate(item);
                    }
                    return parsed;
                }
            }
        }
        NSArray<NSString *> *parts = [str componentsSeparatedByString:@","];
        for (NSString *part in parts) {
            addCandidate(part);
        }
    }
    return parsed;
}

- (void)applyMergedTestDeviceIdentifiers {
    NSMutableArray<NSString *> *merged = [NSMutableArray array];
    NSMutableSet<NSString *> *seen = [NSMutableSet set];

    id plistRaw = [[NSBundle mainBundle] objectForInfoDictionaryKey:@"AdMobTestDeviceIdentifiers"];
    NSArray<NSString *> *plistIds = [AdMobBridge parseDeviceIdentifierInput:plistRaw];
    for (NSString *devId in plistIds) {
        if (![seen containsObject:devId]) {
            [seen addObject:devId];
            [merged addObject:devId];
        }
    }
    for (NSString *devId in self.configuredTestDeviceIds) {
        if (![seen containsObject:devId]) {
            [seen addObject:devId];
            [merged addObject:devId];
        }
    }
    if (merged.count > 0) {
        GADMobileAds.sharedInstance.requestConfiguration.testDeviceIdentifiers = merged;
    }
}

+ (void)setTestDeviceIdentifiers:(NSString *)idsJsonOrCsv {
    NSArray<NSString *> *parsed = [self parseDeviceIdentifierInput:idsJsonOrCsv];
    dispatch_async(dispatch_get_main_queue(), ^{
        AdMobBridge *ins = [self shared];
        if (parsed.count > 0) {
            [ins.configuredTestDeviceIds removeAllObjects];
            [ins.configuredTestDeviceIds addObjectsFromArray:parsed];
        }
        [ins applyMergedTestDeviceIdentifiers];
    });
}

+ (void)initWithRewarded:(NSString *)rewardedId
            interstitial:(NSString *)unused1
                  banner:(NSString *)unused2 {
    (void)unused1;
    (void)unused2;
    AdMobBridge *ins = [self shared];
#if DEBUG
    NSString *resolvedId = @"ca-app-pub-3940256099942544/1712485313";
#else
    NSString *resolvedId = rewardedId ?: @"";
#endif

    dispatch_async(dispatch_get_main_queue(), ^{
        ins.rewardedUnitId = resolvedId;
        [ins registerLifecycleObservers];
        [ins applyMergedTestDeviceIdentifiers];
        if (!ins.initialized) {
            ins.initialized = YES;
            [ins requestATTAndConsent];
        } else if (!UMPConsentInformation.sharedInstance.canRequestAds && !ins.consentInFlight) {
            [ins requestATTAndConsent];
        }
    });
}

+ (BOOL)isPrivacyOptionsRequired {
    return [self shared]->_privacyOptionsRequired.load(std::memory_order_acquire) ? YES : NO;
}

- (void)syncPrivacyOptionsRequired {
    BOOL required = (UMPConsentInformation.sharedInstance.privacyOptionsRequirementStatus ==
                     UMPPrivacyOptionsRequirementStatusRequired);
    _privacyOptionsRequired.store(required, std::memory_order_release);
}

- (void)registerLifecycleObservers {
    if (self.observersRegistered) return;
    self.observersRegistered = YES;
    __weak __typeof__(self) weakSelf = self;
    [NSNotificationCenter.defaultCenter addObserverForName:UIApplicationWillEnterForegroundNotification
                                                    object:nil
                                                     queue:NSOperationQueue.mainQueue
                                                usingBlock:^(NSNotification * _Nonnull note) {
        (void)note;
        AdMobBridge *strongSelf = weakSelf;
        if (!strongSelf) return;
        if (!strongSelf.rewardedLoading) {
            strongSelf.retryAttempt = 0;
        }
        if (strongSelf.initialized &&
            !UMPConsentInformation.sharedInstance.canRequestAds &&
            !strongSelf.consentInFlight) {
            [strongSelf requestATTAndConsent];
            return;
        }
        if (strongSelf.sdkStarted &&
            strongSelf.rewardedAd == nil &&
            !strongSelf.rewardedLoading &&
            !strongSelf.isPresenting &&
            UMPConsentInformation.sharedInstance.canRequestAds) {
            [strongSelf preloadRewarded];
        }
    }];
}

+ (NSString *)attStatusString:(ATTrackingManagerAuthorizationStatus)status API_AVAILABLE(ios(14)) {
    switch (status) {
        case ATTrackingManagerAuthorizationStatusAuthorized:
            return @"authorized";
        case ATTrackingManagerAuthorizationStatusDenied:
            return @"denied";
        case ATTrackingManagerAuthorizationStatusRestricted:
            return @"restricted";
        case ATTrackingManagerAuthorizationStatusNotDetermined:
        default:
            return @"not_determined";
    }
}

- (void)requestATTAndConsent {
    if (self.consentInFlight) return;
    self.consentInFlight = YES;

    if (@available(iOS 14, *)) {
        ATTrackingManagerAuthorizationStatus currentStatus = ATTrackingManager.trackingAuthorizationStatus;
        if (currentStatus != ATTrackingManagerAuthorizationStatusNotDetermined) {
            [AdMobBridge notifyJs:@"att_status"
                       detailDict:@{ @"status": [AdMobBridge attStatusString:currentStatus] }];
            [self runUMPFlow];
            return;
        }

        __weak __typeof__(self) weakSelf = self;
        void (^scheduleATTRequest)(void) = ^{
            dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.5 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
                [ATTrackingManager requestTrackingAuthorizationWithCompletionHandler:^(ATTrackingManagerAuthorizationStatus status) {
                    dispatch_async(dispatch_get_main_queue(), ^{
                        AdMobBridge *strongSelf = weakSelf;
                        if (!strongSelf) return;
                        [AdMobBridge notifyJs:@"att_status"
                                   detailDict:@{ @"status": [AdMobBridge attStatusString:status] }];
                        [strongSelf runUMPFlow];
                    });
                }];
            });
        };

        if (UIApplication.sharedApplication.applicationState == UIApplicationStateActive) {
            scheduleATTRequest();
        } else if (!self.didBecomeActiveObserver) {
            self.didBecomeActiveObserver = [NSNotificationCenter.defaultCenter
                addObserverForName:UIApplicationDidBecomeActiveNotification
                            object:nil
                             queue:NSOperationQueue.mainQueue
                        usingBlock:^(NSNotification * _Nonnull note) {
                (void)note;
                AdMobBridge *strongSelf = weakSelf;
                if (!strongSelf) return;
                if (strongSelf.didBecomeActiveObserver) {
                    [NSNotificationCenter.defaultCenter removeObserver:strongSelf.didBecomeActiveObserver];
                    strongSelf.didBecomeActiveObserver = nil;
                }
                scheduleATTRequest();
            }];
        }
    } else {
        [AdMobBridge notifyJs:@"att_status" detailDict:@{ @"status": @"unavailable" }];
        [self runUMPFlow];
    }
}

- (void)runUMPFlow {
    UMPRequestParameters *params = [[UMPRequestParameters alloc] init];
    params.tagForUnderAgeOfConsent = NO;

    __weak __typeof__(self) weakSelf = self;
    [UMPConsentInformation.sharedInstance
        requestConsentInfoUpdateWithParameters:params
        completionHandler:^(NSError * _Nullable requestError) {
            dispatch_async(dispatch_get_main_queue(), ^{
                AdMobBridge *strongSelf = weakSelf;
                if (!strongSelf) return;

                [strongSelf syncPrivacyOptionsRequired];
                BOOL privacyRequired = strongSelf->_privacyOptionsRequired.load(std::memory_order_acquire);

                if (requestError != nil) {
                    BOOL canRequest = UMPConsentInformation.sharedInstance.canRequestAds;
                    strongSelf.consentInFlight = NO;
                    NSLog(@"[AdMobBridge] UMP consent info update error (%ld): %@",
                          (long)requestError.code, requestError.localizedDescription);
                    [AdMobBridge notifyJs:@"consent_updated"
                               detailDict:@{
                                   @"canRequestAds": @(canRequest),
                                   @"privacyRequired": @(privacyRequired),
                                   @"code": @(requestError.code),
                                   @"message": requestError.localizedDescription ?: @"consent_update_failed"
                               }];
                    if (canRequest) {
                        [strongSelf startMobileAds];
                    }
                    return;
                }

                UIViewController *vc = [AdMobBridge topViewController];
                [UMPConsentForm loadAndPresentIfRequiredFromViewController:vc
                    completionHandler:^(NSError * _Nullable formError) {
                        dispatch_async(dispatch_get_main_queue(), ^{
                            AdMobBridge *innerSelf = weakSelf;
                            if (!innerSelf) return;

                            [innerSelf syncPrivacyOptionsRequired];
                            innerSelf.consentInFlight = NO;

                            BOOL canRequest = UMPConsentInformation.sharedInstance.canRequestAds;
                            BOOL innerPrivacyReq = innerSelf->_privacyOptionsRequired.load(std::memory_order_acquire);
                            NSMutableDictionary *detail = [@{
                                @"canRequestAds": @(canRequest),
                                @"privacyRequired": @(innerPrivacyReq)
                            } mutableCopy];
                            if (formError != nil) {
                                NSLog(@"[AdMobBridge] UMP consent form error (%ld): %@",
                                      (long)formError.code, formError.localizedDescription);
                                detail[@"code"] = @(formError.code);
                                detail[@"message"] = formError.localizedDescription ?: @"consent_form_failed";
                            }
                            [AdMobBridge notifyJs:@"consent_updated" detailDict:detail];

                            if (canRequest) {
                                [innerSelf startMobileAds];
                            }
                        });
                    }];
            });
        }];
}

- (void)startMobileAds {
    if (self.sdkStarted || self.sdkStarting) return;
    if (!UMPConsentInformation.sharedInstance.canRequestAds) return;

    self.sdkStarting = YES;
    [self applyMergedTestDeviceIdentifiers];

    __weak __typeof__(self) weakSelf = self;
    [GADMobileAds.sharedInstance startWithCompletionHandler:^(GADInitializationStatus * _Nonnull status) {
        (void)status;
        dispatch_async(dispatch_get_main_queue(), ^{
            AdMobBridge *strongSelf = weakSelf;
            if (!strongSelf) return;
            strongSelf.sdkStarting = NO;
            strongSelf.sdkStarted = YES;
            [AdMobBridge notifyJs:@"sdk_ready" detailDict:@{ @"platform": @"ios" }];
            [strongSelf preloadRewarded];
        });
    }];
}

- (void)preloadRewarded {
    if (self.rewardedLoading || self.rewardedAd != nil || self.rewardedUnitId.length == 0) return;
    if (!self.sdkStarted || !UMPConsentInformation.sharedInstance.canRequestAds) return;

    self.rewardedLoading = YES;
    self.preloadToken += 1;
    NSUInteger activeToken = self.preloadToken;
    NSInteger currentAttempt = self.retryAttempt;

    [AdMobBridge notifyJs:@"rewarded_loading" detailDict:@{ @"attempt": @(currentAttempt) }];

    __weak __typeof__(self) weakSelf = self;
    [GADRewardedAd loadWithAdUnitID:self.rewardedUnitId
                            request:[GADRequest request]
                  completionHandler:^(GADRewardedAd * _Nullable ad, NSError * _Nullable error) {
        dispatch_async(dispatch_get_main_queue(), ^{
            AdMobBridge *strongSelf = weakSelf;
            if (!strongSelf) return;

            strongSelf.rewardedLoading = NO;

            if (error != nil || ad == nil) {
                BOOL willRetry = (currentAttempt < kMaxPreloadRetries);
                NSMutableDictionary *detail = [@{
                    @"code": @(error ? error.code : -1),
                    @"message": error.localizedDescription ?: @"rewarded_load_failed",
                    @"attempt": @(currentAttempt),
                    @"willRetry": @(willRetry)
                } mutableCopy];

                if (willRetry) {
                    NSArray<NSNumber *> *backoff = @[ @2, @5, @15, @30 ];
                    NSInteger idx = MIN(MAX(currentAttempt, 0), (NSInteger)backoff.count - 1);
                    NSInteger delaySec = backoff[idx].integerValue;
                    detail[@"delaySec"] = @(delaySec);
                    strongSelf.retryAttempt = currentAttempt + 1;

                    [AdMobBridge notifyJs:@"rewarded_load_failed" detailDict:detail];

                    NSUInteger scheduledToken = activeToken;
                    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(delaySec * NSEC_PER_SEC)),
                                   dispatch_get_main_queue(), ^{
                        AdMobBridge *retrySelf = weakSelf;
                        if (!retrySelf) return;
                        if (retrySelf.preloadToken != scheduledToken) return;
                        [retrySelf preloadRewarded];
                    });
                } else {
                    [AdMobBridge notifyJs:@"rewarded_load_failed" detailDict:detail];
                }
                return;
            }

            strongSelf.retryAttempt = 0;
            strongSelf.rewardedAd = ad;
            strongSelf.rewardedAd.fullScreenContentDelegate = strongSelf;
            [AdMobBridge notifyJs:@"rewarded_loaded" detailDict:@{ @"attempt": @(currentAttempt) }];
        });
    }];
}

+ (void)showRewardedAd:(NSString *)placement {
    [self showRewarded:placement];
}

+ (void)showRewarded:(NSString *)placement {
    NSString *safePlacement = placement ?: @"";
    dispatch_async(dispatch_get_main_queue(), ^{
        AdMobBridge *ins = [self shared];

        if (ins.isPresenting) {
            [self notifyJs:@"rewarded_failed"
                detailDict:@{
                    @"placement": safePlacement,
                    @"reason": @"busy",
                    @"message": @"Rewarded ad is already presenting"
                }];
            return;
        }

        if (!ins.rewardedLoading) {
            ins.retryAttempt = 0;
            ins.preloadToken += 1;
        }

        if (!UMPConsentInformation.sharedInstance.canRequestAds) {
            if (ins.initialized && !ins.consentInFlight) {
                [ins requestATTAndConsent];
            }
            [self notifyJs:@"rewarded_failed"
                detailDict:@{
                    @"placement": safePlacement,
                    @"reason": @"consent_required",
                    @"message": @"Consent required before showing ads"
                }];
            return;
        }

        if (!ins.sdkStarted) {
            [ins startMobileAds];
            [self notifyJs:@"rewarded_failed"
                detailDict:@{
                    @"placement": safePlacement,
                    @"reason": @"loading",
                    @"message": @"Ad SDK is initializing"
                }];
            return;
        }

        if (ins.rewardedAd == nil) {
            BOOL wasLoading = ins.rewardedLoading;
            [ins preloadRewarded];
            [self notifyJs:@"rewarded_failed"
                detailDict:@{
                    @"placement": safePlacement,
                    @"reason": wasLoading ? @"loading" : @"not_ready",
                    @"message": wasLoading ? @"Rewarded ad is loading" : @"Rewarded ad not ready yet"
                }];
            return;
        }

        UIViewController *vc = [self topViewController];
        if (!vc) {
            [self notifyJs:@"rewarded_failed"
                detailDict:@{
                    @"placement": safePlacement,
                    @"reason": @"unavailable",
                    @"message": @"No active view controller"
                }];
            return;
        }

        GADRewardedAd *ad = ins.rewardedAd;
        NSError *canPresentErr = nil;
        if (![ad canPresentFromRootViewController:vc error:&canPresentErr]) {
            NSLog(@"[AdMobBridge] Rewarded ad cannot present (%ld): %@",
                  (long)(canPresentErr ? canPresentErr.code : -1),
                  canPresentErr.localizedDescription);
            ins.rewardedAd = nil;
            [ins preloadRewarded];
            [self notifyJs:@"rewarded_failed"
                detailDict:@{
                    @"placement": safePlacement,
                    @"reason": @"present_failed",
                    @"code": @(canPresentErr ? canPresentErr.code : -1),
                    @"message": canPresentErr.localizedDescription ?: @"Ad cannot be presented"
                }];
            return;
        }

        ins.rewardedAd = nil;
        ins.presentingAd = ad;
        ins.isPresenting = YES;
        ins.activePlacement = safePlacement;
        ins.rewardEarnedInSession = NO;
        ad.fullScreenContentDelegate = ins;

        __weak __typeof__(ins) weakIns = ins;
        [ad presentFromRootViewController:vc userDidEarnRewardHandler:^{
            AdMobBridge *strongIns = weakIns;
            if (!strongIns) return;
            strongIns.rewardEarnedInSession = YES;
            [AdMobBridge notifyJs:@"rewarded_earned"
                       detailDict:@{ @"placement": strongIns.activePlacement ?: @"" }];
        }];
    });
}

+ (void)showPrivacyOptions {
    dispatch_async(dispatch_get_main_queue(), ^{
        AdMobBridge *ins = [self shared];
        [ins syncPrivacyOptionsRequired];

        UIViewController *vc = [self topViewController];
        if (!vc) {
            NSLog(@"[AdMobBridge] showPrivacyOptions aborted: no active view controller");
            [self notifyJs:@"privacy_options_failed"
                detailDict:@{
                    @"reason": @"no_view_controller",
                    @"message": @"No active view controller"
                }];
            return;
        }

        if (UMPConsentInformation.sharedInstance.privacyOptionsRequirementStatus !=
            UMPPrivacyOptionsRequirementStatusRequired) {
            NSLog(@"[AdMobBridge] showPrivacyOptions aborted: privacy options not required");
            [self notifyJs:@"privacy_options_failed"
                detailDict:@{
                    @"reason": @"not_required",
                    @"privacyRequired": @(NO),
                    @"message": @"Privacy options form is not required"
                }];
            return;
        }

        __weak __typeof__(ins) weakIns = ins;
        [UMPConsentForm presentPrivacyOptionsFormFromViewController:vc
            completionHandler:^(NSError * _Nullable err) {
                dispatch_async(dispatch_get_main_queue(), ^{
                    AdMobBridge *strongIns = weakIns;
                    if (!strongIns) return;

                    [strongIns syncPrivacyOptionsRequired];
                    BOOL required = strongIns->_privacyOptionsRequired.load(std::memory_order_acquire);

                    if (err != nil) {
                        NSLog(@"[AdMobBridge] Privacy options form error (%ld): %@",
                              (long)err.code, err.localizedDescription);
                        [AdMobBridge notifyJs:@"privacy_options_failed"
                                   detailDict:@{
                                       @"reason": @"form_error",
                                       @"code": @(err.code),
                                       @"privacyRequired": @(required),
                                       @"message": err.localizedDescription ?: @"Privacy options form failed"
                                   }];
                        return;
                    }

                    [AdMobBridge notifyJs:@"privacy_options_closed"
                               detailDict:@{ @"privacyRequired": @(required) }];
                });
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

- (void)adWillPresentFullScreenContent:(id<GADFullScreenPresentingAd>)ad {
    if (ad != self.presentingAd) return;
    [AdMobBridge notifyJs:@"rewarded_opened"
               detailDict:@{ @"placement": self.activePlacement ?: @"" }];
}

- (void)adDidDismissFullScreenContent:(id<GADFullScreenPresentingAd>)ad {
    if (ad != self.presentingAd) return;
    BOOL earned = self.rewardEarnedInSession;
    NSString *placementCopy = self.activePlacement ?: @"";

    self.isPresenting = NO;
    self.presentingAd = nil;
    self.rewardEarnedInSession = NO;
    self.activePlacement = @"";

    if (earned) {
        [AdMobBridge notifyJs:@"rewarded_complete" detailDict:@{ @"placement": placementCopy }];
    } else {
        [AdMobBridge notifyJs:@"rewarded_dismissed" detailDict:@{ @"placement": placementCopy }];
    }
    [self preloadRewarded];
}

- (void)ad:(id<GADFullScreenPresentingAd>)ad didFailToPresentFullScreenContentWithError:(NSError *)error {
    if (ad != self.presentingAd) return;
    NSString *placementCopy = self.activePlacement ?: @"";

    self.isPresenting = NO;
    self.presentingAd = nil;
    self.rewardEarnedInSession = NO;
    self.activePlacement = @"";

    NSLog(@"[AdMobBridge] Failed to present rewarded ad (%ld): %@",
          (long)(error ? error.code : -1), error.localizedDescription);

    [AdMobBridge notifyJs:@"rewarded_failed"
               detailDict:@{
                   @"placement": placementCopy,
                   @"reason": @"present_failed",
                   @"code": @(error ? error.code : -1),
                   @"message": error.localizedDescription ?: @"Failed to present rewarded ad"
               }];
    [self preloadRewarded];
}

@end
