#pragma once

// Device ↔ service messages (arch §6), as plain structs. JSON text frames are parsed
// with ArduinoJson; a `screen.put` is followed by one binary frame holding every layer's
// compressed bytes back to back. Pure logic: runs in the native tests too.

#include <ArduinoJson.h>

#include <cstdint>
#include <string>
#include <vector>

#include "livelog.h"
#include "rotation.h"

namespace protocol {

struct LayerMeta {
  int x = 0, y = 0, w = 0, h = 0;
  size_t bytes = 0;
  float scrollPxPerS = 0;  // 0 = static
};

struct ScreenMeta {
  rotation::Screen rot;  // id, class, duration, expiry, …
  std::vector<LayerMeta> layers;
  int maxBrightness = 100;  // per-screen power cap (001 NFR1), percent
};

enum class Type {
  Unknown,
  HelloOk,
  AuthInvalid,
  PairCode,
  PairOk,
  Config,
  ScreenPut,
  ScreenDel,
  Playlist,
  Cmd,
  LogLive,  // `log.live {for_s}` (011 R2.2)
};

struct Message {
  Type type = Type::Unknown;
  std::string deviceId, code, token, id, name;
  int64_t serverTime = 0, expiresAt = 0;
  int configVersion = 0;
  int forS = 0;  // log.live
  ScreenMeta screen;
  std::vector<std::string> ids;
  JsonDocument doc;  // config document or command args, kept as JSON
};

/** Parses one service → device text frame. False for malformed JSON or unknown types. */
bool parse(const char* json, size_t len, Message& out);

// Device → service messages.
std::string hello(const std::string& hwId, const std::string& fw, const std::vector<std::string>& caps,
                  const std::string& rolledBackFrom = "");
/** Firmware download/install progress (008 R1.5). */
std::string otaProgress(const std::string& version, int pct);
std::string ack(const std::string& id, bool ok, const std::string& err = "");

struct Status {
  std::string fw, ssid, resetReason, screen;
  uint32_t uptimeS = 0;
  int rssi = 0;
  uint32_t heapFree = 0, psramFree = 0;
};
std::string status(const Status& s);

/** Live log lines (011 R2.2): `{type:"log", live:true, entries:[{t,lvl,msg}], dropped}`. */
std::string liveLog(const std::vector<livelog::Entry>& entries, uint32_t dropped);

}  // namespace protocol
