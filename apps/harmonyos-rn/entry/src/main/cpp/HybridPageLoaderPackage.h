#pragma once

#include "RNOH/Package.h"

namespace rnoh {

class HybridPageLoaderPackage : public Package {
 public:
  using Package::Package;

  std::unique_ptr<TurboModuleFactoryDelegate> createTurboModuleFactoryDelegate() override;
};

} // namespace rnoh
