#include "protocol.h"

#include <cstring>

namespace protocol {
namespace {

bool parseScreen(JsonObjectConst o, ScreenMeta& m) {
  if (!o["id"].is<const char*>() || !o["layers"].is<JsonArrayConst>()) return false;
  m.rot.id = o["id"].as<std::string>();
  const char* cls = o["class"] | "normal";
  m.rot.cls = std::strcmp(cls, "priority") == 0 ? rotation::Class::Priority
              : std::strcmp(cls, "event") == 0  ? rotation::Class::Event
                                                 : rotation::Class::Normal;
  m.rot.withPriority = o["with_priority"] | false;
  m.rot.durationMs = o["duration_ms"] | 10000;
  m.rot.expiresAt = o["expires_at"] | static_cast<int64_t>(0);
  m.rot.staleStyle = o["stale_style"] | false;
  m.maxBrightness = o["max_brightness"] | 100;
  m.layers.clear();
  for (JsonObjectConst l : o["layers"].as<JsonArrayConst>()) {
    LayerMeta lm;
    lm.x = l["x"] | 0;
    lm.y = l["y"] | 0;
    lm.w = l["w"] | 0;
    lm.h = l["h"] | 0;
    lm.bytes = l["bytes"] | 0;
    lm.scrollPxPerS = l["scroll"]["px_per_s"] | 0.0f;
    if (lm.w <= 0 || lm.h <= 0 || lm.bytes == 0) return false;
    m.layers.push_back(lm);
  }
  return !m.layers.empty();
}

std::string serialize(const JsonDocument& doc) {
  std::string out;
  serializeJson(doc, out);
  return out;
}

}  // namespace

bool parse(const char* json, size_t len, Message& out) {
  JsonDocument doc;
  if (deserializeJson(doc, json, len)) return false;
  std::string type = doc["type"] | "";
  out = Message{};
  if (type == "hello.ok") {
    out.type = Type::HelloOk;
    out.deviceId = doc["device_id"] | "";
    out.serverTime = doc["server_time"] | static_cast<int64_t>(0);
  } else if (type == "auth.invalid") {
    out.type = Type::AuthInvalid;
  } else if (type == "pair.code") {
    out.type = Type::PairCode;
    out.code = doc["code"] | "";
    out.expiresAt = doc["expires_at"] | static_cast<int64_t>(0);
  } else if (type == "pair.ok") {
    out.type = Type::PairOk;
    out.deviceId = doc["device_id"] | "";
    out.token = doc["token"] | "";
  } else if (type == "config") {
    out.type = Type::Config;
    out.configVersion = doc["version"] | 0;
    out.doc.set(doc["doc"]);
  } else if (type == "screen.put") {
    out.type = Type::ScreenPut;
    if (!parseScreen(doc["screen"], out.screen)) return false;
  } else if (type == "screen.del") {
    out.type = Type::ScreenDel;
    out.id = doc["id"] | "";
  } else if (type == "playlist") {
    out.type = Type::Playlist;
    for (JsonVariantConst id : doc["ids"].as<JsonArrayConst>()) out.ids.push_back(id.as<std::string>());
  } else if (type == "cmd") {
    out.type = Type::Cmd;
    out.id = doc["id"] | "";
    out.name = doc["name"] | "";
    out.doc.set(doc["args"]);
  } else if (type == "log.live") {
    out.type = Type::LogLive;
    out.forS = doc["for_s"] | 0;
  } else {
    return false;
  }
  return true;
}

std::string hello(const std::string& hwId, const std::string& fw, const std::vector<std::string>& caps,
                  const std::string& rolledBackFrom) {
  JsonDocument doc;
  doc["type"] = "hello";
  doc["hw_id"] = hwId;
  doc["fw"] = fw;
  JsonArray c = doc["caps"].to<JsonArray>();
  for (const auto& cap : caps) c.add(cap);
  if (!rolledBackFrom.empty()) doc["rolled_back_from"] = rolledBackFrom;  // 008 R2.3
  return serialize(doc);
}

std::string otaProgress(const std::string& version, int pct) {
  JsonDocument doc;
  doc["type"] = "ota.progress";
  doc["version"] = version;
  doc["pct"] = pct < 0 ? 0 : pct > 100 ? 100 : pct;
  return serialize(doc);
}

std::string ack(const std::string& id, bool ok, const std::string& err) {
  JsonDocument doc;
  doc["type"] = "ack";
  doc["id"] = id;
  doc["ok"] = ok;
  if (!ok && !err.empty()) doc["err"] = err;
  return serialize(doc);
}

std::string status(const Status& s) {
  JsonDocument doc;
  doc["type"] = "status";
  doc["fw"] = s.fw;
  doc["uptime_s"] = s.uptimeS;
  if (!s.ssid.empty()) {
    doc["ssid"] = s.ssid;
    doc["rssi"] = s.rssi;
  }
  doc["heap_free"] = s.heapFree;
  doc["psram_free"] = s.psramFree;
  if (!s.resetReason.empty()) doc["reset_reason"] = s.resetReason;
  if (!s.screen.empty()) doc["screen"] = s.screen;
  return serialize(doc);
}

std::string liveLog(const std::vector<livelog::Entry>& entries, uint32_t dropped) {
  JsonDocument doc;
  doc["type"] = "log";
  doc["live"] = true;
  JsonArray list = doc["entries"].to<JsonArray>();
  for (const auto& e : entries) {
    JsonObject o = list.add<JsonObject>();
    o["t"] = e.t;
    o["lvl"] = std::string(1, e.lvl);  // copied: a char array would be kept by pointer
    o["msg"] = e.msg.size() > 500 ? e.msg.substr(0, 500) : e.msg;
  }
  doc["dropped"] = dropped;
  return serialize(doc);
}

}  // namespace protocol
