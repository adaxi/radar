#pragma once

// State shared by the firmware's tasks (arch §9): the network task writes it, the display
// task reads it, both under `app.lock`. The decisions live in the tested libraries
// (lib/*); this layer only connects them to the hardware.

#include <cstdint>
#include <mutex>
#include <string>

#include "devconfig.h"
#include "display.h"
#include "rotation.h"
#include "screens.h"
#include "setup_screen.h"
#include "wifi.h"

#ifndef RADAR_SERVICE_URL
#define RADAR_SERVICE_URL "wss://radar.example.com"  // set per build: -D RADAR_SERVICE_URL=\"…\"
#endif

enum class Link { Connecting, Pairing, Online, Offline };
enum class SetupView { None, Wifi, Joining, WrongPassword, Failed, Done };

struct App {
  std::mutex lock;

  // From the service.
  devconfig::Config config;
  screens::Store store;
  rotation::State rotation;
  std::string deviceId;
  std::string pairCode;
  Link link = Link::Connecting;
  display::Offline offline = display::Offline::None;

  // Setup mode (005): what the panel shows while the access point is up.
  wifi::State wifi;
  SetupView setupView = SetupView::None;
  std::string apName, apPassword, joinSsid;
  setupui::Qr setupQr, linkQr;
  int64_t linkQrUntil = 0;  // millis(): the settings-link QR shows 60 s (005 R1.9)

  // Device screens.
  int countdown = 0;        // BOOT held: seconds left (005 R3.5)
  int64_t patternUntil = 0; // millis(): test pattern (007 R6.1)
  std::string updatingVersion;
  int updatingPct = -1;     // -1 = no update running (008 R1.5)
  bool safeMode = false;    // 008 R3.2
  std::string bootNote;     // reported to the service log once connected (008 R3.1)
  std::string showNow;      // `show_screen` command, picked up by the display task
};

extern App app;

/** Unix ms now (0 until the clock is set by NTP or the service). */
int64_t nowMs();
/** This board's MAC as 12 lowercase hex characters (the service's `hw_id`). */
std::string hwId();
