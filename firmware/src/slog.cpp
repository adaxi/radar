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
static std::mutex liveLock;
static livelog::Stream live;
static diag::Snapshot last;

static void print(const char* text) {
  uint32_t ms = millis();
  std::lock_guard<std::mutex> g(out);
  Serial.printf("[%5u.%03u] %s\n", static_cast<unsigned>(ms / 1000), static_cast<unsigned>(ms % 1000), text);
}

/** To the live log while the service asks for it (011 R2.2); device time, or ms since start before the clock is set. */
static void mirror(char lvl, const char* text) {
  int64_t up = millis();
  int64_t unix = nowMs();
  std::lock_guard<std::mutex> g(liveLock);
  live.add(up, unix > 0 ? unix : up, lvl, text);
}

static void line(char lvl, const char* text) {
  print(text);
  mirror(lvl, text);
}

static void vline(char lvl, const char* fmt, va_list ap) {
  char buf[200];
  vsnprintf(buf, sizeof buf, fmt, ap);
  line(lvl, buf);
}

void event(const char* fmt, ...) {
  va_list ap;
  va_start(ap, fmt);
  vline('i', fmt, ap);
  va_end(ap);
}

void warn(const char* fmt, ...) {
  va_list ap;
  va_start(ap, fmt);
  vline('w', fmt, ap);
  va_end(ap);
}

void error(const char* fmt, ...) {
  va_list ap;
  va_start(ap, fmt);
  vline('e', fmt, ap);
  va_end(ap);
}

void liveRequest(int forS) {
  std::lock_guard<std::mutex> g(liveLock);
  live.request(forS, millis());
}

bool liveTake(std::vector<livelog::Entry>& outLines, uint32_t& dropped) {
  std::lock_guard<std::mutex> g(liveLock);
  return live.take(outLines, dropped);  // after it stopped (R2.3), lines from its last moments still go out once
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
  char buf[200];
  snprintf(buf, sizeof buf, "memory %s: internal %u free (min %u, largest %u), psram %u free", what,
        static_cast<unsigned>(heap_caps_get_free_size(MALLOC_CAP_INTERNAL)),
        static_cast<unsigned>(heap_caps_get_minimum_free_size(MALLOC_CAP_INTERNAL)),
        static_cast<unsigned>(heap_caps_get_largest_free_block(MALLOC_CAP_INTERNAL)),
        static_cast<unsigned>(heap_caps_get_free_size(MALLOC_CAP_SPIRAM)));
  line('d', buf);
}

void poll() {
  diag::Snapshot now = take();
  for (const auto& l : diag::changes(last, now, SHOW_PASSWORD)) print(l.c_str());
  // The live log never gets the setup password, not even from the bench build (011 NFR2).
  for (const auto& l : diag::changes(last, now, false)) mirror('i', l.c_str());
  last = now;
}

}  // namespace slog
