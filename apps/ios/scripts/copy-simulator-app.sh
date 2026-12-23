#!/bin/sh
set -eu

case "${1:-}" in
  Debug|Release) product_dir="$1-iphonesimulator" ;;
  *) printf '请指定 Debug 或 Release。\n' >&2; exit 1 ;;
esac

repo_dir=$(CDPATH= cd -- "$(dirname -- "$0")/../../.." && pwd)
source_app="$repo_dir/.cache/ios/DerivedData/Build/Products/$product_dir/HybridApp.app"
app="$repo_dir/dist/rn/ios/app/$product_dir/HybridApp.app"
mkdir -p "$app"
/usr/bin/rsync -a --delete "$source_app/" "$app/"

# 只处理未签名的模拟器副本。保留 DerivedData 中的调试信息供 Xcode 使用。
for binary in "$app/HybridApp" "$app/HybridApp.debug.dylib"; do
  if [ -f "$binary" ]; then
    xcrun strip -S "$binary"
  fi
done
printf '%s\n' "$app"
