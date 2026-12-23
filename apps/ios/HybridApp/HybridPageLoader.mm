#import <React/RCTBridge.h>
#import <React/RCTBridgeModule.h>
#import <React/RCTRuntimeExecutorFromBridge.h>
#import <jsi/jsi.h>

@interface HybridPageLoader : NSObject <RCTBridgeModule>
@property (nonatomic, weak) RCTBridge *bridge;
@end

@implementation HybridPageLoader

RCT_EXPORT_MODULE()

+ (BOOL)requiresMainQueueSetup
{
  return NO;
}

RCT_EXPORT_METHOD(loadPage:(NSString *)pageId
                  resolve:(RCTPromiseResolveBlock)resolve
                  reject:(RCTPromiseRejectBlock)reject)
{
  NSCharacterSet *allowedCharacters =
      [NSCharacterSet characterSetWithCharactersInString:
          @"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-"];
  if (pageId.length == 0 || [pageId rangeOfCharacterFromSet:allowedCharacters.invertedSet].location != NSNotFound) {
    reject(@"E_INVALID_PAGE", @"页面标识无效。", nil);
    return;
  }

  NSURL *bundleURL = [[NSBundle mainBundle] URLForResource:pageId withExtension:@"js" subdirectory:@"pages"];
  if (!bundleURL) {
    reject(@"E_PAGE_NOT_FOUND", @"安装包中缺少页面分包。", nil);
    return;
  }

  NSError *error = nil;
  NSData *source = [NSData dataWithContentsOfURL:bundleURL options:0 error:&error];
  if (source.length == 0) {
    reject(@"E_PAGE_READ", @"无法读取页面分包。", error);
    return;
  }

  RCTBridge *bridge = self.bridge;
  if (!bridge.isValid) {
    reject(@"E_PAGE_RUNTIME", @"React Native 运行时不可用。", nil);
    return;
  }

  auto script = std::make_shared<facebook::jsi::StringBuffer>(
      std::string(static_cast<const char *>(source.bytes), source.length));
  const std::string sourceURL(bundleURL.absoluteString.UTF8String);

  // RN 0.72 的开发分包接口仅在 Debug 生效。Release 在当前 JS 线程求值分包模块定义。
  RCTRuntimeExecutorFromBridge(bridge)([script, sourceURL, resolve, reject](facebook::jsi::Runtime &runtime) {
    try {
      runtime.evaluateJavaScript(script, sourceURL);
      resolve(nil);
    } catch (const std::exception &exception) {
      NSString *message = [NSString stringWithUTF8String:exception.what()];
      reject(@"E_PAGE_EXECUTION", message ?: @"执行页面分包失败。", nil);
    }
  });
}

@end
