/**
 * @file shared/cpp/core/BoundedThreadPool.h
 * @brief 固定 4 个工作线程的有界队列，停机时等待在途任务结束。
 */
#pragma once

#include <condition_variable>
#include <cstddef>
#include <functional>
#include <mutex>
#include <queue>
#include <thread>
#include <vector>

namespace pocketinspect {

/**
 * @brief 有界线程池。队列满时提交方等待，避免无限制堆积探测任务。
 */
class BoundedThreadPool {
 public:
  /**
   * @brief 启动固定数量的工作线程。
   * @param workers 工作线程数，诊断核心使用 4。
   * @param queueCapacity 队列容量。
   */
  explicit BoundedThreadPool(std::size_t workers = 4, std::size_t queueCapacity = 32)
      : capacity_(queueCapacity) {
    workers_.reserve(workers);
    for (std::size_t index = 0; index < workers; ++index) {
      workers_.emplace_back([this] { run(); });
    }
  }

  /**
   * @brief 析构时停止接收并等待线程退出。
   */
  ~BoundedThreadPool() { shutdown(); }

  BoundedThreadPool(const BoundedThreadPool&) = delete;
  BoundedThreadPool& operator=(const BoundedThreadPool&) = delete;

  /**
   * @brief 提交任务。队列满时阻塞到有空位或池已关闭。
   * @param task 任务。
   * @return 成功入队时为真。
   */
  bool submit(std::function<void()> task) {
    std::unique_lock<std::mutex> lock(mutex_);
    notFull_.wait(lock, [this] { return stopping_ || queue_.size() < capacity_; });
    if (stopping_) {
      return false;
    }
    queue_.push(std::move(task));
    notEmpty_.notify_one();
    return true;
  }

  /**
   * @brief 停止接收新任务并等待已入队任务执行完。
   */
  void shutdown() {
    {
      std::lock_guard<std::mutex> lock(mutex_);
      if (stopping_) {
        return;
      }
      stopping_ = true;
    }
    notEmpty_.notify_all();
    notFull_.notify_all();
    for (auto& worker : workers_) {
      if (worker.joinable()) {
        worker.join();
      }
    }
  }

  /**
   * @brief 工作线程数。
   * @return 线程数。
   */
  std::size_t workerCount() const { return workers_.size(); }

 private:
  /**
   * @brief 工作循环。
   */
  void run() {
    for (;;) {
      std::function<void()> task;
      {
        std::unique_lock<std::mutex> lock(mutex_);
        notEmpty_.wait(lock, [this] { return stopping_ || !queue_.empty(); });
        if (stopping_ && queue_.empty()) {
          return;
        }
        task = std::move(queue_.front());
        queue_.pop();
        notFull_.notify_one();
      }
      task();
    }
  }

  std::size_t capacity_;
  std::vector<std::thread> workers_;
  std::queue<std::function<void()>> queue_;
  std::mutex mutex_;
  std::condition_variable notEmpty_;
  std::condition_variable notFull_;
  bool stopping_ = false;
};

}  // namespace pocketinspect
