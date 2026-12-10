#pragma once

// The `config` document from the service (service/src/settings/schema.ts deviceConfig,
// arch §6) as plain values the firmware uses. Pure logic; missing fields keep defaults.

#include <ArduinoJson.h>

#include <string>
#include <vector>

#include "display.h"
#include "wifi.h"

namespace devconfig {

struct Config {
  std::string tzPosix = "UTC0";
  int brightness = 60;          // percent (001 R5.1)
  display::Night night;         // 001 R5.2, R5.3
  uint32_t durationMs = 10000;  // default turn (001 R2.2)
  bool flightPriority = true;   // 001 R3.4
  int updateStartMin = 3 * 60;  // 008 R1.6
  int updateEndMin = 5 * 60;
  std::vector<wifi::Saved> wifi;  // 005 R2.3
};

/** Reads `doc`; false only if it isn't an object. */
bool parse(JsonVariantConst doc, Config& out);

}  // namespace devconfig
