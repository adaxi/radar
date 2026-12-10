#include "diag.h"

namespace diag {

static std::string orNone(const std::string& s) { return s.empty() ? "none" : s; }

std::vector<std::string> changes(const Snapshot& a, const Snapshot& b, bool showPassword) {
  std::vector<std::string> out;
  if (a.wifi != b.wifi) out.push_back("wifi: " + b.wifi);
  if (a.network != b.network) out.push_back("network: " + (b.network.empty() ? std::string("left") : b.network));
  if (a.apName != b.apName || a.apPassword != b.apPassword) {
    if (b.apName.empty()) out.push_back("setup access point: off");
    else out.push_back("setup access point: " + b.apName + ", password " + (showPassword ? b.apPassword : "on the panel"));
  }
  if (a.setup != b.setup) out.push_back("setup screen: " + orNone(b.setup));
  if (a.link != b.link || (b.link == "pairing" && a.pairCode != b.pairCode)) {
    std::string line = "service: " + b.link;
    if (b.link == "pairing" && !b.pairCode.empty()) line += ", code " + b.pairCode;
    if (b.link == "online" && !b.deviceId.empty()) line += " as " + b.deviceId;
    out.push_back(line);
  }
  if (a.offline != b.offline) out.push_back("offline indicator: " + orNone(b.offline));
  if (a.countdown != b.countdown) {
    out.push_back(b.countdown > 0 ? "boot button: setup in " + std::to_string(b.countdown) + " s" : "boot button: released");
  }
  if (a.updating != b.updating || a.updatePct != b.updatePct) {
    if (b.updating.empty()) out.push_back("update: none running");
    else out.push_back("update " + b.updating + ": " + std::to_string(b.updatePct < 0 ? 0 : b.updatePct) + " %");
  }
  if (a.screen != b.screen) out.push_back("showing: " + orNone(b.screen));
  return out;
}

}  // namespace diag
