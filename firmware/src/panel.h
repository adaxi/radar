#pragma once

// The display task (arch §9, 001 design): picks what to show — a device screen or the
// rotation's current screen — slides between them, applies brightness and the night
// window, and copies the frame to the HUB75 panel.

namespace panel {

/** Initialises the HUB75 driver and shows the boot screen (001 R1.3). */
void begin();
void start();

}  // namespace panel
