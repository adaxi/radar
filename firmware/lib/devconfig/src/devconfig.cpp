#include "devconfig.h"

namespace devconfig {

static int minutes(JsonVariantConst v, int fallback) {
  int m = display::parseHhmm(v | "");
  return m < 0 ? fallback : m;
}

Panel parsePanel(JsonVariantConst v) {
  Panel p;
  int mhz = v["clock_mhz"] | p.clockMhz;
  if (mhz == 8 || mhz == 10 || mhz == 16 || mhz == 20) p.clockMhz = mhz;
  int latch = v["latch_blanking"] | 0;
  p.latchBlanking = latch < 0 ? 0 : latch > 8 ? 8 : latch;
  p.clockInverted = std::string(v["clock_phase"] | "normal") == "inverted";
  return p;
}

Panel panelOf(const std::string& configJson) {
  JsonDocument doc;
  if (configJson.empty() || deserializeJson(doc, configJson)) return Panel{};
  return parsePanel(doc["panel"]);
}

int effectiveLatch(const Panel& p) {
  if (p.latchBlanking > 0) return p.latchBlanking;
  return p.clockMhz > 10 ? 8 : 4;  // HUB75_I2S_CFG's own choice for latch_blanking = 0
}

bool same(const Panel& a, const Panel& b) {
  return a.clockMhz == b.clockMhz && a.latchBlanking == b.latchBlanking && a.clockInverted == b.clockInverted;
}

std::string describe(const Panel& p) {
  return std::to_string(p.clockMhz) + " MHz, blanking " + std::to_string(effectiveLatch(p)) + (p.latchBlanking ? "" : " (auto)") +
         ", clock " + (p.clockInverted ? "inverted" : "normal");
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
  out.panel = parsePanel(doc["panel"]);
  return true;
}

}  // namespace devconfig
