#pragma once

// Firmware updates on the device (008 design): wait for the update window unless urgent,
// download with the device token, hash while writing to the inactive slot, check size,
// SHA-256 and the owner's Ed25519 signature (ota::verify), then switch slots and reboot.

#include <ArduinoJson.h>

#include <string>

namespace updater {

/** At boot: notes a rollback the bootloader did, for `hello` (008 R2.3). */
void begin();

/** `cmd ota` from the service; acks when installed (after reboot: the new hello) or failed. */
void offer(const std::string& cmdId, JsonVariantConst args);

/** Every second from the health task: starts a waiting update once in its window. */
void tick(int minuteOfDay);

/** The version the bootloader rolled back from, once per boot; "" if none. */
std::string rolledBackFrom();

/** "Pending verify" image: mark valid once the service answered, roll back after 10 min (008 R2.2, R2.3). */
void checkImage(bool serviceAnswered, int64_t uptimeMs);

}  // namespace updater
