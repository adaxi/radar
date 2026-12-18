#include "livelog.h"

namespace livelog {

void Stream::request(int forS, int64_t nowMs) {
  int s = forS < 0 ? 0 : forS > MAX_FOR_S ? MAX_FOR_S : forS;
  if (!active(nowMs)) {
    queue_.clear();
    dropped_ = 0;
    inWindow_ = 0;
  }
  until_ = s > 0 ? nowMs + static_cast<int64_t>(s) * 1000 : 0;
}

void Stream::add(int64_t nowMs, int64_t t, char lvl, const std::string& msg) {
  if (!active(nowMs)) return;
  if (nowMs - windowStart_ >= 1000) {
    windowStart_ = nowMs;
    inWindow_ = 0;
  }
  if (inWindow_ >= MAX_PER_SECOND || queue_.size() >= MAX_QUEUED) {
    dropped_++;
    return;
  }
  inWindow_++;
  queue_.push_back(Entry{t, lvl, msg});
}

bool Stream::take(std::vector<Entry>& out, uint32_t& dropped, size_t max) {
  out.clear();
  dropped = 0;
  if (queue_.empty() && dropped_ == 0) return false;
  while (!queue_.empty() && out.size() < max) {
    out.push_back(std::move(queue_.front()));
    queue_.pop_front();
  }
  dropped = dropped_;
  dropped_ = 0;
  return true;
}

}  // namespace livelog
