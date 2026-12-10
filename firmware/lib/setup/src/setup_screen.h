#pragma once

// What the panel shows in setup mode (005 design "Setup mode"): the access point's name
// and password, and a QR code a phone scans to join it — later a QR of the device's page
// on the service (005 R1.2, R1.9). Pure logic; the ESP32 glue adds the text with GFX.

#include <cstdint>
#include <string>
#include <vector>

namespace setupui {

/** `radar-XXXX` from the last two bytes of the MAC (005 design). */
std::string apName(const uint8_t mac[6]);

/** 8-digit WPA2 password for one setup session, from a hardware random number (NFR3). */
std::string apPassword(uint32_t random);

/** Phone "join Wi-Fi" QR payload, with the escaping the format needs for \ ; , : ". */
std::string wifiQrText(const std::string& ssid, const std::string& password);

struct Qr {
  int size = 0;                  // modules per side
  std::vector<uint8_t> modules;  // size*size, 1 = dark
  bool dark(int x, int y) const { return modules[y * size + x] != 0; }
};

/** Smallest QR that holds `text` (medium error correction, up to version 6). False if too long. */
bool encode(const std::string& text, Qr& out);

/**
 * Draws `qr` into a 128×64 RGB565 frame at (x, y), scaled as large as fits in `maxPx`
 * with a lit margin of at least 2 px. Light modules are lit (`light`), dark ones off: phones read an
 * emissive panel like paper. Returns the side length drawn, 0 if it doesn't fit.
 */
int draw(const Qr& qr, uint16_t* frame, int x, int y, int maxPx, uint16_t light);

}  // namespace setupui
