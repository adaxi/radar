#pragma once

// The `config` document from the service (service/src/settings/schema.ts deviceConfig,
// arch §6) as plain values the firmware uses. Pure logic; missing fields keep defaults.

#include <ArduinoJson.h>

#include <string>
#include <vector>

#include "display.h"
#include "wifi.h"

namespace devconfig {

/** How the HUB75 driver runs the panel (011 R1.1); defaults = what 0.2.2 hard-coded. */
struct Panel {
  int clockMhz = 8;            // 8, 10, 16 or 20
  int latchBlanking = 0;       // 1–8 clock cycles; 0 = the driver's own for the speed
  bool clockInverted = false;  // `clkphase`; false = "normal"
};

/** `config.panel`; anything missing or not offered keeps the default (unknown clock → 8, blanking clamped to 0–8). */
Panel parsePanel(JsonVariantConst panel);
/** Reads only `panel` from a whole stored config document (JSON text); defaults if it isn't valid. */
Panel panelOf(const std::string& configJson);
/** The blanking the driver will use: the set value, or its own (4 up to 10 MHz, 8 above). */
int effectiveLatch(const Panel& p);
bool same(const Panel& a, const Panel& b);
/** "10 MHz, blanking 4 (auto), clock normal", for the log and the revert note. */
std::string describe(const Panel& p);

struct Config {
  std::string tzPosix = "UTC0";
  int brightness = 60;          // percent (001 R5.1)
  display::Night night;         // 001 R5.2, R5.3
  uint32_t durationMs = 10000;  // default turn (001 R2.2)
  bool flightPriority = true;   // 001 R3.4
  int updateStartMin = 3 * 60;  // 008 R1.6
  int updateEndMin = 5 * 60;
  std::vector<wifi::Saved> wifi;  // 005 R2.3
  Panel panel;                    // 011 R1
};

/** Reads `doc`; false only if it isn't an object. */
bool parse(JsonVariantConst doc, Config& out);

}  // namespace devconfig
