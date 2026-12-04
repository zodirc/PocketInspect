/**
 * @file shared/cpp/tests/TestMain.cpp
 * @brief 宿主机测试入口。链接 GoogleTest 时由 gtest_main 替代。
 */

#ifndef POCKETINSPECT_USE_GTEST
#include "TestHarness.h"

/**
 * @brief 依次运行已注册用例。
 * @return 有失败时返回 1。
 */
int main() {
  int failed = 0;
  for (const auto& test : pocketinspect::test::registry()) {
    pocketinspect::test::failures = 0;
    test.fn();
    if (pocketinspect::test::failures > 0) {
      ++failed;
      std::cerr << "[失败] " << test.suite << "." << test.name << "\n";
    } else {
      std::cout << "[通过] " << test.suite << "." << test.name << "\n";
    }
  }
  std::cout << "合计 " << pocketinspect::test::registry().size() << " 项，失败 " << failed << " 项\n";
  return failed == 0 ? 0 : 1;
}
#endif
