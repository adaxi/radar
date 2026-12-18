#include "net.h"

#include <Arduino.h>
#include <WiFi.h>
#include <esp_crt_bundle.h>
#include <esp_mac.h>
#include <esp_task_wdt.h>
#include <esp_transport.h>
#include <esp_transport_ssl.h>
#include <esp_transport_tcp.h>
#include <esp_transport_ws.h>
#include <sys/time.h>

#include <atomic>
#include <deque>

#include "app.h"
#include "portal.h"
#include "protocol.h"
#include "slog.h"
#include "storage.h"
#include "updater.h"

#ifndef FW_VERSION
#define FW_VERSION "0.0.0"
#endif

namespace net {

static std::mutex outLock;
static std::deque<std::string> outbox;
static std::atomic<int> setupRequest{0};  // wifi::Reason as int, 0 = none
static std::atomic<bool> answered{false};

// ---- Service URL ----

struct Url {
  bool secure = true;
  std::string host;
  int port = 443;
  std::string base;  // https://host[:port], for links shown to people
};

static Url parseUrl(const std::string& u) {
  Url out;
  std::string rest = u;
  if (rest.rfind("ws://", 0) == 0 || rest.rfind("http://", 0) == 0) {
    out.secure = false;
    out.port = 80;
  }
  size_t scheme = rest.find("://");
  if (scheme != std::string::npos) rest = rest.substr(scheme + 3);
  rest = rest.substr(0, rest.find('/'));
  size_t colon = rest.find(':');
  out.host = rest.substr(0, colon);
  if (colon != std::string::npos) out.port = atoi(rest.c_str() + colon + 1);
  out.base = std::string(out.secure ? "https://" : "http://") + rest;
  return out;
}

// ---- WebSocket link (arch §6) ----

class Socket {
 public:
  bool open(const Url& url, const std::string& token) {
    close();
    esp_transport_handle_t base = url.secure ? esp_transport_ssl_init() : esp_transport_tcp_init();
    if (url.secure) esp_transport_ssl_crt_bundle_attach(base, esp_crt_bundle_attach);
    ws_ = esp_transport_ws_init(base);
    base_ = base;
    esp_transport_ws_set_path(ws_, "/device/ws");
    if (!token.empty()) {
      headers_ = "Authorization: Bearer " + token + "\r\n";
      esp_transport_ws_set_headers(ws_, headers_.c_str());
    }
    if (esp_transport_connect(ws_, url.host.c_str(), url.port, 10000) < 0) {
      close();
      return false;
    }
    return true;
  }

  void close() {
    if (ws_) {
      esp_transport_close(ws_);
      esp_transport_destroy(ws_);  // also destroys the parent transport
    }
    ws_ = nullptr;
    base_ = nullptr;
  }

  bool isOpen() const { return ws_ != nullptr; }

  bool sendText(const std::string& s) {
    if (!ws_) return false;
    int op = WS_TRANSPORT_OPCODES_TEXT | WS_TRANSPORT_OPCODES_FIN;
    return esp_transport_ws_send_raw(ws_, static_cast<ws_transport_opcodes_t>(op), s.data(), s.size(), 5000) >= 0;
  }

  /**
   * Reads one whole frame if one is waiting. Returns 1 with `opcode`/`data`, 0 when
   * nothing arrived, -1 when the connection is gone.
   */
  int read(int& opcode, std::string& data) {
    char buf[1024];
    int n = esp_transport_read(ws_, buf, sizeof buf, 10);
    if (n < 0) return -1;
    opcode = esp_transport_ws_get_read_opcode(ws_);
    if (n == 0 && opcode == WS_TRANSPORT_OPCODES_NONE) return 0;
    int total = esp_transport_ws_get_read_payload_len(ws_);
    data.assign(buf, n);
    while (static_cast<int>(data.size()) < total) {  // screen data spans many reads
      n = esp_transport_read(ws_, buf, std::min<int>(sizeof buf, total - data.size()), 5000);
      if (n <= 0) return -1;
      data.append(buf, n);
    }
    if (opcode == WS_TRANSPORT_OPCODES_PING) {
      esp_transport_ws_send_raw(ws_, static_cast<ws_transport_opcodes_t>(WS_TRANSPORT_OPCODES_PONG | WS_TRANSPORT_OPCODES_FIN),
                                data.data(), data.size(), 1000);
      return 0;
    }
    if (opcode == WS_TRANSPORT_OPCODES_CLOSE) return -1;
    return 1;
  }

 private:
  esp_transport_handle_t ws_ = nullptr, base_ = nullptr;
  std::string headers_;
};

static Socket sock;

// ---- Helpers ----

void send(const std::string& json) {
  std::lock_guard<std::mutex> g(outLock);
  if (outbox.size() < 32) outbox.push_back(json);
}

void requestSetup(wifi::Reason why) { setupRequest = static_cast<int>(why); }
bool serviceAnswered() { return answered; }

static const char* resetReason() {
  switch (esp_reset_reason()) {
    case ESP_RST_POWERON: return "power_on";
    case ESP_RST_SW: return "software";
    case ESP_RST_PANIC: return "panic";
    case ESP_RST_INT_WDT: return "int_wdt";
    case ESP_RST_TASK_WDT: return "task_wdt";
    case ESP_RST_WDT: return "wdt";
    case ESP_RST_BROWNOUT: return "brownout";
    case ESP_RST_DEEPSLEEP: return "deep_sleep";
    default: return "other";
  }
}

static void sendStatus() {
  protocol::Status s;
  s.fw = FW_VERSION;
  s.uptimeS = millis() / 1000;
  if (WiFi.status() == WL_CONNECTED) {
    s.ssid = WiFi.SSID().c_str();
    s.rssi = WiFi.RSSI();
  }
  s.heapFree = ESP.getMinFreeHeap();  // low-water mark: what the soak test watches (001/T7)
  s.psramFree = ESP.getFreePsram();
  s.resetReason = resetReason();
  {
    std::lock_guard<std::mutex> g(app.lock);
    s.screen = app.rotation.current;
  }
  send(protocol::status(s));
}

static void setClockIfUnset(int64_t unixMs) {
  if (unixMs <= 0 || nowMs() > 0) return;  // NTP wins; the service's time is the fallback (005 R6.1)
  timeval tv{static_cast<time_t>(unixMs / 1000), static_cast<suseconds_t>((unixMs % 1000) * 1000)};
  settimeofday(&tv, nullptr);
}

void applyConfig(const std::string& json, bool fromService) {
  JsonDocument doc;
  if (deserializeJson(doc, json)) return;
  devconfig::Config cfg;
  if (!devconfig::parse(doc.as<JsonVariantConst>(), cfg)) return;
  if (fromService) {
    if (storage::isBadConfig(json)) {  // crashed the device before: stay on the good one (008 R3.1)
      slog::warn("config ignored: it crashed the device before");
      return;
    }
    // Only a different config is pending; the service re-sends the same one on every connect.
    if (json != storage::loadConfig()) storage::saveConfig(json);  // pending until 5 minutes up
  }
  slog::event("config %s (%u bytes)", fromService ? "received" : "restored from flash", static_cast<unsigned>(json.size()));

  auto saved = storage::networks();
  wifi::merge(saved, cfg.wifi);  // 005 R2.3
  storage::setNetworks(saved);
  setenv("TZ", cfg.tzPosix.c_str(), 1);  // 005 R6.2
  tzset();
  {
    std::lock_guard<std::mutex> g(app.lock);
    app.config = cfg;
  }
#ifdef RADAR_TEST_CRASH_KEY
  // firmware/test/manual/updates.md §3: `crashcfg` makes any new config crash the device.
  if (storage::flag("crash_cfg") && storage::hasPendingConfig()) abort();
#endif
}

static void handleCommand(const protocol::Message& m) {
  const std::string& name = m.name;
  slog::event("command: %s", name.c_str());
  if (name == "reboot") {
    send(protocol::ack(m.id, true));
    delay(500);
    ESP.restart();
  } else if (name == "test_pattern") {
    std::lock_guard<std::mutex> g(app.lock);
    app.patternUntil = millis() + 10000;
  } else if (name == "show_screen") {
    std::lock_guard<std::mutex> g(app.lock);
    app.showNow = m.doc["screen"] | "";
  } else if (name == "setup_mode") {
    requestSetup(wifi::Reason::Remote);
  } else if (name == "status_now") {
    sendStatus();
  } else if (name == "ota") {
    updater::offer(m.id, m.doc.as<JsonVariantConst>());
    return;  // the updater acks when it's done or has failed
  } else {
    slog::warn("unknown command %s", name.c_str());
    send(protocol::ack(m.id, false, "unknown command"));
    return;
  }
  send(protocol::ack(m.id, true));
}

static protocol::ScreenMeta pendingMeta;
static std::string pendingText;
static bool awaitingBinary = false;

static void handleText(const std::string& text) {
  protocol::Message m;
  if (!protocol::parse(text.data(), text.size(), m)) return;
  switch (m.type) {
    case protocol::Type::HelloOk: {
      answered = true;
      setClockIfUnset(m.serverTime);
      std::lock_guard<std::mutex> g(app.lock);
      if (!app.bootNote.empty()) {  // e.g. "config reverted after 3 crashes" (008 R3.1)
        JsonDocument log;
        log["type"] = "log";
        JsonObject e = log["entries"].to<JsonArray>().add<JsonObject>();
        e["t"] = nowMs();
        e["lvl"] = "w";
        e["msg"] = app.bootNote;
        std::string out;
        serializeJson(log, out);
        send(out);
        app.bootNote.clear();
      }
      app.deviceId = m.deviceId;
      app.link = Link::Online;
      app.pairCode.clear();
      break;
    }
    case protocol::Type::AuthInvalid:  // revoked (007 R3.6): forget the token, pair again
      slog::warn("service: token rejected, pairing again");
      storage::setToken("");
      sock.close();
      break;
    case protocol::Type::PairCode: {
      std::lock_guard<std::mutex> g(app.lock);
      app.pairCode = m.code;
      app.link = Link::Pairing;
      break;
    }
    case protocol::Type::PairOk: {
      storage::setToken(m.token);
      std::lock_guard<std::mutex> g(app.lock);
      app.deviceId = m.deviceId;
      app.pairCode.clear();
      app.link = Link::Online;
      break;
    }
    case protocol::Type::Config: {
      std::string json;
      serializeJson(m.doc, json);
      if (app.safeMode) {
        // Safe mode (008 R3.3): don't apply it here — the service re-sends the same config
        // on every connect, and if that is what crashes, safe mode would crash too. A new
        // one is stored and tried after a restart; the crash counter starts over for it.
        if (storage::isBadConfig(json)) {
          slog::warn("safe mode: config ignored, it crashed the device before");
        } else if (json != storage::loadConfig()) {
          slog::event("safe mode: new config stored, restarting to try it");
          storage::saveConfig(json);
          storage::setFlag("crash_sticky", false);
          storage::setFlag("crash_cfg", false);
          storage::setCounter("crashes", 0);
          delay(200);
          ESP.restart();
        }
        break;
      }
      applyConfig(json, true);
      break;
    }
    case protocol::Type::ScreenPut:
      if (app.safeMode) break;  // no screens in safe mode (008 R3.2)
      pendingMeta = m.screen;
      pendingText = text;
      awaitingBinary = true;
      break;
    case protocol::Type::ScreenDel: {
      slog::event("screen %s removed", m.id.c_str());
      {
        std::lock_guard<std::mutex> g(app.lock);
        app.store.remove(m.id);
      }
      storage::deleteScreen(m.id);
      break;
    }
    case protocol::Type::Playlist: {
      slog::event("playlist: %u screens", static_cast<unsigned>(m.ids.size()));
      {
        std::lock_guard<std::mutex> g(app.lock);
        app.store.setPlaylist(m.ids);
      }
      storage::savePlaylist(text);
      break;
    }
    case protocol::Type::Cmd:
      handleCommand(m);
      break;
    case protocol::Type::LogLive:
      slog::liveRequest(m.forS);  // 011 R2.2, R2.3
      break;
    default:
      break;
  }
}

static void handleBinary(const std::string& data) {
  if (!awaitingBinary) return;
  awaitingBinary = false;
  const auto* bin = reinterpret_cast<const uint8_t*>(data.data());
  bool ok;
  {
    std::lock_guard<std::mutex> g(app.lock);
    ok = app.store.put(pendingMeta, bin, data.size());
  }
  if (ok) storage::saveScreen(pendingMeta.rot.id, pendingText, bin, data.size());
  if (ok) slog::event("screen %s received (%u bytes)", pendingMeta.rot.id.c_str(), static_cast<unsigned>(data.size()));
  else slog::warn("screen %s rejected (%u bytes)", pendingMeta.rot.id.c_str(), static_cast<unsigned>(data.size()));
}

/** Screens and playlist from flash, shown before the network is up (005 R5.1). */
static void restore() {
  if (app.safeMode) return;  // safe mode: no screens, no stored config (008 R3.2)
  std::string playlist;
  storage::loadScreens(
      [](const std::string& meta, const std::vector<uint8_t>& bin) {
        protocol::Message m;
        if (!protocol::parse(meta.data(), meta.size(), m) || m.type != protocol::Type::ScreenPut) return;
        std::lock_guard<std::mutex> g(app.lock);
        app.store.put(m.screen, bin.data(), bin.size());
      },
      playlist);
  protocol::Message p;
  if (protocol::parse(playlist.data(), playlist.size(), p) && p.type == protocol::Type::Playlist) {
    std::lock_guard<std::mutex> g(app.lock);
    app.store.setPlaylist(p.ids);
  }
  std::string cfg = storage::loadConfig();
  if (!cfg.empty()) applyConfig(cfg, false);
}

// ---- Wi-Fi ----

static std::atomic<uint8_t> lastDisconnect{0};

static void onWifiEvent(arduino_event_id_t event, arduino_event_info_t info) {
  if (event == ARDUINO_EVENT_WIFI_STA_DISCONNECTED) lastDisconnect = info.wifi_sta_disconnected.reason;
}

static bool wrongPassword(uint8_t reason) {
  return reason == WIFI_REASON_AUTH_FAIL || reason == WIFI_REASON_4WAY_HANDSHAKE_TIMEOUT ||
         reason == WIFI_REASON_HANDSHAKE_TIMEOUT || reason == WIFI_REASON_AUTH_EXPIRE;
}

/** Tries one network for up to 15 s. */
static bool join(const std::string& ssid, const std::string& psk) {
  lastDisconnect = 0;
  slog::event("joining %s", ssid.c_str());
  WiFi.begin(ssid.c_str(), psk.c_str());
  for (int i = 0; i < 150; i++) {
    if (WiFi.status() == WL_CONNECTED) {
      slog::event("joined %s, ip %s", ssid.c_str(), WiFi.localIP().toString().c_str());
      return true;
    }
    if (wrongPassword(lastDisconnect)) break;
    portal::loop();
    esp_task_wdt_reset();
    delay(100);
  }
  slog::warn("could not join %s (%s, reason %u)", ssid.c_str(), wrongPassword(lastDisconnect) ? "wrong password" : "no answer",
              static_cast<unsigned>(lastDisconnect));
  WiFi.disconnect(false, false);
  return false;
}

/** Saved networks in range, strongest first (005 R2.2); joins the first that works. */
static bool joinSaved() {
  // Nothing to look for: don't scan. A scan leaves the setup AP's channel for a moment,
  // which makes phones fail to join it (found on the bench).
  if (storage::networks().empty()) return false;
  int n = WiFi.scanNetworks(false);
  std::vector<wifi::Seen> seen;
  for (int i = 0; i < n; i++) seen.push_back({WiFi.SSID(i).c_str(), WiFi.RSSI(i)});
  WiFi.scanDelete();
  auto saved = storage::networks();
  if (n < 0) slog::warn("wifi scan failed (%d), retrying", n);  // the first one, right after start-up
  else slog::event("wifi scan: %d networks in range, %u saved", n, static_cast<unsigned>(saved.size()));
  for (const auto& c : wifi::candidates(saved, seen)) {
    if (join(c.ssid, c.psk)) {
      wifi::joined(saved, c.ssid, nowMs());
      storage::setNetworks(saved);
      return true;
    }
  }
  return false;
}

static void enterSetupView(wifi::Reason why) {
  uint8_t mac[6];
  esp_read_mac(mac, ESP_MAC_WIFI_STA);
  std::string name = setupui::apName(mac);
  std::string pass = setupui::apPassword(esp_random());  // new each time (005 NFR3)
  setupui::Qr qr;
  setupui::encode(setupui::wifiQrText(name, pass), qr);
  portal::start(name, pass);
  std::lock_guard<std::mutex> g(app.lock);
  app.wifi = wifi::enterSetup(app.wifi, why, millis());
  app.setupView = SetupView::Wifi;
  app.apName = name;
  app.apPassword = pass;
  app.setupQr = qr;
}

// ---- The task ----

static void task(void*) {
  const Url url = parseUrl(storage::serviceUrl());
  int failures = 0;
  int64_t nextAttempt = 0, nextStatus = 0, nextBackgroundJoin = 0, portalStopAt = 0, nextLive = 0;
  esp_task_wdt_add(nullptr);

  for (;;) {
    esp_task_wdt_reset();
    int64_t t = millis();
    portal::loop();

    // Requests to enter setup mode (BOOT, remote command).
    if (int r = setupRequest.exchange(0)) enterSetupView(static_cast<wifi::Reason>(r));

    wifi::Mode mode;
    {
      std::lock_guard<std::mutex> g(app.lock);
      mode = app.wifi.mode;
      if (portal::lastRequest()) app.wifi = wifi::portalUsed(app.wifi, portal::lastRequest());
    }
    bool linkUp = WiFi.status() == WL_CONNECTED;
    bool submittedOk = false;

    if (mode == wifi::Mode::Connecting && !linkUp) linkUp = joinSaved();

    if (mode == wifi::Mode::Setup) {
      std::string ssid, psk;
      if (portal::takeSubmission(ssid, psk)) {
        {
          std::lock_guard<std::mutex> g(app.lock);
          app.setupView = SetupView::Joining;
          app.joinSsid = ssid;
        }
        if (join(ssid, psk)) {
          auto saved = storage::networks();
          wifi::remember(saved, {ssid, psk, nowMs(), false});
          storage::setNetworks(saved);
          std::string link;
          {
            std::lock_guard<std::mutex> g(app.lock);
            link = url.base + (app.deviceId.empty() ? "/" : "/d/" + app.deviceId);  // 005 R1.8
            setupui::encode(link, app.linkQr);
            app.setupView = SetupView::Done;
            app.linkQrUntil = millis() + 60000;  // 005 R1.9
          }
          portal::setStatus("ok", link);
          portalStopAt = millis() + 60000;  // keep the page up so the phone can show the link
          submittedOk = linkUp = true;
        } else {
          bool wrong = wrongPassword(lastDisconnect);
          portal::setStatus(wrong ? "wrong_password" : "failed");  // 005 R1.6
          std::lock_guard<std::mutex> g(app.lock);
          app.setupView = wrong ? SetupView::WrongPassword : SetupView::Failed;
        }
      } else if (!linkUp && t >= nextBackgroundJoin && (!portal::lastRequest() || t - portal::lastRequest() >= wifi::PORTAL_IDLE_MS)) {
        nextBackgroundJoin = t + 30000;  // AP+STA: keep trying saved networks (005 R3.1)
        linkUp = joinSaved();
      }
    }

    bool startPortal = false;
    {
      std::lock_guard<std::mutex> g(app.lock);
      wifi::Mode before = app.wifi.mode;
      app.wifi = wifi::step(app.wifi, {linkUp, submittedOk}, t);
      // No network for 2 minutes (005 R3.1): the state machine entered setup by itself.
      startPortal = before != wifi::Mode::Setup && app.wifi.mode == wifi::Mode::Setup;
      if (before == wifi::Mode::Setup && app.wifi.mode != wifi::Mode::Setup) {
        if (app.setupView != SetupView::Done) app.setupView = SetupView::None;
        if (!portalStopAt) portalStopAt = t;
      }
    }
    if (startPortal) enterSetupView(wifi::Reason::NoNetwork);
    if (portalStopAt && t >= portalStopAt) {
      portal::stop();
      portalStopAt = 0;
      std::lock_guard<std::mutex> g(app.lock);
      if (app.setupView == SetupView::Done && millis() >= app.linkQrUntil) app.setupView = SetupView::None;
    }

    // Service link: only when on a network; its absence never triggers setup (005 R5.3).
    if (WiFi.status() == WL_CONNECTED && !sock.isOpen() && t >= nextAttempt) {
      if (sock.open(url, storage::token())) {
        slog::event("service: connected to %s:%d%s", url.host.c_str(), url.port, storage::token().empty() ? ", not paired yet" : "");
        failures = 0;
        sock.sendText(protocol::hello(hwId(), FW_VERSION, {"scroll", "slide"}, updater::rolledBackFrom()));
        nextStatus = t + 2000;
      } else {
        nextAttempt = t + wifi::backoffMs(++failures);  // 005 R5.2
        IPAddress ip;
        bool dnsOk = WiFi.hostByName(url.host.c_str(), ip) == 1;
        slog::warn("service: can't reach %s:%d (%s), retry in %d s", url.host.c_str(), url.port, dnsOk ? "name resolves" : "name doesn't resolve",
                    static_cast<int>((nextAttempt - t) / 1000));
        std::lock_guard<std::mutex> g(app.lock);
        app.offline = dnsOk ? display::Offline::Service : display::Offline::Internet;  // 005 R5.4
        if (app.link != Link::Pairing) app.link = Link::Offline;
      }
    }
    if (sock.isOpen()) {
      int opcode;
      std::string data;
      int r;
      while ((r = sock.read(opcode, data)) == 1) {
        if ((opcode & 0x0f) == WS_TRANSPORT_OPCODES_BINARY) handleBinary(data);
        else handleText(data);
      }
      if (r < 0) {
        slog::warn("service: connection lost");
        sock.close();
        nextAttempt = t + wifi::backoffMs(++failures);
      } else {
        {
          std::lock_guard<std::mutex> g(app.lock);
          app.offline = display::Offline::None;
        }
        std::deque<std::string> out;
        {
          std::lock_guard<std::mutex> g(outLock);
          out.swap(outbox);
        }
        for (const auto& msg : out) sock.sendText(msg);
        // Live log last, at most one batch every 200 ms (011 R2.2, NFR1): after everything
        // else, on this core; the display task on core 1 never waits for it.
        if (t >= nextLive && answered) {
          nextLive = t + 200;
          std::vector<livelog::Entry> lines;
          uint32_t dropped;
          if (slog::liveTake(lines, dropped)) sock.sendText(protocol::liveLog(lines, dropped));
        }
        if (t >= nextStatus && answered) {
          sendStatus();
          nextStatus = t + 60000;  // 009 R3.3 / arch §6
        }
      }
    } else {
      std::lock_guard<std::mutex> g(outLock);
      outbox.clear();
    }
    delay(20);
  }
}

void start(bool forceSetup) {
  WiFi.onEvent(onWifiEvent);
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  restore();
  configTzTime(app.config.tzPosix.c_str(), "pool.ntp.org", "time.google.com");
  {
    std::lock_guard<std::mutex> g(app.lock);
    app.wifi = wifi::boot(millis(), false);
  }
  if (forceSetup) requestSetup(wifi::Reason::PowerCycles);
  else if (storage::networks().empty()) requestSetup(wifi::Reason::NoNetwork);  // nothing to join yet (005 R1.1)
  xTaskCreatePinnedToCore(task, "net", 12288, nullptr, 2, nullptr, 0);
}

}  // namespace net
