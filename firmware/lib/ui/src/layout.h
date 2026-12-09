#pragma once

#include <cstdint>
#include <cstring>

// Pure layout helpers for screens the device draws itself (boot, setup, status).
// No Arduino dependencies, so they run in the native test environment.
namespace ui {

// Width in pixels of `text` in the built-in 5×7 GFX font (6 px advance) at `scale`.
inline int textWidth(const char* text, int scale = 1) {
  return static_cast<int>(std::strlen(text)) * 6 * scale;
}

// Left x that centres an item of `itemWidth` on a line of `lineWidth`; never negative.
inline int centerX(int itemWidth, int lineWidth) {
  const int x = (lineWidth - itemWidth) / 2;
  return x < 0 ? 0 : x;
}

}  // namespace ui
