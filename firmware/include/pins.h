#pragma once

// HUB75 pin map (001 design, draft until 001/T0 confirms the board).
// Avoids strapping pins 0, 3, 45, 46 and octal-PSRAM pins 35–37.
// GPIO 0 stays free for the BOOT button (005 R3.5).
namespace pins {
constexpr int R1 = 4;
constexpr int G1 = 5;
constexpr int B1 = 6;
constexpr int R2 = 7;
constexpr int G2 = 15;
constexpr int B2 = 16;
constexpr int A = 18;
constexpr int B = 8;
constexpr int C = 9;
constexpr int D = 10;
constexpr int E = 11;
constexpr int CLK = 12;
constexpr int LAT = 13;
constexpr int OE = 14;
constexpr int BOOT_BUTTON = 0;
}  // namespace pins

namespace panel {
constexpr int WIDTH = 128;
constexpr int HEIGHT = 64;
}  // namespace panel
