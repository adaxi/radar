#include "display.h"

#include <algorithm>
#include <cmath>
#include <cstring>

namespace display {

int parseHhmm(const std::string& s) {
  int h = 0, m = 0;
  if (s.size() != 5 || s[2] != ':') return -1;
  for (int i : {0, 1, 3, 4})
    if (s[i] < '0' || s[i] > '9') return -1;
  h = (s[0] - '0') * 10 + (s[1] - '0');
  m = (s[3] - '0') * 10 + (s[4] - '0');
  return h < 24 && m < 60 ? h * 60 + m : -1;
}

bool isNight(const Night& n, int m) {
  if (!n.enabled || n.startMin == n.endMin) return false;
  if (n.startMin < n.endMin) return m >= n.startMin && m < n.endMin;
  return m >= n.startMin || m < n.endMin;  // crosses midnight, e.g. 23:00–07:00
}

uint8_t driverLevel(int percent) {
  if (percent <= 0) return 0;
  if (percent >= 100) return 255;
  double v = std::pow(percent / 100.0, 2.2) * 255.0;
  return static_cast<uint8_t>(std::max(1.0, std::round(v)));
}

Level level(int configuredPct, const Night& night, int minuteOfDay, int screenMaxPct) {
  bool nightNow = isNight(night, minuteOfDay);
  if (nightNow && night.off) return {true, 0};
  int pct = std::min(nightNow ? night.brightness : configuredPct, screenMaxPct);
  pct = std::max(0, std::min(100, pct));
  return {pct == 0, driverLevel(pct)};
}

bool slide(const uint16_t* prev, const uint16_t* next, int64_t elapsedMs, uint16_t* out) {
  if (elapsedMs >= SLIDE_MS) {
    std::memcpy(out, next, W * H * sizeof(uint16_t));
    return true;
  }
  double t = std::max<int64_t>(0, elapsedMs) / static_cast<double>(SLIDE_MS);
  int d = static_cast<int>(std::lround((1 - std::pow(1 - t, 3)) * H));
  std::memcpy(out, prev + d * W, static_cast<size_t>(H - d) * W * sizeof(uint16_t));
  std::memcpy(out + (H - d) * W, next, static_cast<size_t>(d) * W * sizeof(uint16_t));
  return false;
}

uint32_t extendForScroll(uint32_t durationMs, int layerWidth, int visibleWidth, float pxPerS) {
  if (pxPerS <= 0 || layerWidth <= visibleWidth) return durationMs;
  double loopMs = layerWidth / pxPerS * 1000.0;
  double loops = std::ceil(durationMs / loopMs - 1e-9);
  return static_cast<uint32_t>(std::ceil(loops * loopMs));
}

void offlineDot(uint16_t* frame, Offline o) {
  if (o == Offline::None) return;
  // Same colours as the emulator: rgb565(255,170,0) amber, rgb565(255,0,0) red.
  uint16_t c = o == Offline::Service ? 0xFD40 : 0xF800;
  for (int y = 0; y < 2; y++)
    for (int x = W - 2; x < W; x++) frame[y * W + x] = c;
}

}  // namespace display
