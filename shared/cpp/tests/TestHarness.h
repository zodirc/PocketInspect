/**
 * @file shared/cpp/tests/TestHarness.h
 * @brief 可在无 GoogleTest 的环境运行；定义 POCKETINSPECT_USE_GTEST 时改为 GoogleTest。
 */
#pragma once

#include <cstdlib>
#include <iostream>
#include <string>
#include <vector>

#ifdef POCKETINSPECT_USE_GTEST
#include <gtest/gtest.h>
#else

namespace pocketinspect::test {
struct Case {
  std::string suite;
  std::string name;
  void (*fn)();
};

inline std::vector<Case>& registry() {
  static std::vector<Case> cases;
  return cases;
}

struct Registrar {
  Registrar(const char* suite, const char* name, void (*fn)()) { registry().push_back(Case{suite, name, fn}); }
};

inline int failures = 0;

inline void expect(bool ok, const char* expr, const char* file, int line) {
  if (!ok) {
    ++failures;
    std::cerr << file << ":" << line << " 断言失败: " << expr << "\n";
  }
}
}  // namespace pocketinspect::test

#define TEST(suite, name)                                                      \
  static void suite##_##name();                                                \
  static pocketinspect::test::Registrar registrar_##suite##_##name(#suite, #name, &suite##_##name); \
  static void suite##_##name()

#define EXPECT_TRUE(expr) pocketinspect::test::expect(static_cast<bool>(expr), #expr, __FILE__, __LINE__)
#define EXPECT_EQ(a, b) pocketinspect::test::expect((a) == (b), #a " == " #b, __FILE__, __LINE__)
#define EXPECT_FALSE(expr) EXPECT_TRUE(!(expr))
#define EXPECT_GT(a, b) EXPECT_TRUE((a) > (b))
#define EXPECT_LT(a, b) EXPECT_TRUE((a) < (b))
#define EXPECT_GE(a, b) EXPECT_TRUE((a) >= (b))
#define ASSERT_FALSE(expr) EXPECT_FALSE(expr)

#endif
