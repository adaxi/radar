#include "wifi.h"

#include <algorithm>

namespace wifi {

static Saved* find(std::vector<Saved>& saved, const std::string& ssid) {
  for (auto& s : saved)
    if (s.ssid == ssid) return &s;
  return nullptr;
}

void remember(std::vector<Saved>& saved, const Saved& n) {
  if (Saved* s = find(saved, n.ssid)) {
    s->psk = n.psk;
    s->fromService = s->fromService || n.fromService;
    return;
  }
  if (saved.size() >= MAX_SAVED) {
    auto oldest = std::min_element(saved.begin(), saved.end(),
                                   [](const Saved& a, const Saved& b) { return a.lastOk < b.lastOk; });
    saved.erase(oldest);
  }
  saved.push_back(n);
}

void joined(std::vector<Saved>& saved, const std::string& ssid, int64_t now) {
  if (Saved* s = find(saved, ssid)) s->lastOk = now;
}

void merge(std::vector<Saved>& saved, const std::vector<Saved>& fromService) {
  auto listed = [&](const std::string& ssid) {
    return std::any_of(fromService.begin(), fromService.end(), [&](const Saved& n) { return n.ssid == ssid; });
  };
  saved.erase(std::remove_if(saved.begin(), saved.end(), [&](const Saved& s) { return s.fromService && !listed(s.ssid); }),
              saved.end());
  for (Saved n : fromService) {
    n.fromService = true;
    remember(saved, n);
  }
}

std::vector<Saved> candidates(const std::vector<Saved>& saved, const std::vector<Seen>& scan) {
  std::vector<std::pair<int, Saved>> found;
  for (const auto& s : saved) {
    int best = -1000;
    for (const auto& seen : scan)
      if (seen.ssid == s.ssid) best = std::max(best, seen.rssi);
    if (best > -1000) found.emplace_back(best, s);
  }
  std::stable_sort(found.begin(), found.end(), [](const auto& a, const auto& b) { return a.first > b.first; });
  std::vector<Saved> out;
  for (auto& f : found) out.push_back(f.second);
  return out;
}

static State to(State s, Mode m, Reason why, int64_t now) {
  s.mode = m;
  s.reason = why;
  s.since = now;
  return s;
}

State boot(int64_t now, bool forceSetup) {
  State s;
  return forceSetup ? to(s, Mode::Setup, Reason::PowerCycles, now) : to(s, Mode::Connecting, Reason::None, now);
}

State enterSetup(State s, Reason why, int64_t now) {
  s.lastPortalUse = 0;
  return to(s, Mode::Setup, why, now);
}

State portalUsed(State s, int64_t now) {
  s.lastPortalUse = now;
  return s;
}

State step(State s, const Inputs& in, int64_t now) {
  switch (s.mode) {
    case Mode::Connecting:
      if (in.linkUp) return to(s, Mode::Online, Reason::None, now);
      if (now - s.since >= NO_NETWORK_MS) return enterSetup(s, Reason::NoNetwork, now);  // R3.1
      return s;
    case Mode::Online:
      return in.linkUp ? s : to(s, Mode::Connecting, Reason::None, now);
    case Mode::Setup: {
      if (in.portalSubmitted) return to(s, Mode::Online, Reason::None, now);  // R1.5
      bool portalIdle = s.lastPortalUse == 0 || now - s.lastPortalUse >= PORTAL_IDLE_MS;
      if (s.reason == Reason::NoNetwork) {
        // The background STA rejoined a saved network and nobody is on the setup page (R3.2).
        // Only an actual join counts: leaving for a network that's in range but refuses us
        // (password changed) would take the setup network away every 2 minutes.
        if (portalIdle && in.linkUp) return to(s, Mode::Online, Reason::None, now);
        return s;
      }
      // Forced setup: the usual network is in range on purpose; give up after 10 idle minutes (R3.4).
      int64_t lastActivity = std::max(s.since, s.lastPortalUse);
      if (now - lastActivity >= OVERRIDE_IDLE_MS) return to(s, Mode::Connecting, Reason::None, now);
      return s;
    }
  }
  return s;
}

int64_t backoffMs(int failures) {
  if (failures <= 0) return 0;
  int64_t ms = 1000;
  for (int i = 1; i < failures && ms < 300'000; i++) ms *= 2;
  return std::min<int64_t>(ms, 300'000);
}

}  // namespace wifi
