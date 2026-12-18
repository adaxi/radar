#pragma once

// The device side of the live log (011 R2.2, R2.3, R2.7): while the service keeps asking
// (`log.live`), every log line is queued for the network task, at most 50 a second; the
// rest are counted as dropped. Pure logic, no locking: the caller (src/slog.cpp) holds a
// mutex. The browser emulator has the same logic in service/src/shared/livelog.ts.

#include <cstdint>
#include <deque>
#include <string>
#include <vector>

namespace livelog {

constexpr int MAX_PER_SECOND = 50;  // R2.7
constexpr int MAX_FOR_S = 60;
constexpr size_t MAX_QUEUED = 100;
constexpr size_t MAX_BATCH = 50;

struct Entry {
  int64_t t = 0;   // Unix ms, or ms since start before the clock is set
  char lvl = 'i';  // e, w, i, d
  std::string msg;
};

class Stream {
 public:
  /** `log.live {for_s}`: stream until `nowMs + for_s` (at most 60 s); 0 stops. Starting afresh clears old lines. */
  void request(int forS, int64_t nowMs);
  /** False once the last request has run out (30 s without a renewal, R2.3). */
  bool active(int64_t nowMs) const { return nowMs < until_; }
  /** A line just written. Queued while active; beyond 50 a second or a full queue, counted as dropped. */
  void add(int64_t nowMs, int64_t t, char lvl, const std::string& msg);
  /** Up to `max` queued lines and the dropped count since the last take; false when there's nothing to send. */
  bool take(std::vector<Entry>& out, uint32_t& dropped, size_t max = MAX_BATCH);

 private:
  int64_t until_ = 0, windowStart_ = 0;
  int inWindow_ = 0;
  uint32_t dropped_ = 0;
  std::deque<Entry> queue_;
};

}  // namespace livelog
