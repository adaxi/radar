#pragma once

// What survives a power cut (005 R2.1, R5.1; 008 R3): small values in NVS, the last
// config and every screen in LittleFS, loaded at boot before the network is up.

#include <cstdint>
#include <functional>
#include <string>
#include <vector>

#include "wifi.h"

namespace storage {

void begin();  // mounts LittleFS (formats it if needed) and opens NVS

std::string token();
void setToken(const std::string& t);
std::string serviceUrl();  // NVS override, else RADAR_SERVICE_URL

std::vector<wifi::Saved> networks();
void setNetworks(const std::vector<wifi::Saved>& n);

uint8_t counter(const char* key);  // "burst", "crashes"
void setCounter(const char* key, uint8_t v);
bool flag(const char* key);
std::string text(const char* key);
void setText(const char* key, const std::string& v);
void setFlag(const char* key, bool on);

// Configuration (008 R3): a new one is "pending" until it has run 5 minutes.
void saveConfig(const std::string& json);  // → pending
bool hasPendingConfig();
void promoteConfig();                     // pending → good
void dropPendingConfig();                 // revert to good
std::string loadConfig();                 // pending if any, else good, else ""
std::string pendingConfig();              // just the pending one, or ""
std::string goodConfig();                 // just the good one, or ""
// The config reverted from (008 R3.1) is remembered, so the service re-sending it on
// every connect doesn't start the crash loop again. Only the latest one.
void markPendingBad();                    // call before dropPendingConfig()
bool isBadConfig(const std::string& json);

// Screens: the `screen.put` text frame and its binary frame, by screen id.
void saveScreen(const std::string& id, const std::string& meta, const uint8_t* bin, size_t len);
void deleteScreen(const std::string& id);
void savePlaylist(const std::string& json);
void loadScreens(const std::function<void(const std::string& meta, const std::vector<uint8_t>& bin)>& each,
                 std::string& playlistJson);

}  // namespace storage
