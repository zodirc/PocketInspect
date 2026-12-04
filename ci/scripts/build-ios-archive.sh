#!/usr/bin/env bash
# @brief 归档并导出 iOS IPA。证书只在构建期临时钥匙串中使用。
set -euo pipefail
KEYCHAIN="${TMPDIR:-/tmp}/pocketinspect-$$.keychain"
cleanup() {
  security delete-keychain "$KEYCHAIN" >/dev/null 2>&1 || true
}
trap cleanup EXIT
if [[ -n "${IOS_CERT_PATH:-}" ]]; then
  security create-keychain -p "${IOS_CERT_PWD}" "$KEYCHAIN"
  security unlock-keychain -p "${IOS_CERT_PWD}" "$KEYCHAIN"
  security import "$IOS_CERT_PATH" -k "$KEYCHAIN" -P "${IOS_CERT_PWD}" -T /usr/bin/codesign
fi
mkdir -p ios/build
xcodebuild -workspace ios/PocketInspect.xcworkspace -scheme PocketInspect -configuration Release \
  -archivePath ios/build/PocketInspect.xcarchive archive
xcodebuild -exportArchive -archivePath ios/build/PocketInspect.xcarchive \
  -exportPath ios/build/export -exportOptionsPlist ios/ExportOptions.plist
find ios/build/export -name '*.ipa' -print0 | xargs -0 shasum -a 256 || true
