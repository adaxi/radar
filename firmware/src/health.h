#pragma once

// The `health` task (arch §9): BOOT button, the power-cycle and crash counters'
// "stable" points, the new-firmware check and the update window.

namespace health {

/** At boot, before anything else: crash counter → normal, revert config or safe mode (008 R3);
 *  power-cycle counter → setup mode (005 R3.3). Returns true for forced setup. */
bool atBoot();
void start();

}  // namespace health
