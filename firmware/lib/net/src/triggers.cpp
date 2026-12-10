#include "triggers.h"

namespace triggers {

Burst onBoot(uint8_t stored, bool powerOn) {
  if (!powerOn) return {0, false};
  uint8_t count = stored >= BURST_BOOTS ? 1 : static_cast<uint8_t>(stored + 1);
  if (count >= BURST_BOOTS) return {0, true};
  return {count, false};
}

Press sample(Hold h, bool pressed, int64_t now) {
  if (!pressed) return {Hold{}, 0, false};
  if (!h.down) {
    h.down = true;
    h.since = now;
  }
  int64_t held = now - h.since;
  if (h.fired) return {h, 0, false};
  if (held >= HOLD_MS) {
    h.fired = true;
    return {h, 0, true};
  }
  int countdown = held >= COUNTDOWN_AFTER_MS ? static_cast<int>((HOLD_MS - held + 999) / 1000) : 0;
  return {h, countdown, false};
}

}  // namespace triggers
