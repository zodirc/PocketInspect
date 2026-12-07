/**
 * @file android/app/src/main/jni/CMakeLists.txt
 * @brief 以 16 KB 页对齐链接探测核心与 NativeNetProbe。React Native 预制库由应用构建脚本追加。
 */
cmake_minimum_required(VERSION 3.22)
project(pocketinspect_jni)

add_library(pocketinspect_jni SHARED OnLoad.cpp ${CMAKE_CURRENT_SOURCE_DIR}/../../../../../../shared/cpp/core/DnsResolver.cpp ${CMAKE_CURRENT_SOURCE_DIR}/../../../../../../shared/cpp/core/TcpProber.cpp ${CMAKE_CURRENT_SOURCE_DIR}/../../../../../../shared/cpp/turbomodule/NativeNetProbeModule.cpp ${CMAKE_CURRENT_SOURCE_DIR}/../../../../../../shared/cpp/turbomodule/NativeNetProbe.cpp)
target_include_directories(pocketinspect_jni PRIVATE ${CMAKE_CURRENT_SOURCE_DIR}/../../../../../../shared/cpp/core ${CMAKE_CURRENT_SOURCE_DIR}/../../../../../../shared/cpp/turbomodule)
target_compile_features(pocketinspect_jni PRIVATE cxx_std_20)
target_link_options(pocketinspect_jni PRIVATE "-Wl,-z,max-page-size=16384")
