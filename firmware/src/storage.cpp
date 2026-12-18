#include "storage.h"

#include <ArduinoJson.h>
#include <LittleFS.h>
#include <Preferences.h>

#include "app.h"

namespace storage {

static Preferences prefs;

void begin() {
  // The partition is named "littlefs" in partitions.csv; LittleFS looks for "spiffs" by default.
  if (!LittleFS.begin(true, "/littlefs", 10, "littlefs")) Serial.println("LittleFS mount failed");
  LittleFS.mkdir("/screens");
  // NVS corrupted → erase our namespace and start over; the device pairs again (005 design).
  if (!prefs.begin("radar", false)) {
    prefs.clear();
    prefs.begin("radar", false);
  }
}

std::string token() { return prefs.getString("token", "").c_str(); }
void setToken(const std::string& t) { prefs.putString("token", t.c_str()); }
std::string serviceUrl() { return prefs.getString("url", RADAR_SERVICE_URL).c_str(); }

std::vector<wifi::Saved> networks() {
  std::vector<wifi::Saved> out;
  JsonDocument doc;
  if (deserializeJson(doc, prefs.getString("wifi", "[]").c_str())) return out;
  for (JsonVariantConst n : doc.as<JsonArrayConst>()) {
    wifi::Saved s;
    s.ssid = n["s"] | "";
    s.psk = n["p"] | "";
    s.lastOk = n["t"] | static_cast<int64_t>(0);
    s.fromService = n["f"] | false;
    if (!s.ssid.empty()) out.push_back(s);
  }
  return out;
}

void setNetworks(const std::vector<wifi::Saved>& list) {
  JsonDocument doc;
  for (const auto& s : list) {
    JsonObject n = doc.add<JsonObject>();
    n["s"] = s.ssid;
    n["p"] = s.psk;
    n["t"] = s.lastOk;
    n["f"] = s.fromService;
  }
  std::string out;
  serializeJson(doc, out);
  prefs.putString("wifi", out.c_str());
}

uint8_t counter(const char* key) { return prefs.getUChar(key, 0); }
void setCounter(const char* key, uint8_t v) { prefs.putUChar(key, v); }
bool flag(const char* key) { return prefs.getBool(key, false); }
void setFlag(const char* key, bool on) { prefs.putBool(key, on); }
std::string text(const char* key) { return prefs.getString(key, "").c_str(); }
void setText(const char* key, const std::string& v) { prefs.putString(key, v.c_str()); }

static std::string readFile(const char* path) {
  File f = LittleFS.open(path, "r");
  if (!f) return "";
  std::string s;
  s.resize(f.size());
  f.read(reinterpret_cast<uint8_t*>(&s[0]), s.size());
  return s;
}

static void writeFile(const char* path, const uint8_t* data, size_t len) {
  // Write then rename, so a power cut never leaves a half-written file.
  std::string tmp = std::string(path) + ".tmp";
  File f = LittleFS.open(tmp.c_str(), "w");
  if (!f) return;
  f.write(data, len);
  f.close();
  LittleFS.remove(path);
  LittleFS.rename(tmp.c_str(), path);
}

void saveConfig(const std::string& json) { writeFile("/config.pending", reinterpret_cast<const uint8_t*>(json.data()), json.size()); }
bool hasPendingConfig() { return LittleFS.exists("/config.pending"); }
void promoteConfig() {
  if (!hasPendingConfig()) return;
  LittleFS.remove("/config.good");
  LittleFS.rename("/config.pending", "/config.good");
}
void dropPendingConfig() { LittleFS.remove("/config.pending"); }
std::string pendingConfig() { return readFile("/config.pending"); }
std::string goodConfig() { return readFile("/config.good"); }
std::string loadConfig() {
  std::string s = readFile("/config.pending");
  return s.empty() ? readFile("/config.good") : s;
}

static uint32_t fnv1a(const std::string& s) {
  uint32_t h = 2166136261u;
  for (char c : s) h = (h ^ static_cast<uint8_t>(c)) * 16777619u;
  return h;
}

static std::string hex(uint32_t h) {
  char buf[9];
  snprintf(buf, sizeof buf, "%08x", static_cast<unsigned>(h));
  return buf;
}

void markPendingBad() {
  std::string s = readFile("/config.pending");
  if (!s.empty()) setText("bad_cfg", hex(fnv1a(s)) + ":" + std::to_string(s.size()));
}

bool isBadConfig(const std::string& json) { return text("bad_cfg") == hex(fnv1a(json)) + ":" + std::to_string(json.size()); }

/** Screen ids contain ':' and '/', so files are named by a hash of the id. */
static std::string screenPath(const std::string& id, const char* ext) {
  uint32_t h = fnv1a(id);
  char buf[32];
  snprintf(buf, sizeof buf, "/screens/%08x.%s", static_cast<unsigned>(h), ext);
  return buf;
}

void saveScreen(const std::string& id, const std::string& meta, const uint8_t* bin, size_t len) {
  writeFile(screenPath(id, "bin").c_str(), bin, len);
  writeFile(screenPath(id, "json").c_str(), reinterpret_cast<const uint8_t*>(meta.data()), meta.size());
}

void deleteScreen(const std::string& id) {
  LittleFS.remove(screenPath(id, "json").c_str());
  LittleFS.remove(screenPath(id, "bin").c_str());
}

void savePlaylist(const std::string& json) { writeFile("/playlist", reinterpret_cast<const uint8_t*>(json.data()), json.size()); }

void loadScreens(const std::function<void(const std::string&, const std::vector<uint8_t>&)>& each, std::string& playlistJson) {
  playlistJson = readFile("/playlist");
  File dir = LittleFS.open("/screens");
  for (File f = dir.openNextFile(); f; f = dir.openNextFile()) {
    std::string name = f.name();
    f.close();
    if (name.size() < 5 || name.compare(name.size() - 5, 5, ".json") != 0) continue;
    std::string base = "/screens/" + name.substr(0, name.size() - 5);
    std::string meta = readFile((base + ".json").c_str());
    std::string bin = readFile((base + ".bin").c_str());
    each(meta, std::vector<uint8_t>(bin.begin(), bin.end()));
  }
}

}  // namespace storage
