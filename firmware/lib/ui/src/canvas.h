#pragma once

// A 128×64 RGB565 frame and text in the 5×7 font, for the screens the device draws itself
// (boot, status, pairing, setup, update, safe mode). Same font and placement rules as the
// service and the browser emulator. Pure logic: the display task copies the frame to the panel.

#include <cstdint>
#include <string>

namespace ui {

constexpr int W = 128;
constexpr int H = 64;

constexpr uint16_t rgb565(uint8_t r, uint8_t g, uint8_t b) {
  return static_cast<uint16_t>(((r & 0xF8) << 8) | ((g & 0xFC) << 3) | (b >> 3));
}

// Colours shared with the emulator (service/src/emulator/panel.ts).
constexpr uint16_t ORANGE = rgb565(255, 170, 0);
constexpr uint16_t GREY = rgb565(160, 160, 160);
constexpr uint16_t WHITE = rgb565(255, 255, 255);
constexpr uint16_t GREEN = rgb565(60, 220, 90);
constexpr uint16_t RED = rgb565(255, 70, 60);
constexpr uint16_t DARK = rgb565(50, 50, 50);

class Canvas {
 public:
  uint16_t px[W * H] = {};

  void clear(uint16_t c = 0);
  void fillRect(int x, int y, int w, int h, uint16_t c);
  /** UTF-8 text with its top edge at `y`; unknown characters draw as "?". Returns the width. */
  int text(const std::string& s, int x, int y, uint16_t c, int scale = 1);
  /** Centred on the panel, like the emulator's `centered`. */
  void centered(const std::string& s, int y, uint16_t c, int scale = 1);
};

/** Width in pixels of UTF-8 `s` at `scale` (6 px per character). */
int measure(const std::string& s, int scale = 1);

/** `s` shortened with ".." to fit `width` pixels, cutting whole UTF-8 characters. */
std::string fit(const std::string& s, int width = W);

}  // namespace ui
