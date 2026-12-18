#include "health.h"

#include <Arduino.h>
#include <esp_task_wdt.h>

#include <ctime>

#include "app.h"
#include "devconfig.h"
#include "net.h"
#include "ota.h"
#include "pins.h"
#include "slog.h"
#include "storage.h"
#include "triggers.h"
#include "updater.h"

namespace panel {
extern volatile bool hang;
}

namespace health {

bool atBoot() {
  // Only a panic or a watchdog is a crash (008 R3): power cuts, the reset button, USB
  // resets and planned restarts (updates, `reboot`) start the count over.
  esp_reset_reason_t why = esp_reset_reason();
  bool crashed = why == ESP_RST_PANIC || why == ESP_RST_INT_WDT || why == ESP_RST_TASK_WDT;
  ota::Crashes c = ota::onBoot(storage::counter("crashes"), storage::hasPendingConfig(), crashed);
  storage::setCounter("crashes", c.store);
  if (c.boot == ota::Boot::RevertConfig) {
    // Panel timing is part of the config (011 R1.5): say so when it goes back too.
    devconfig::Panel tried = devconfig::panelOf(storage::pendingConfig());
    devconfig::Panel back = devconfig::panelOf(storage::goodConfig());
    storage::markPendingBad();     // so the service re-sending it doesn't loop
    storage::dropPendingConfig();  // back to the last config that ran 5 minutes (008 R3.1)
    storage::setFlag("crash_cfg", false);
    app.bootNote = "config reverted after repeated crashes";
    if (!devconfig::same(tried, back)) app.bootNote += "; panel timing back to " + devconfig::describe(back);
  }
  app.safeMode = c.boot == ota::Boot::SafeMode;
  if (app.safeMode) app.bootNote = "safe mode: still crashing after the config was reverted";
  if (!app.bootNote.empty()) Serial.println(app.bootNote.c_str());
#ifdef RADAR_TEST_CRASH_KEY
  if (storage::flag("crash_sticky") && !app.safeMode) abort();  // keeps crashing until safe mode
#endif
  triggers::Burst b = triggers::onBoot(storage::counter("burst"), why == ESP_RST_POWERON);
  storage::setCounter("burst", b.store);
  return b.setup;
}

static void task(void*) {
  pinMode(pins::BOOT_BUTTON, INPUT_PULLUP);
  triggers::Hold hold;
  bool burstCleared = false, stable = false;
  int64_t nextSecond = 0, nextLog = 0, nextMemory = 10000;
  esp_task_wdt_add(nullptr);
  for (;;) {
    esp_task_wdt_reset();
    int64_t t = millis();

    // BOOT held 5 s → setup mode, with a countdown from 2 s (005 R3.5).
    triggers::Press p = triggers::sample(hold, digitalRead(pins::BOOT_BUTTON) == LOW, t);
    hold = p.hold;
    {
      std::lock_guard<std::mutex> g(app.lock);
      app.countdown = p.countdown;
    }
    if (p.setup) net::requestSetup(wifi::Reason::BootButton);
    if (t >= nextLog) {
      nextLog = t + 100;
      slog::poll();  // 005 R7.1
    }

    if (!burstCleared && triggers::burstOver(t)) {
      storage::setCounter("burst", 0);
      burstCleared = true;
    }
    if (!stable && ota::stable(t)) {
      storage::setCounter("crashes", 0);  // ran 5 minutes: not a crash loop
      storage::promoteConfig();           // and this config is good (008 R3.1)
      slog::event("ran 5 minutes: crash counter cleared, config marked good");
      stable = true;
    }

    if (t >= nextMemory) {
      nextMemory = t + 60000;
      slog::memory("now");
    }
    if (t >= nextSecond) {
      nextSecond = t + 1000;
      updater::checkImage(net::serviceAnswered(), t);  // 008 R2.2, R2.3
      int64_t unix = nowMs();
      int minute = -1;
      if (unix > 0) {
        time_t s = unix / 1000;
        tm local;
        localtime_r(&s, &local);
        minute = local.tm_hour * 60 + local.tm_min;
      }
      updater::tick(minute);  // 008 R1.6
    }

#if defined(RADAR_TEST_HANG) || defined(RADAR_TEST_CRASH_KEY)
    // Bench test build only (firmware/test/manual/): serial commands.
    if (Serial.available()) {
      String cmd = Serial.readStringUntil('\n');
      cmd.trim();
#ifdef RADAR_TEST_HANG
      if (cmd == "hang") panel::hang = true;  // display.md: the watchdog must restart it
#endif
#ifdef RADAR_TEST_CRASH_KEY
      if (cmd == "crashcfg") storage::setFlag("crash_cfg", true);  // updates.md §3: next config crashes
      if (cmd == "crashall") {                                    // updates.md §3: crash every boot
        storage::setFlag("crash_sticky", true);
        ESP.restart();
      }
#endif
    }
#endif
    delay(50);
  }
}

void start() { xTaskCreatePinnedToCore(task, "health", 4096, nullptr, 1, nullptr, 0); }

}  // namespace health
