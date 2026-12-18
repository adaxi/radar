#include "panel.h"

#include <Arduino.h>
#include <ESP32-HUB75-MatrixPanel-I2S-DMA.h>
#include <esp_task_wdt.h>

#include <ctime>

#include "app.h"
#include "canvas.h"
#include "device_screens.h"
#include "pins.h"
#include "slog.h"

#ifndef FW_VERSION
#define FW_VERSION "0.0.0"
#endif

namespace panel {

static MatrixPanel_I2S_DMA* matrix = nullptr;
static devconfig::Panel running;  // the timing `matrix` was started with (011 R1)
// Three 16 KB frames: in PSRAM, since internal RAM is what Wi-Fi, TLS and task stacks
// need (bench: 11 KB internal left with them in .bss). Allocated in begin().
static ui::Canvas *next, *prev, *shown;
static std::string prevKey;
static int64_t slideStart = -100000;
static int lastDriver = -1;
volatile bool hang = false;  // RADAR_TEST_HANG (firmware/test/manual/display.md)

static ui::Canvas* psramCanvas() {
  void* p = heap_caps_malloc(sizeof(ui::Canvas), MALLOC_CAP_SPIRAM);
  return p ? new (p) ui::Canvas() : new ui::Canvas();  // no PSRAM: internal, as before
}

static HUB75_I2S_CFG::clk_speed speedOf(int mhz) {
  switch (mhz) {
    case 10: return HUB75_I2S_CFG::HZ_10M;
    case 16: return HUB75_I2S_CFG::HZ_16M;
    case 20: return HUB75_I2S_CFG::HZ_20M;
    default: return HUB75_I2S_CFG::HZ_8M;  // the default: 10 MHz corrupted the far half once warm (001 design)
  }
}

/** Builds and starts the driver with `p` (011 R1.1); false if it can't start (DMA memory). */
static bool startDriver(const devconfig::Panel& p) {
  HUB75_I2S_CFG::i2s_pins gpio = {pins::R1, pins::G1, pins::B1, pins::R2, pins::G2,  pins::B2, pins::A,
                                  pins::B,  pins::C,  pins::D,  pins::E,  pins::LAT, pins::OE, pins::CLK};
  // latch_blanking 0 = the driver picks its own for the speed (devconfig::effectiveLatch).
  HUB75_I2S_CFG cfg(::panel::WIDTH, ::panel::HEIGHT, 1, gpio, HUB75_I2S_CFG::SHIFTREG, HUB75_I2S_CFG::TYPE138, true, speedOf(p.clockMhz),
                    static_cast<uint8_t>(p.latchBlanking), p.clockInverted);
  matrix = new MatrixPanel_I2S_DMA(cfg);
  if (!matrix->begin()) {
    delete matrix;
    matrix = nullptr;
    return false;
  }
  running = p;
  return true;
}

/** Stops the running driver and starts one with `p`; the panel is dark meanwhile (011 R1.3, ≤ 2 s). */
static void restartDriver(const devconfig::Panel& p) {
  int64_t t0 = millis();
  if (matrix) {
    matrix->stopDMAoutput();
    delete matrix;
    matrix = nullptr;
  }
  if (startDriver(p)) {
    slog::event("panel timing: %s (dark %d ms)", devconfig::describe(p).c_str(), static_cast<int>(millis() - t0));
  } else if (startDriver(devconfig::Panel{})) {
    slog::error("panel timing %s didn't start, back to %s", devconfig::describe(p).c_str(), devconfig::describe(running).c_str());
    running = p;  // don't retry the same values every frame; a new config tries again
  } else {
    slog::error("panel driver didn't start");
    running = p;
  }
  lastDriver = -1;  // brightness is set again on the new driver
}

void begin(const devconfig::Panel& timing) {
  next = psramCanvas();
  prev = psramCanvas();
  shown = psramCanvas();
  bool ok = startDriver(timing) || startDriver(devconfig::Panel{});
  running = timing;  // even if it fell back: retried only when a new config changes it
  if (!ok) return;   // the service link doesn't need the panel (011 NFR3)
  slog::event("panel timing: %s", devconfig::describe(running).c_str());
  matrix->setBrightness8(96);
  devscreens::boot(*next, FW_VERSION);  // drawn before Wi-Fi starts (001 R1.3)
  matrix->drawRGBBitmap(0, 0, next->px, ui::W, ui::H);
  matrix->flipDMABuffer();
  *shown = *next;
  prevKey = "boot";
}

static std::string clockText(int64_t unixMs) {
  if (unixMs <= 0) return "radar";
  time_t s = unixMs / 1000;
  tm local;
  localtime_r(&s, &local);
  char buf[8];
  strftime(buf, sizeof buf, "%H:%M", &local);
  return buf;
}

/** Draws this moment's frame into `next`; returns its key (a new key = slide) and the screen's power cap. */
static std::string compose(int64_t t, int64_t unix, int minute, int& maxPct, bool& blank) {
  std::lock_guard<std::mutex> g(app.lock);
  maxPct = 100;
  blank = false;
  if (app.safeMode) return devscreens::safeMode(*next), "safe";  // 008 R3.2
  if (t < app.patternUntil) return devscreens::pattern(*next), "pattern";
  if (app.updatingPct >= 0) return devscreens::updating(*next, app.updatingVersion, app.updatingPct), "updating";
  if (app.countdown > 0) return devscreens::bootCountdown(*next, app.countdown), "countdown";
  if (app.wifi.mode == wifi::Mode::Setup || (app.setupView == SetupView::Done && t < app.linkQrUntil)) {
    switch (app.setupView) {
      case SetupView::Joining: return devscreens::setupJoin(*next, devscreens::Join::Trying, app.joinSsid), "setup-joining";
      case SetupView::WrongPassword: return devscreens::setupJoin(*next, devscreens::Join::WrongPassword, app.joinSsid), "setup-wrong";
      case SetupView::Failed: return devscreens::setupJoin(*next, devscreens::Join::Failed, app.joinSsid), "setup-failed";
      case SetupView::Done: return devscreens::setupDone(*next, app.linkQr), "setup-done";
      default: return devscreens::setupWifi(*next, app.setupQr, app.apName, app.apPassword), "setup";
    }
  }
  if (app.link == Link::Pairing && !app.pairCode.empty()) return devscreens::pairing(*next, app.pairCode), "pair:" + app.pairCode;
  if (app.deviceId.empty() && app.store.size() == 0) return devscreens::status(*next, "radar", "connecting..."), "connecting";

  // The rotation (001 R2, R3) runs on Unix time so screen expiry works; before the clock
  // is set it runs on uptime and nothing expires.
  int64_t now = unix > 0 ? unix : t;
  bool nightOff = display::isNight(app.config.night, minute) && app.config.night.off;
  if (unix > 0) app.store.purgeExpired(unix);
  auto screens = app.store.forRotation();
  if (!app.showNow.empty()) {  // `show_screen` (007 R6.1)
    for (const auto& s : screens)
      if (s.id == app.showNow) app.rotation = rotation::showNow(app.rotation, s, now);
    app.showNow.clear();
  }
  rotation::Config cfg;
  cfg.flightPriority = app.config.flightPriority;
  cfg.displayOff = nightOff;  // events are dropped at night (006 R6.4)
  app.rotation = rotation::tick(app.rotation, now, screens, app.store.playlist(), cfg);
  if (nightOff) {
    blank = true;  // 001 R5.3
    return "off";
  }
  const screens::Stored* s = app.rotation.hasCurrent ? app.store.get(app.rotation.current) : nullptr;
  if (!s) {
    devscreens::status(*next, clockText(unix), app.link == Link::Online ? "no screens yet" : "offline");  // 001 R2.4
    return "status";
  }
  screens::compose(*s, now - app.rotation.shownAt, rotation::isStale(s->meta.rot, now), next->px);
  maxPct = s->meta.maxBrightness;  // 001 NFR1
  return "s:" + s->meta.rot.id;
}

static void task(void*) {
  esp_task_wdt_add(nullptr);
  for (;;) {
    if (!hang) esp_task_wdt_reset();
    int64_t t = millis();
    int64_t unix = nowMs();
    int minute = -1;
    if (unix > 0) {
      time_t s = unix / 1000;
      tm local;
      localtime_r(&s, &local);
      minute = local.tm_hour * 60 + local.tm_min;
    }
    devconfig::Panel want;
    {
      std::lock_guard<std::mutex> g(app.lock);
      if (!app.safeMode) want = app.config.panel;  // safe mode: always the defaults (011 NFR3)
    }
    if (!devconfig::same(want, running)) restartDriver(want);  // 011 R1.3
    if (!matrix) {
      delay(100);
      continue;
    }
    int maxPct;
    bool blank;
    std::string key = compose(t, unix, minute, maxPct, blank);
    if (key != prevKey) {
      *prev = *shown;
      prevKey = key;
      slideStart = t;
    }
    display::slide(prev->px, next->px, t - slideStart, shown->px);  // 001 R4.1

    display::Level level{true, 0};
    display::Offline offline;
    {
      std::lock_guard<std::mutex> g(app.lock);
      offline = app.offline;
      if (!blank) level = display::level(app.config.brightness, app.config.night, minute < 0 ? 12 * 60 : minute, maxPct);
    }
    display::offlineDot(shown->px, offline);  // 005 R5.4
    if (level.off) {
      matrix->clearScreen();
    } else {
      if (level.driver != lastDriver) matrix->setBrightness8(level.driver);
      lastDriver = level.driver;
      matrix->drawRGBBitmap(0, 0, shown->px, ui::W, ui::H);
    }
    matrix->flipDMABuffer();
    while (hang) delay(1000);  // the watchdog must restart the device (001 NFR3)
    delay(16);  // ~50 fps including drawing
  }
}

void start() { xTaskCreatePinnedToCore(task, "display", 8192, nullptr, 3, nullptr, 1); }

}  // namespace panel
