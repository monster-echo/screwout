#import <Foundation/Foundation.h>

@interface AdMobBridge : NSObject

+ (void)initWithRewarded:(NSString *)rewardedId
            interstitial:(NSString *)interstitialId
                  banner:(NSString *)bannerId;
+ (void)showRewarded:(NSString *)placement;
+ (void)showRewardedAd:(NSString *)placement;
+ (void)showPrivacyOptions;
+ (void)vibrate:(NSString *)style;
+ (void)impact:(NSString *)style;

@end
