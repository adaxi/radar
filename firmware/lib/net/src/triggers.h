#pragma once

// Ways to force setup mode by hand (005 design "Forcing setup mode"). Pure logic: the
// counter lives in NVS and the button is GPIO 0, both handled by the ESP32 glue.

#include <cstdint>

namespace triggers {

// ---- Power-cycled 3 times within 30 s (005 R3.3) ----

constexpr uint8_t BURST_BOOTS = 3;
/** A boot that stays up this long isn't part of a burst; 3 short boots fit in 30 s. */
constexpr int64_t BURST_CLEAR_MS = 10'000;

struct Burst {
  uint8_t store;  // value to write back to NVS now
  bool setup;     // enter setup mode
};

/**
 * At boot, with the counter read from NVS. Only power-ons count (someone unplugging it);
 * any other restart — crash, update, reset — ends the burst, so a crash loop never looks
 * like a request for setup mode (found on the bench).
 */
Burst onBoot(uint8_t stored, bool powerOn);

/** True once the counter should be reset to 0 for this boot. */
inline bool burstOver(int64_t uptimeMs) { return uptimeMs >= BURST_CLEAR_MS; }

// ---- BOOT button held 5 s (005 R3.5) ----

constexpr int64_t HOLD_MS = 5'000;
constexpr int64_t COUNTDOWN_AFTER_MS = 2'000;  // panel shows a countdown so it feels responsive

struct Hold {
  bool down = false;
  bool fired = false;
  int64_t since = 0;
};

struct Press {
  Hold hold;
  int countdown;  // seconds left to show on the panel, 0 = none
  bool setup;     // enter setup mode (once per press)
};

/** Samples the button (`pressed` = GPIO 0 low) at `now`. */
Press sample(Hold h, bool pressed, int64_t now);

}  // namespace triggers
