cmake_minimum_required(VERSION 3.16)
project(pocketinspect_core LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

add_library(pocketinspect_core
  core/DnsResolver.cpp
  core/TcpProber.cpp
)
target_include_directories(pocketinspect_core PUBLIC ${CMAKE_CURRENT_SOURCE_DIR}/core)
target_compile_options(pocketinspect_core PRIVATE -Wall -Wextra -Wpedantic)
find_package(Threads REQUIRED)
target_link_libraries(pocketinspect_core PUBLIC Threads::Threads)

add_executable(pocketinspect_core_tests
  tests/TestMain.cpp
  tests/DnsResolverTest.cpp
  tests/TcpProberTest.cpp
)
target_include_directories(pocketinspect_core_tests PRIVATE ${CMAKE_CURRENT_SOURCE_DIR}/tests)
target_link_libraries(pocketinspect_core_tests PRIVATE pocketinspect_core)
target_compile_options(pocketinspect_core_tests PRIVATE -Wall -Wextra -Wpedantic)

enable_testing()
add_test(NAME pocketinspect_core_tests COMMAND pocketinspect_core_tests)
