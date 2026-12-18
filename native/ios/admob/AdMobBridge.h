#import <Foundation/Foundation.h>

@interface AdMobBridge : NSObject

+ (void)setTestDeviceIdentifiers:(NSString *)idsJsonOrCsv;
+ (void)initWithRewarded:(NSString *)rewardedId
            interstitial:(NSString *)unused1
                  banner:(NSString *)unused2;
+ (BOOL)isPrivacyOptionsRequired;
+ (void)showPrivacyOptions;
+ (void)showRewarded:(NSString *)placement;
+ (void)showRewardedAd:(NSString *)placement;
+ (void)vibrate:(NSString *)style;
+ (void)impact:(NSString *)style;

@end
