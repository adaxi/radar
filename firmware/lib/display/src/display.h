#pragma once

// How bright the panel is and how one screen gives way to the next (001 design
// "Brightness and night", "Transitions and scrolling"). Pure logic; the display task
// feeds it local time and frames, and hands the result to the HUB75 driver.

#include <cstdint>
#include <string>

namespace display {

constexpr int W = 128;
constexpr int H = 64;

// ---- Brightness (001 R5, NFR1) ----

struct Night {
  bool enabled = false;
  int startMin = 23 * 60;  // minutes after local midnight
  int endMin = 7 * 60;
  int brightness = 10;     // percent
  bool off = false;
};

/** "23:00" → 1380; -1 if malformed. */
int parseHhmm(const std::string& s);

/** Whether local minute-of-day `m` falls in the night window; it may cross midnight (R5.2). */
bool isNight(const Night& n, int minuteOfDay);

/** Percent → HUB75 driver level 0–255, gamma 2.2 so low settings stay visible (never 0 above 0 %). */
uint8_t driverLevel(int percent);

struct Level {
  bool off;        // blank the panel (R5.3, or 0 %)
  uint8_t driver;  // for setBrightness8()
};

/**
 * Brightness for this moment: the configured or night level, capped by the screen's
 * `max_brightness` from the service so the supply is never overloaded (NFR1).
 */
Level level(int configuredPct, const Night& night, int minuteOfDay, int screenMaxPct);

// ---- Transitions and scrolling (001 R4) ----

constexpr int64_t SLIDE_MS = 300;  // ≤ 500 ms (R4.1); same as the browser emulator

/**
 * One frame of the vertical slide, `elapsedMs` after the switch: the old screen moves up,
 * the new one comes in from below, easing out. Returns true once the slide is over
 * (then `out` is just `next`). Same formula as service/src/emulator/panel.ts.
 */
bool slide(const uint16_t* prev, const uint16_t* next, int64_t elapsedMs, uint16_t* out);

/**
 * A screen's turn, made long enough that each scrolling layer finishes the loop it is in,
 * so text never stops mid-word (R4.2). `loopsMs` = time of one full loop per layer.
 */
uint32_t extendForScroll(uint32_t durationMs, int layerWidth, int visibleWidth, float pxPerS);

// ---- Offline dot (005 R5.4) ----

enum class Offline { None, Service, Internet };

/** 2×2 dot in the top-right corner: amber = service unreachable, red = no internet. */
void offlineDot(uint16_t* frame, Offline o);

}  // namespace display
