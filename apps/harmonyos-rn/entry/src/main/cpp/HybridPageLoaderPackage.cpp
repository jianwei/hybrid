#include "HybridPageLoaderPackage.h"

#include <ReactCommon/TurboModuleUtils.h>
#include <algorithm>
#include <limits>
#include <rawfile/raw_file_manager.h>
#include <stdexcept>

namespace rnoh {
namespace {
namespace jsi = facebook::jsi;
namespace react = facebook::react;

constexpr char PAGE_LOADER_MODULE[] = "HybridPageLoader";

bool isValidPageId(const std::string& pageId) {
  return !pageId.empty() && std::all_of(pageId.begin(), pageId.end(), [](char character) {
    return (character >= 'a' && character <= 'z') ||
        (character >= 'A' && character <= 'Z') ||
        (character >= '0' && character <= '9') || character == '_' || character == '-';
  });
}

std::string readPageScript(const NativeResourceManager* resourceManager, const std::string& path) {
  using File = std::unique_ptr<RawFile, decltype(&OH_ResourceManager_CloseRawFile)>;
  File file(OH_ResourceManager_OpenRawFile(resourceManager, path.c_str()), OH_ResourceManager_CloseRawFile);
  if (file == nullptr) {
    throw std::runtime_error("找不到页面分包 " + path);
  }

  const long size = OH_ResourceManager_GetRawFileSize(file.get());
  if (size <= 0 || size > std::numeric_limits<int>::max()) {
    throw std::runtime_error("页面分包大小无效 " + path);
  }
  std::string source(static_cast<size_t>(size), '\0');
  if (OH_ResourceManager_ReadRawFile(file.get(), source.data(), source.size()) != size) {
    throw std::runtime_error("读取页面分包失败 " + path);
  }
  return source;
}

class HybridPageLoader : public TurboModule {
 public:
  explicit HybridPageLoader(const Context& ctx) : TurboModule(ctx, PAGE_LOADER_MODULE), instance_(ctx.safeInstance) {
    methodMap_["loadPage"] = {1, loadPage};
  }

 private:
  static jsi::Value loadPage(jsi::Runtime& runtime, react::TurboModule& module, const jsi::Value* args, size_t count) {
    const auto& loader = static_cast<const HybridPageLoader&>(module);
    const std::string pageId = count == 1 && args[0].isString() ? args[0].asString(runtime).utf8(runtime) : "";
    return react::createPromiseAsJSIValue(runtime, [instance = loader.instance_, pageId](
        jsi::Runtime& runtime, const std::shared_ptr<react::Promise>& promise) {
      if (!isValidPageId(pageId)) {
        promise->reject("无效的页面分包标识");
        return;
      }
      const auto rnInstance = instance.lock();
      const auto* resourceManager = rnInstance ? rnInstance->getNativeResourceManager() : nullptr;
      if (!resourceManager) {
        promise->reject("页面分包资源管理器不可用");
        return;
      }

      const std::string path = "pages/" + pageId + ".js";
      try {
        auto source = readPageScript(resourceManager, path);
        // 子包只注册 Metro 模块，直接在当前 Hermes 实例执行可保留主包的资源路径和应用生命周期。
        runtime.evaluateJavaScript(std::make_shared<jsi::StringBuffer>(std::move(source)), path);
      } catch (const std::exception& error) {
        promise->reject(error.what());
        return;
      }
      promise->resolve(jsi::Value::undefined());
    });
  }

  RNInstance::SafeWeak instance_;
};

class HybridPageLoaderDelegate : public TurboModuleFactoryDelegate {
 public:
  SharedTurboModule createTurboModule(Context ctx, const std::string& name) const override {
    if (name == PAGE_LOADER_MODULE) {
      return std::make_shared<HybridPageLoader>(ctx);
    }
    return nullptr;
  }
};

} // namespace

std::unique_ptr<TurboModuleFactoryDelegate> HybridPageLoaderPackage::createTurboModuleFactoryDelegate() {
  return std::make_unique<HybridPageLoaderDelegate>();
}

} // namespace rnoh
