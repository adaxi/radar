#include "updater.h"

#include <Arduino.h>
#include <esp_crt_bundle.h>
#include <esp_http_client.h>
#include <esp_ota_ops.h>
#include <SHA2Builder.h>

#include <atomic>
#include <mutex>

#include "app.h"
#include "net.h"
#include "ota.h"
#include "protocol.h"
#include "slog.h"
#include "storage.h"

#ifndef RADAR_FW_PUBKEY
#define RADAR_FW_PUBKEY ""  // set per build: -D RADAR_FW_PUBKEY=\"<base64>\" (docs/deploy.md §5)
#endif

namespace updater {

static std::mutex m;
static ota::Offer waiting;
static std::string waitingId;
static bool hasWaiting = false;
static std::atomic<bool> busy{false};
static std::string rolledBack;

void begin() {
  const esp_partition_t* bad = esp_ota_get_last_invalid_partition();
  esp_app_desc_t desc;
  // Report a rollback once: the service shows a red notice and stops offering that version.
  if (bad && esp_ota_get_partition_description(bad, &desc) == ESP_OK) {
    // The image's own version field isn't FW_VERSION (the core fills it in), so use the
    // version we wrote down when installing it. Found on the bench: "1088015".
    std::string version = storage::text("ota_ver");
    if (version.empty()) version = desc.version;
    if (storage::text("rb_ver") != version) {
      rolledBack = version;
      slog::event("rolled back from firmware %s", version.c_str());
    }
  }
}

std::string rolledBackFrom() {
  if (!rolledBack.empty()) storage::setText("rb_ver", rolledBack);
  return rolledBack;
}

static void fail(const std::string& id, const std::string& why) {
  slog::event("update failed: %s", why.c_str());
  {
    std::lock_guard<std::mutex> g(app.lock);
    app.updatingPct = -1;
  }
  net::send(protocol::ack(id, false, why));
}

struct Job {
  std::string id;
  ota::Offer offer;
};

static void install(void* arg) {
  Job* job = static_cast<Job*>(arg);
  const ota::Offer& o = job->offer;
  uint8_t key[32];
  const esp_partition_t* slot = esp_ota_get_next_update_partition(nullptr);
  if (!ota::parsePublicKey(RADAR_FW_PUBKEY, key)) {
    fail(job->id, "no firmware key in this build");
  } else if (!ota::downloadAllowed(o.url, storage::serviceUrl())) {
    fail(job->id, "download URL isn't the service");  // the token goes nowhere else
  } else if (!slot || o.size > slot->size) {
    fail(job->id, "image too large for the update slot");
  } else {
    {
      std::lock_guard<std::mutex> g(app.lock);
      app.updatingVersion = o.version;
      app.updatingPct = 0;
    }
    esp_http_client_config_t cfg = {};
    cfg.url = o.url.c_str();
    cfg.crt_bundle_attach = esp_crt_bundle_attach;
    cfg.timeout_ms = 30000;
    cfg.disable_auto_redirect = true;  // a redirect would carry the token elsewhere
    esp_http_client_handle_t http = esp_http_client_init(&cfg);
    std::string auth = "Bearer " + storage::token();  // token-only download (008)
    esp_http_client_set_header(http, "Authorization", auth.c_str());
    int code = -1;
    if (esp_http_client_open(http, 0) == ESP_OK) {
      esp_http_client_fetch_headers(http);
      code = esp_http_client_get_status_code(http);
    }
    esp_ota_handle_t handle = 0;
    if (code != 200) {
      fail(job->id, "download failed (HTTP " + std::to_string(code) + ")");
    } else if (esp_ota_begin(slot, o.size, &handle) != ESP_OK) {
      fail(job->id, "could not start writing");
    } else {
      SHA256Builder sha;
      sha.begin();
      std::vector<uint8_t> buf(4096);
      uint32_t got = 0;
      int lastPct = -10;
      bool ok = true;
      while (got < o.size && ok) {
        int n = esp_http_client_read(http, reinterpret_cast<char*>(buf.data()), std::min<uint32_t>(buf.size(), o.size - got));
        if (n <= 0) {
          ok = false;  // connection lost or timed out (30 s)
          break;
        }
        sha.add(buf.data(), n);
        ok = esp_ota_write(handle, buf.data(), n) == ESP_OK;
        got += n;
        int pct = static_cast<int>(static_cast<uint64_t>(got) * 100 / o.size);
        if (pct >= lastPct + 10) {  // every 10 % (008 design)
          lastPct = pct;
          net::send(protocol::otaProgress(o.version, pct));
          std::lock_guard<std::mutex> g(app.lock);
          app.updatingPct = pct;
        }
      }
      uint8_t digest[32];
      sha.calculate();
      sha.getBytes(digest);
      ota::Check check = ok ? ota::verify(o, got, digest, key) : ota::Check::WrongSize;
      if (!ok) {
        esp_ota_abort(handle);
        fail(job->id, "download interrupted");  // running firmware untouched (NFR2)
      } else if (check != ota::Check::Ok) {
        esp_ota_abort(handle);
        fail(job->id, check == ota::Check::WrongDigest ? "checksum mismatch" : check == ota::Check::BadSignature ? "bad signature" : "wrong size");
      } else if (esp_ota_end(handle) != ESP_OK || esp_ota_set_boot_partition(slot) != ESP_OK) {
        fail(job->id, "could not activate the new firmware");
      } else {
        slog::event("update %s verified and installed, restarting", o.version.c_str());
        net::send(protocol::ack(job->id, true));
        storage::setText("rb_ver", "");
        storage::setText("ota_ver", o.version);  // named in a rollback report
        delay(1000);  // let the ack go out
        ESP.restart();
      }
    }
    esp_http_client_close(http);
    esp_http_client_cleanup(http);
  }
  delete job;
  busy = false;
  vTaskDelete(nullptr);
}

static void startInstall(const std::string& id, const ota::Offer& o) {
  if (busy.exchange(true)) return;
  slog::event("update %s: starting (free heap %u, largest block %u)", o.version.c_str(), static_cast<unsigned>(ESP.getFreeHeap()),
              static_cast<unsigned>(heap_caps_get_largest_free_block(MALLOC_CAP_INTERNAL)));
  Job* job = new Job{id, o};
  if (xTaskCreatePinnedToCore(install, "ota", 8192, job, 1, nullptr, 0) != pdPASS) {
    delete job;
    busy = false;
    fail(id, "not enough memory to start the update");
  }
}

void offer(const std::string& cmdId, JsonVariantConst args) {
  ota::Offer o;
  if (!ota::parseOffer(args, o)) {
    net::send(protocol::ack(cmdId, false, "bad ota command"));
    return;
  }
  slog::event("update %s offered%s", o.version.c_str(), o.urgent ? ", install now" : ", waiting for the update window");
  std::lock_guard<std::mutex> g(m);
  waiting = o;
  waitingId = cmdId;
  hasWaiting = true;
}

void tick(int minuteOfDay) {
  ota::Offer o;
  std::string id;
  {
    std::lock_guard<std::mutex> g(m);
    if (!hasWaiting || busy) return;
    int start, end;
    {
      std::lock_guard<std::mutex> a(app.lock);
      start = app.config.updateStartMin;
      end = app.config.updateEndMin;
    }
    // Without a clock (minute < 0) only urgent updates go ahead.
    if (minuteOfDay < 0 ? !waiting.urgent : !ota::mayInstall(waiting.urgent, start, end, minuteOfDay)) return;
    o = waiting;
    id = waitingId;
    hasWaiting = false;
  }
  startInstall(id, o);
}

void checkImage(bool serviceAnswered, int64_t uptimeMs) {
  const esp_partition_t* running = esp_ota_get_running_partition();
  esp_ota_img_states_t state;
  bool pending = esp_ota_get_state_partition(running, &state) == ESP_OK && state == ESP_OTA_IMG_PENDING_VERIFY;
  switch (ota::checkImage(pending, serviceAnswered, uptimeMs)) {
    case ota::ImageAction::MarkValid:
      slog::event("new firmware confirmed, rollback cancelled");
      esp_ota_mark_app_valid_cancel_rollback();
      break;
    case ota::ImageAction::RollBack:
      slog::event("new firmware never reached the service, rolling back");
      esp_ota_mark_app_invalid_rollback_and_reboot();
      break;
    case ota::ImageAction::None:
      break;
  }
}

}  // namespace updater
