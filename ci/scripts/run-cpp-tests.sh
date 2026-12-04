#!/usr/bin/env bash
# @brief 在宿主机配置并运行 C++ 探测核心测试。
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
BUILD="${ROOT}/shared/cpp/build"
cmake -S "${ROOT}/shared/cpp" -B "${BUILD}"
cmake --build "${BUILD}"
"${BUILD}/pocketinspect_core_tests"
