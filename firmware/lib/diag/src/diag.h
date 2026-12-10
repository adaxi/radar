#pragma once

// The serial log's state lines (005 R7, design "Serial log"): what changed between two
// snapshots of the device state, one line per change. Pure logic; the health task takes
// the snapshots and prints the lines.

#include <string>
#include <vector>

namespace diag {

/** What the device is showing, in words. The glue fills it from `app` and the radio. */
struct Snapshot {
  std::string wifi;      // "connecting", "online", "setup (boot button)"
  std::string network;   // "Home 192.168.1.33" while joined, else ""
  std::string setup;     // "", "waiting", "joining Home", "wrong password", "failed", "done"
  std::string apName;    // setup access point, while setup is up
  std::string apPassword;
  std::string link;      // "connecting", "pairing", "online", "offline"
  std::string pairCode;
  std::string deviceId;
  std::string offline;   // "", "service unreachable", "no internet"
  std::string screen;    // id of the screen on the panel
  int countdown = 0;     // BOOT held: seconds left
  std::string updating;  // version being installed, "" when none
  int updatePct = -1;
};

/**
 * One line per field that differs, in a fixed order. The setup password is included only
 * when `showPassword` is set (bench test build, R7.4); otherwise it reads "on the panel".
 */
std::vector<std::string> changes(const Snapshot& before, const Snapshot& after, bool showPassword);

}  // namespace diag
