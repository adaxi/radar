#pragma once

// Serial log (005 R7): state lines from `diag::changes`, plus event lines from the tasks.
// Never pass a Wi-Fi password or the device token to `event` (R7.3).

namespace slog {

/** One event line, printf-style, prefixed with seconds since boot. Safe from any task. */
void event(const char* fmt, ...) __attribute__((format(printf, 1, 2)));

/** Compares the device state with the last call and prints what changed. Health task. */
void poll();

}  // namespace slog
