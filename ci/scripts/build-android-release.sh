#!/usr/bin/env bash
# @brief 打 Android Release 包。签名变量由 Jenkins Credentials 注入。
set -euo pipefail
cd android
./gradlew bundleRelease assembleRelease --no-daemon
if [[ -n "${KEYSTORE_FILE:-}" ]]; then
  echo "已使用 Jenkins 托管的发布密钥"
fi
find app/build/outputs -type f \( -name '*.apk' -o -name '*.aab' \) -print0 | xargs -0 sha256sum || true
