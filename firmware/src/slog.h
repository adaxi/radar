#pragma once

// Serial log (005 R7): state lines from `diag::changes`, plus event lines from the tasks.
// Never pass a Wi-Fi password or the device token to these (R7.3, 011 NFR2).
// While the service asks for it, every line is also mirrored to the live log (011 R2).

#include <cstdint>
#include <vector>

#include "livelog.h"

namespace slog {

/** One info line, printf-style, prefixed with seconds since boot. Safe from any task. */
void event(const char* fmt, ...) __attribute__((format(printf, 1, 2)));
/** The same at warning and error level (shown as such in the live log, 011 R2.5). */
void warn(const char* fmt, ...) __attribute__((format(printf, 1, 2)));
void error(const char* fmt, ...) __attribute__((format(printf, 1, 2)));

/** One debug line with the internal and PSRAM heap, labelled `what` (soak test, 001/T7). */
void memory(const char* what);

/** Compares the device state with the last call and prints what changed. Health task. */
void poll();

/** `log.live {for_s}` from the service (011 R2.2, R2.3). */
void liveRequest(int forS);
/** Live lines to send now and the count dropped since the last call; false when nothing (R2.7). */
bool liveTake(std::vector<livelog::Entry>& out, uint32_t& dropped);

}  // namespace slog
