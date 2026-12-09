#include "rotation.h"

#include <algorithm>

namespace rotation {
namespace {

bool contains(const std::vector<std::string>& v, const std::string& x) {
  return std::find(v.begin(), v.end(), x) != v.end();
}

const Screen* find(const std::vector<Screen>& screens, const std::string& id) {
  for (const auto& s : screens)
    if (s.id == id) return &s;
  return nullptr;
}

struct Cycle {
  std::vector<const Screen*> planes;
  std::vector<const Screen*> normal;
  std::vector<const Screen*> all;  // planes, followed flights, the rest (001 R3.2)
};

Cycle cycleAt(const std::vector<Screen>& screens, const std::vector<std::string>& playlist,
              const Config& cfg, int64_t now) {
  Cycle c;
  for (const auto& s : screens)
    if (s.cls == Class::Priority && isEligible(s, now)) c.planes.push_back(&s);
  for (const auto& id : playlist) {
    const Screen* s = find(screens, id);
    if (s && s->cls == Class::Normal && isEligible(*s, now)) c.normal.push_back(s);
  }
  if (!cfg.flightPriority) {
    // Plane screens become ordinary entries at the front; nothing interrupts.
    c.all = c.planes;
    c.all.insert(c.all.end(), c.normal.begin(), c.normal.end());
    c.planes.clear();
    return c;
  }
  if (c.planes.empty()) {
    c.all = c.normal;
    return c;
  }
  c.all = c.planes;
  for (const Screen* s : c.normal)
    if (s->withPriority) c.all.push_back(s);
  for (const Screen* s : c.normal)
    if (!s->withPriority) c.all.push_back(s);
  return c;
}

const Screen* after(const std::vector<const Screen*>& list, const std::string* id) {
  if (list.empty()) return nullptr;
  int i = -1;
  if (id)
    for (size_t k = 0; k < list.size(); k++)
      if (list[k]->id == *id) i = static_cast<int>(k);
  return list[(i + 1) % list.size()];
}

bool inList(const std::vector<const Screen*>& list, const std::string& id) {
  for (const Screen* s : list)
    if (s->id == id) return true;
  return false;
}

/** Puts `s` on the panel; only the normal cycle moves the resume point (see rotation.ts). */
State show(State state, const Screen* s, int64_t now, bool normalCycle) {
  if (!s) {
    if (!state.hasCurrent) return state;
    state.hasCurrent = false;
    state.current.clear();
    state.shownAt = now;
    state.until = now;
    return state;
  }
  if (state.hasCurrent && s->id == state.current) {  // same screen keeps running
    state.until = now + s->durationMs;
    return state;
  }
  bool cutShort = state.hasCurrent && state.current == state.lastNormal && now < state.until;
  state.hasCurrent = true;
  state.current = s->id;
  state.shownAt = now;
  state.until = now + s->durationMs;
  state.pinned = false;
  if (normalCycle) {
    state.lastNormal = s->id;
    state.interrupted = false;
  } else {
    state.interrupted = state.interrupted || cutShort;
  }
  return state;
}

}  // namespace

bool isEligible(const Screen& s, int64_t now) { return now < s.expiresAt || s.staleStyle; }

bool isStale(const Screen& s, int64_t now) { return now >= s.expiresAt && s.staleStyle; }

State tick(State state, int64_t now, const std::vector<Screen>& screens,
           const std::vector<std::string>& playlist, const Config& cfg) {
  const Screen* current = state.hasCurrent ? find(screens, state.current) : nullptr;
  Cycle c = cycleAt(screens, playlist, cfg, now);

  // 1. Events: each eligible, not-yet-done event preempts everything once (006 R6).
  for (const auto& s : screens) {
    if (s.cls != Class::Event || !isEligible(s, now) || contains(state.eventsDone, s.id)) continue;
    state.eventsDone.push_back(s.id);
    if (cfg.displayOff) return state;
    return show(state, &s, now, false);
  }
  // Forget events and planes the service removed.
  state.eventsDone.erase(std::remove_if(state.eventsDone.begin(), state.eventsDone.end(),
                                        [&](const std::string& id) { return !find(screens, id); }),
                         state.eventsDone.end());
  state.seenPriority.erase(std::remove_if(state.seenPriority.begin(), state.seenPriority.end(),
                                          [&](const std::string& id) { return !inList(c.planes, id); }),
                           state.seenPriority.end());

  bool currentOk = current && isEligible(*current, now);
  bool running = currentOk && now < state.until;

  // 2. An event still playing, or a screen someone asked for, keeps the panel.
  if (running && (current->cls == Class::Event || state.pinned)) return state;

  // 3. A plane that just entered the watch area interrupts at once (001 R3.1).
  for (const Screen* p : c.planes) {
    if (contains(state.seenPriority, p->id)) continue;
    if (running && current->cls == Class::Priority) break;  // next one waits its turn
    state.seenPriority.push_back(p->id);
    return show(state, p, now, false);
  }
  if (running) return state;

  // 4. Nothing eligible → status screen (001 R2.4).
  if (c.all.empty()) return show(state, nullptr, now, true);

  // 5. After an interruption, the screen it cut short comes back (001 R3.3).
  const Screen* last = nullptr;
  for (const Screen* s : c.normal)
    if (!state.lastNormal.empty() && s->id == state.lastNormal) last = s;
  bool currentNormal = currentOk && inList(c.normal, current->id);
  if (state.interrupted && last && !currentNormal) return show(state, last, now, true);

  // 6. Otherwise the next screen of the cycle.
  bool inCycle = currentOk && inList(c.all, current->id);
  const std::string* from = inCycle ? &current->id : (last ? &last->id : nullptr);
  const Screen* next = after(c.all, from);
  return show(state, next, now, next && inList(c.normal, next->id));
}

State showNow(State state, const Screen& screen, int64_t now) {
  state.hasCurrent = true;
  state.current = screen.id;
  state.shownAt = now;
  state.until = now + screen.durationMs;
  state.pinned = true;
  return state;
}

}  // namespace rotation
