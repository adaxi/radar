// radar firmware: wires the tested logic in lib/ to the board (arch §9).
//   display task (core 1) — panel.cpp      net task (core 0) — net.cpp, portal.cpp
//   health task (core 0)  — health.cpp     ota task (on demand) — updater.cpp
#include <Arduino.h>
#include <esp_mac.h>
#include <esp_task_wdt.h>
#include <mbedtls/platform.h>
#include <sys/time.h>

#include "app.h"
#include "health.h"
#include "net.h"
#include "panel.h"
#include "slog.h"
#include "storage.h"
#include "updater.h"

App app;

// The Arduino core marks a freshly installed firmware as good at boot unless this says
// otherwise, which would defeat the rollback (008 R2): `updater::checkImage` decides,
// once the service has answered or 10 minutes have passed. Found on the bench.
extern "C" bool verifyRollbackLater() { return true; }

int64_t nowMs() {
  timeval tv;
  gettimeofday(&tv, nullptr);
  if (tv.tv_sec < 1700000000) return 0;  // not set yet (before 2023-11)
  return static_cast<int64_t>(tv.tv_sec) * 1000 + tv.tv_usec / 1000;
}

std::string hwId() {
  uint8_t mac[6];
  esp_read_mac(mac, ESP_MAC_WIFI_STA);
  char buf[13];
  snprintf(buf, sizeof buf, "%02x%02x%02x%02x%02x%02x", mac[0], mac[1], mac[2], mac[3], mac[4], mac[5]);
  return buf;
}

// TLS buffers (2 × 16 KB per connection) go to PSRAM first: with them in internal RAM the
// wss:// link left 28 KB, too little for the update download's own TLS connection (arch §9).
static void* tlsCalloc(size_t n, size_t size) {
  return heap_caps_calloc_prefer(n, size, 2, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT, MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT);
}

void setup() {
  mbedtls_platform_set_calloc_free(tlsCalloc, heap_caps_free);
  Serial.begin(115200);
  // Allocations of 512 bytes and up (screens, JSON, strings) go to the 8 MB PSRAM, keeping
  // internal RAM for Wi-Fi, TLS (internal-only in this core) and task stacks. Found on the
  // bench: with the 4 KB default, internal RAM ran down to ~1 KB once screens arrived.
  heap_caps_malloc_extmem_enable(512);
  slog::memory("at start");
  // The crash check comes before the panel: a revert (008 R3.1) must also bring back the
  // previous panel timing, which the panel starts with (011 R1.4, R1.5). LittleFS mounts in
  // a few tens of ms, so the boot screen still shows well within 1 s (001 R1.3).
  storage::begin();
  bool forceSetup = health::atBoot();
  panel::begin(app.safeMode ? devconfig::Panel{} : devconfig::panelOf(storage::loadConfig()));  // boot screen (001 R1.3)
  slog::memory("after panel");
  updater::begin();

  // A hung task restarts the device after 30 s (001 NFR3).
  esp_task_wdt_config_t wdt = {.timeout_ms = 30000, .idle_core_mask = 0, .trigger_panic = true};
  if (esp_task_wdt_reconfigure(&wdt) != ESP_OK) esp_task_wdt_init(&wdt);

  Serial.printf("radar %s, hw %s, PSRAM %u bytes%s\n", FW_VERSION, hwId().c_str(), static_cast<unsigned>(ESP.getPsramSize()),
                app.safeMode ? ", SAFE MODE" : "");
  net::start(forceSetup);
  slog::memory("after net");
  panel::start();
  health::start();
}

void loop() { vTaskDelay(portMAX_DELAY); }
