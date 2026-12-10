#include "devconfig.h"

namespace devconfig {

static int minutes(JsonVariantConst v, int fallback) {
  int m = display::parseHhmm(v | "");
  return m < 0 ? fallback : m;
}

bool parse(JsonVariantConst doc, Config& out) {
  if (!doc.is<JsonObjectConst>()) return false;
  out = Config{};
  out.tzPosix = doc["tz_posix"] | out.tzPosix.c_str();
  out.brightness = doc["brightness"] | out.brightness;

  JsonVariantConst n = doc["night"];
  out.night.enabled = n["enabled"] | false;
  out.night.startMin = minutes(n["start"], out.night.startMin);
  out.night.endMin = minutes(n["end"], out.night.endMin);
  out.night.brightness = n["brightness"] | out.night.brightness;
  out.night.off = n["off"] | false;

  JsonVariantConst r = doc["rotation"];
  out.durationMs = static_cast<uint32_t>((r["duration_s"] | 10)) * 1000;
  out.flightPriority = r["flight_priority"] | true;

  out.updateStartMin = minutes(doc["update_window"]["start"], out.updateStartMin);
  out.updateEndMin = minutes(doc["update_window"]["end"], out.updateEndMin);

  for (JsonVariantConst w : doc["wifi"].as<JsonArrayConst>()) {
    wifi::Saved s;
    s.ssid = w["ssid"] | "";
    s.psk = w["psk"] | "";
    s.fromService = true;
    if (!s.ssid.empty()) out.wifi.push_back(s);
  }
  return true;
}

}  // namespace devconfig
