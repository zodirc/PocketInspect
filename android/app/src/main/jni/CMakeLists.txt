/**
 * @file android/app/src/main/jni/CMakeLists.txt
 * @brief 以 16 KB 页对齐链接探测核心。fbjni 与 ReactAndroid 由 Prefab 提供。
 */
cmake_minimum_required(VERSION 3.22)
project(pocketinspect_jni)

if(NOT REACT_ANDROID_DIR)
  message(FATAL_ERROR
    "REACT_ANDROID_DIR is unset. Configure this target with the Android Gradle Plugin so Prefab can supply fbjni and ReactAndroid.")
endif()

include(${REACT_ANDROID_DIR}/cmake-utils/folly-flags.cmake)

get_filename_component(POCKETINSPECT_ROOT "${CMAKE_CURRENT_SOURCE_DIR}/../../../../../" ABSOLUTE)

add_library(pocketinspect_jni SHARED
  OnLoad.cpp
  ${POCKETINSPECT_ROOT}/shared/cpp/core/DnsResolver.cpp
  ${POCKETINSPECT_ROOT}/shared/cpp/core/TcpProber.cpp
  ${POCKETINSPECT_ROOT}/shared/cpp/turbomodule/NativeNetProbeModule.cpp
  ${POCKETINSPECT_ROOT}/shared/cpp/turbomodule/NativeNetProbe.cpp
)

target_include_directories(pocketinspect_jni PRIVATE
  ${POCKETINSPECT_ROOT}/shared/cpp/core
  ${POCKETINSPECT_ROOT}/shared/cpp/turbomodule
)

target_compile_features(pocketinspect_jni PRIVATE cxx_std_20)
target_compile_options(pocketinspect_jni PRIVATE -fexceptions -frtti ${folly_FLAGS})
target_compile_definitions(pocketinspect_jni PRIVATE HERMES_V1_ENABLED=1)
target_link_options(pocketinspect_jni PRIVATE "-Wl,-z,max-page-size=16384")

find_package(fbjni REQUIRED CONFIG)
find_package(ReactAndroid REQUIRED CONFIG)

target_link_libraries(pocketinspect_jni
  fbjni::fbjni
  ReactAndroid::jsi
  ReactAndroid::reactnative
  log
)
