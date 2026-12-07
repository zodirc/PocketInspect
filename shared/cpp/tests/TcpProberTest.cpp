/**
 * @file shared/cpp/tests/TcpProberTest.cpp
 * @brief 验证拒绝连接、线程池并发和取消标记。
 */

#include "TestHarness.h"

#include <chrono>
#include <string>

#include "BoundedThreadPool.h"
#include "TcpProber.h"

using pocketinspect::BoundedThreadPool;
using pocketinspect::CancelToken;
using pocketinspect::TcpTarget;
using pocketinspect::probeTcp;
using pocketinspect::probeTcpBatch;

/**
 * @brief 连接未监听端口应立刻得到拒绝，而不是一直等到超时。
 */
TEST(TcpProber, RefusedPort) {
  TcpTarget target;
  target.host = "127.0.0.1";
  target.port = 1;
  target.sampleCount = 1;
  const auto started = std::chrono::steady_clock::now();
  const auto item = probeTcp(target, 1500, nullptr);
  const auto elapsed = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - started).count();
  EXPECT_FALSE(item.reachable);
  EXPECT_EQ(item.errorCode, std::string("ERR_TCP_REFUSED"));
  EXPECT_LT(elapsed, 1500);
}

/**
 * @brief 取消标记在探测开始前生效。
 */
TEST(TcpProber, CancelBeforeProbe) {
  CancelToken cancel;
  cancel.cancel();
  TcpTarget target;
  target.host = "127.0.0.1";
  target.port = 9;
  target.sampleCount = 2;
  const auto item = probeTcp(target, 2000, &cancel);
  EXPECT_FALSE(item.reachable);
  EXPECT_EQ(item.errorCode, std::string("ERR_TIMEOUT"));
}

/**
 * @brief 四个工作线程应并行消化八个任务。
 */
TEST(BoundedThreadPool, RunsQueuedWork) {
  BoundedThreadPool pool(4, 16);
  std::atomic<int> done{0};
  for (int index = 0; index < 8; ++index) {
    EXPECT_TRUE(pool.submit([&done] {
      std::this_thread::sleep_for(std::chrono::milliseconds(40));
      done.fetch_add(1);
    }));
  }
  pool.shutdown();
  EXPECT_EQ(done.load(), 8);
  EXPECT_EQ(pool.workerCount(), static_cast<std::size_t>(4));
}

/**
 * @brief 空批次不触发进度回调。
 */
TEST(TcpProber, EmptyBatchNoProgress) {
  int calls = 0;
  const auto items = probeTcpBatch({}, 100, nullptr, [&](int, int, const std::string&) { calls += 1; });
  EXPECT_EQ(calls, 0);
  EXPECT_TRUE(items.empty());
}
