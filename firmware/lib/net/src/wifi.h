#pragma once

// Wi-Fi decisions of the `net` task (005 design "Wi-Fi state machine"): which saved
// network to try, how the list merges with the service's, and when to enter or leave
// setup mode. Pure logic with the clock passed in; the ESP32 glue does the radio work.

#include <cstdint>
#include <string>
#include <vector>

namespace wifi {

constexpr size_t MAX_SAVED = 8;  // 005 R2.1 (≥ 5)

struct Saved {
  std::string ssid;
  std::string psk;
  int64_t lastOk = 0;      // Unix ms of the last successful join; 0 = never
  bool fromService = false;  // came from the service's config (005 R2.3)
};

struct Seen {
  std::string ssid;
  int rssi = -100;
};

/**
 * Adds or updates a network (from the portal or the service). When the list is full the
 * network unused the longest goes, never the one being added.
 */
void remember(std::vector<Saved>& saved, const Saved& n);

/** Marks a successful join, so it is kept over unused ones. */
void joined(std::vector<Saved>& saved, const std::string& ssid, int64_t now);

/**
 * Applies the service's list (005 R2.3): its networks are added or updated, networks it
 * no longer has are removed if they came from it; ones added on the portal stay until
 * the service has seen them (they are reported back in `status`).
 */
void merge(std::vector<Saved>& saved, const std::vector<Saved>& fromService);

/** Saved networks that are in range, strongest signal first (005 R2.2). */
std::vector<Saved> candidates(const std::vector<Saved>& saved, const std::vector<Seen>& scan);

enum class Mode { Connecting, Online, Setup };

/** Why setup mode was entered; all but NoNetwork are "overrides" with an idle timeout (005 R3.4). */
enum class Reason { None, NoNetwork, PowerCycles, BootButton, Remote };

struct State {
  Mode mode = Mode::Connecting;
  Reason reason = Reason::None;
  int64_t since = 0;          // entered the current mode
  int64_t lastPortalUse = 0;  // last HTTP request to the portal
};

struct Inputs {
  bool linkUp = false;          // joined to a network
  bool savedInRange = false;    // a background scan found a saved network
  bool portalSubmitted = false; // credentials just submitted and accepted
};

constexpr int64_t NO_NETWORK_MS = 2 * 60'000;    // 005 R3.1
constexpr int64_t PORTAL_IDLE_MS = 2 * 60'000;   // "no one is using the setup page" (R3.2)
constexpr int64_t OVERRIDE_IDLE_MS = 10 * 60'000;  // 005 R3.4

State boot(int64_t now, bool forceSetup);

/** Enters setup mode now (BOOT button, power cycles, `cmd setup`). */
State enterSetup(State s, Reason why, int64_t now);

/** Records a request to the portal page: someone is using it. */
State portalUsed(State s, int64_t now);

/** Advances the state machine to `now`. */
State step(State s, const Inputs& in, int64_t now);

/** Reconnect delay to the service after `failures` failed attempts: 1 s doubling to 5 min (005 R5.2). */
int64_t backoffMs(int failures);

}  // namespace wifi
