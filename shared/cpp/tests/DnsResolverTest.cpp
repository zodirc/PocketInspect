/**
 * @file shared/cpp/tests/DnsResolverTest.cpp
 * @brief 验证本机解析与不存在域名的错误码。
 */

#include "TestHarness.h"

#include <string>

#include "DnsResolver.h"

using pocketinspect::CancelToken;
using pocketinspect::resolveHost;
using pocketinspect::resolveHosts;

/**
 * @brief localhost 应解析出回环地址。
 */
TEST(DnsResolver, ResolvesLocalhost) {
  CancelToken cancel;
  const auto item = resolveHost("localhost", 2000, &cancel);
  EXPECT_TRUE(item.success);
  EXPECT_TRUE(!item.addresses.empty());
  EXPECT_LT(item.durationMs, 2000);
}

/**
 * @brief 明显不存在的域名返回 DNS 失败码而不是抛异常。
 */
TEST(DnsResolver, UnknownNameFails) {
  CancelToken cancel;
  const auto item = resolveHost("no-such-host.invalid", 2000, &cancel);
  EXPECT_FALSE(item.success);
  EXPECT_TRUE(item.errorCode == "ERR_DNS_NXDOMAIN" || item.errorCode == "ERR_DNS_FAIL" || item.errorCode == "ERR_TIMEOUT");
}

/**
 * @brief 已取消的标记不会发起新的成功结果。
 */
TEST(DnsResolver, CancelledToken) {
  CancelToken cancel;
  cancel.cancel();
  const auto item = resolveHost("localhost", 2000, &cancel);
  EXPECT_FALSE(item.success);
  EXPECT_EQ(item.errorCode, std::string("ERR_TIMEOUT"));
}

/**
 * @brief 一批只有一个主机时，进度回调恰好一次，下标从 0 开始。
 */
TEST(DnsResolver, ProgressOnce) {
  int calls = 0;
  int seenIndex = -1;
  int seenTotal = -1;
  const auto items = resolveHosts({"localhost"}, 2000, nullptr, [&](int index, int total, const std::string&) {
    calls += 1;
    seenIndex = index;
    seenTotal = total;
  });
  EXPECT_EQ(calls, 1);
  EXPECT_EQ(seenIndex, 0);
  EXPECT_EQ(seenTotal, 1);
  EXPECT_EQ(items.size(), static_cast<std::size_t>(1));
}
