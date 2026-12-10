#include "slog.h"

#include <Arduino.h>
#include <WiFi.h>

#include <cstdarg>
#include <mutex>

#include "app.h"
#include "diag.h"

namespace slog {

#ifdef RADAR_LOG_SETUP_PASSWORD
static constexpr bool SHOW_PASSWORD = true;  // bench test build only (R7.4)
#else
static constexpr bool SHOW_PASSWORD = false;
#endif

static std::mutex out;
static diag::Snapshot last;

static void line(const char* text) {
  uint32_t ms = millis();
  std::lock_guard<std::mutex> g(out);
  Serial.printf("[%5u.%03u] %s\n", static_cast<unsigned>(ms / 1000), static_cast<unsigned>(ms % 1000), text);
}

void event(const char* fmt, ...) {
  char buf[200];
  va_list ap;
  va_start(ap, fmt);
  vsnprintf(buf, sizeof buf, fmt, ap);
  va_end(ap);
  line(buf);
}

static const char* reasonText(wifi::Reason r) {
  switch (r) {
    case wifi::Reason::NoNetwork: return "no network";
    case wifi::Reason::PowerCycles: return "power cycled 3 times";
    case wifi::Reason::BootButton: return "boot button";
    case wifi::Reason::Remote: return "service command";
    default: return "";
  }
}

static diag::Snapshot take() {
  diag::Snapshot s;
  if (WiFi.status() == WL_CONNECTED) s.network = std::string(WiFi.SSID().c_str()) + " " + WiFi.localIP().toString().c_str();
  std::lock_guard<std::mutex> g(app.lock);
  switch (app.wifi.mode) {
    case wifi::Mode::Connecting: s.wifi = "connecting"; break;
    case wifi::Mode::Online: s.wifi = "online"; break;
    case wifi::Mode::Setup: s.wifi = std::string("setup (") + reasonText(app.wifi.reason) + ")"; break;
  }
  switch (app.setupView) {
    case SetupView::None: break;
    case SetupView::Wifi: s.setup = "waiting for a phone"; break;
    case SetupView::Joining: s.setup = "joining " + app.joinSsid; break;
    case SetupView::WrongPassword: s.setup = "wrong password for " + app.joinSsid; break;
    case SetupView::Failed: s.setup = "could not join " + app.joinSsid; break;
    case SetupView::Done: s.setup = "done, showing the settings link"; break;
  }
  if (app.wifi.mode == wifi::Mode::Setup || app.setupView != SetupView::None) {
    s.apName = app.apName;
    s.apPassword = app.apPassword;
  }
  switch (app.link) {
    case Link::Connecting: s.link = "connecting"; break;
    case Link::Pairing: s.link = "pairing"; break;
    case Link::Online: s.link = "online"; break;
    case Link::Offline: s.link = "offline"; break;
  }
  s.pairCode = app.pairCode;
  s.deviceId = app.deviceId;
  switch (app.offline) {
    case display::Offline::None: break;
    case display::Offline::Service: s.offline = "service unreachable (amber)"; break;
    case display::Offline::Internet: s.offline = "no internet (red)"; break;
  }
  s.screen = app.safeMode ? "safe mode" : app.rotation.current;
  s.countdown = app.countdown;
  if (app.updatingPct >= 0) {
    s.updating = app.updatingVersion;
    s.updatePct = app.updatingPct;
  }
  return s;
}

void memory(const char* what) {
  event("memory %s: internal %u free (min %u, largest %u), psram %u free", what,
        static_cast<unsigned>(heap_caps_get_free_size(MALLOC_CAP_INTERNAL)),
        static_cast<unsigned>(heap_caps_get_minimum_free_size(MALLOC_CAP_INTERNAL)),
        static_cast<unsigned>(heap_caps_get_largest_free_block(MALLOC_CAP_INTERNAL)),
        static_cast<unsigned>(heap_caps_get_free_size(MALLOC_CAP_SPIRAM)));
}

void poll() {
  diag::Snapshot now = take();
  for (const auto& l : diag::changes(last, now, SHOW_PASSWORD)) line(l.c_str());
  last = now;
}

}  // namespace slog
