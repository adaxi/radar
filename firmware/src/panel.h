#pragma once

// The display task (arch §9, 001 design): picks what to show — a device screen or the
// rotation's current screen — slides between them, applies brightness and the night
// window, and copies the frame to the HUB75 panel.

#include "devconfig.h"

namespace panel {

/** Initialises the HUB75 driver with the stored timing (011 R1.4) and shows the boot screen (001 R1.3). */
void begin(const devconfig::Panel& timing);
void start();

}  // namespace panel
