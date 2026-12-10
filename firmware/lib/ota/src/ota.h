#pragma once

// Firmware update decisions on the device (008 design): is an offered image genuine, may
// it be installed now, is the running image good, and which configuration to boot with.
// Pure logic; the ESP32 glue streams the download, hashes it (mbedTLS) and calls the
// esp_ota_* functions.

#include <ArduinoJson.h>

#include <cstdint>
#include <string>

namespace ota {

/** `cmd ota` arguments (service/src/firmware/rollout.ts OtaArgs). */
struct Offer {
  std::string version, url;
  uint32_t size = 0;
  uint8_t sha256[32] = {};
  uint8_t signature[64] = {};
  bool urgent = false;
};

/** False when a field is missing or malformed (bad hex, bad base64, wrong length). */
bool parseOffer(JsonVariantConst args, Offer& out);

/** Raw 32-byte public key from its base64 form (RADAR_FW_PUBKEY, compiled in). */
bool parsePublicKey(const std::string& b64, uint8_t out[32]);

enum class Check { Ok, WrongSize, WrongDigest, BadSignature };

/**
 * After the download: the image must have the announced size and SHA-256, and the digest
 * must carry the owner's Ed25519 signature (008 R1.4, NFR1). Anything else → discard.
 */
Check verify(const Offer& offer, uint32_t downloadedSize, const uint8_t digest[32], const uint8_t publicKey[32]);

/**
 * The download carries the device token, so it may only go to the service itself: same
 * host and port, and HTTPS whenever the service link is secure (wss://).
 */
bool downloadAllowed(const std::string& url, const std::string& serviceUrl);

/** Non-urgent updates install only inside the update window, which may cross midnight (008 R1.6). */
bool mayInstall(bool urgent, int windowStartMin, int windowEndMin, int minuteOfDay);

// ---- Never lose the device (008 R2) ----

enum class ImageAction { None, MarkValid, RollBack };

constexpr int64_t VALIDATE_WITHIN_MS = 10 * 60'000;  // R2.3

/**
 * For an image booted as "pending verify": valid once the service has answered (R2.2),
 * rolled back if that hasn't happened within 10 minutes (R2.3).
 */
ImageAction checkImage(bool pendingVerify, bool serviceAnswered, int64_t uptimeMs);

// ---- Safe mode for bad configuration (008 R3) ----

constexpr int64_t STABLE_MS = 5 * 60'000;
constexpr uint8_t REVERT_AFTER = 3;  // R3.1
constexpr uint8_t SAFE_AFTER = 6;    // R3.2

enum class Boot { Normal, RevertConfig, SafeMode };

struct Crashes {
  uint8_t store;  // counter to write back now
  Boot boot;
};

/**
 * At boot: `stored` counts boots that crashed before running 5 minutes. `crashed` says
 * whether the last run ended in a crash (panic or watchdog); anything else — power cut,
 * unplugging, reset button, a planned restart — starts the count over, so moving the
 * device around never looks like a crash loop. With a new configuration not yet proven
 * (`pendingConfig`), 3 crashes revert to the last good one; 6, whatever the
 * configuration, start safe mode (R3.1, R3.2).
 */
Crashes onBoot(uint8_t stored, bool pendingConfig, bool crashed);

/** After 5 minutes up: the counter resets and a pending configuration becomes the good one. */
inline bool stable(int64_t uptimeMs) { return uptimeMs >= STABLE_MS; }

}  // namespace ota
