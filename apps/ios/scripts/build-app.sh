#!/bin/sh
set -eu

ios_dir=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
repo_dir=$(CDPATH= cd -- "$ios_dir/../.." && pwd)
derived_data="$repo_dir/.cache/ios/DerivedData"

# Xcode 中间文件独立缓存；只有成功构建的模拟器 App 才复制到交付目录。
xcodebuild \
  -workspace "$ios_dir/HybridApp.xcworkspace" \
  -scheme HybridApp \
  -configuration Release \
  -sdk iphonesimulator \
  -destination 'generic/platform=iOS Simulator' \
  -derivedDataPath "$derived_data" \
  -xcconfig "$ios_dir/BuildPaths.xcconfig" \
  "HYBRID_SOURCE_ROOT=$repo_dir" \
  CODE_SIGNING_ALLOWED=NO \
  build

app_path=$(sh "$ios_dir/scripts/copy-simulator-app.sh" Release)
printf '\n已生成 iOS 模拟器 App：%s\n' "$app_path"
