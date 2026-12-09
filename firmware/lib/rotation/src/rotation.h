#pragma once

// Which screen to show, and when (arch §5, 001 R2–R3, 006 R3/R6, 007 R6.1).
//
// C++ twin of service/src/shared/rotation.ts (used by the browser emulator). Both must
// pass every scenario in testdata/rotation/ (009 NFR1). Pure logic: no Arduino, no clock.

#include <cstdint>
#include <string>
#include <vector>

namespace rotation {

enum class Class { Normal, Priority, Event };

struct Screen {
  std::string id;
  Class cls = Class::Normal;
  bool withPriority = false;
  uint32_t durationMs = 10000;
  int64_t expiresAt = 1000000000000;  // Unix ms
  bool staleStyle = false;
};

struct Config {
  bool flightPriority = true;  // 001 R3.4
  bool displayOff = false;     // 006 R6.4: events are dropped at night
};

struct State {
  bool hasCurrent = false;  // false = device-drawn status screen (001 R2.4)
  std::string current;
  int64_t shownAt = 0;
  int64_t until = 0;
  std::string lastNormal;  // resume point after an interruption (001 R3.3)
  bool interrupted = false;
  std::vector<std::string> seenPriority;  // planes already announced (001 R3.1)
  std::vector<std::string> eventsDone;    // events play once (006 R6)
  bool pinned = false;                    // "show screen" holds a full turn (007 R6.1)
};

bool isEligible(const Screen& s, int64_t now);
bool isStale(const Screen& s, int64_t now);

/** Advances the rotation to `now`; call every frame. `state.current` is what to show. */
State tick(State state, int64_t now, const std::vector<Screen>& screens,
           const std::vector<std::string>& playlist, const Config& cfg);

/** Shows `screen` now for one full turn, whatever the cycle. */
State showNow(State state, const Screen& screen, int64_t now);

}  // namespace rotation
