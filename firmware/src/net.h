#pragma once

// The `net` task (arch §9, 005 design): Wi-Fi per wifi::step, setup mode, and the
// WebSocket link to the service with every message of arch §6.

#include <string>

#include "wifi.h"

namespace net {

/** Loads saved screens and config, then starts the task. `forceSetup`: power-cycle trick (005 R3.3). */
void start(bool forceSetup);

/** Queues a text frame for the service; dropped while offline. Thread-safe. */
void send(const std::string& json);

/** BOOT held or `cmd setup_mode` (005 R3.5, 007 R6.2). Thread-safe. */
void requestSetup(wifi::Reason why);

/** True once the service answered this boot: the new firmware is good (008 R2.2). */
bool serviceAnswered();

/** Applies a config document (also used at boot from flash). */
void applyConfig(const std::string& json, bool fromService);

}  // namespace net
