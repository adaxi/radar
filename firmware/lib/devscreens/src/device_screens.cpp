#include "device_screens.h"

#include <algorithm>

namespace devscreens {

using namespace ui;

void boot(Canvas& c, const std::string& version) {
  c.clear();
  c.centered("radar", 20, ORANGE, 2);
  c.centered("v" + version, 44, GREY);
}

void status(Canvas& c, const std::string& big, const std::string& reason) {
  c.clear();
  c.centered(big, 14, WHITE, 2);
  c.centered(reason, 34, GREY);
}

void pairing(Canvas& c, const std::string& code) {
  c.clear();
  c.centered("radar", 8, ORANGE);
  c.centered("pairing code", 22, GREY);
  c.centered(code, 36, WHITE, 2);
}

void pattern(Canvas& c) {
  static const uint16_t bars[] = {rgb565(255, 255, 255), rgb565(255, 255, 0), rgb565(0, 255, 255), rgb565(0, 255, 0),
                                  rgb565(255, 0, 255),   rgb565(255, 0, 0),   rgb565(0, 0, 255),   rgb565(0, 0, 0)};
  for (int y = 0; y < H; y++)
    for (int x = 0; x < W; x++)
      c.px[y * W + x] = x == 0 || y == 0 || x == W - 1 || y == H - 1 ? WHITE : bars[x / (W / 8)];
}

// QR on the left, at reduced brightness: a fully lit 64×64 square is the worst case for
// the power supply, and phones read it fine dimmer (001 NFR1).
static const uint16_t QR_LIGHT = rgb565(170, 170, 170);
static const int RIGHT = 67;  // text column next to the QR: 10 characters

void setupWifi(Canvas& c, const setupui::Qr& qr, const std::string& apName, const std::string& password) {
  c.clear();
  setupui::draw(qr, c.px, 0, 0, 64, QR_LIGHT);
  c.text("Wi-Fi", RIGHT, 3, ORANGE);
  c.text("setup", RIGHT, 12, ORANGE);
  c.text("Network", RIGHT, 26, GREY);
  c.text(apName, RIGHT, 35, WHITE);
  c.text("Password", RIGHT, 47, GREY);
  c.text(password, RIGHT, 56, WHITE);
}

/** `s` shortened with ".." to fit the panel width (21 characters). */
static std::string fit(const std::string& s) {
  if (measure(s) <= W) return s;
  std::string out = s;
  while (!out.empty() && measure(out + "..") > W) {
    out.pop_back();
    while (!out.empty() && (static_cast<uint8_t>(out.back()) & 0xC0) == 0x80) out.pop_back();  // whole UTF-8 characters
    if (!out.empty() && static_cast<uint8_t>(out.back()) >= 0xC0) out.pop_back();
  }
  return out + "..";
}

void setupJoin(Canvas& c, Join state, const std::string& ssid) {
  c.clear();
  c.centered("Wi-Fi setup", 6, ORANGE);
  switch (state) {
    case Join::Trying:
      c.centered("Connecting to", 22, GREY);
      c.centered(fit(ssid), 32, WHITE);
      break;
    case Join::WrongPassword:
      c.centered("Wrong password", 22, RED);
      c.centered(fit("for " + ssid), 32, GREY);
      c.centered("Try again on", 46, GREY);
      c.centered("your phone", 55, GREY);
      break;
    case Join::Failed:
      c.centered("Couldn't connect", 22, RED);
      c.centered(fit("to " + ssid), 32, GREY);
      c.centered("Try again on", 46, GREY);
      c.centered("your phone", 55, GREY);
      break;
  }
}

void setupDone(Canvas& c, const setupui::Qr& link) {
  c.clear();
  setupui::draw(link, c.px, 0, 0, 64, QR_LIGHT);
  c.text("Connected", RIGHT, 8, GREEN);
  c.text("Scan for", RIGHT, 30, GREY);
  c.text("settings", RIGHT, 39, GREY);
}

void bootCountdown(Canvas& c, int secondsLeft) {
  c.clear();
  c.centered("Keep holding", 4, GREY);
  c.centered(std::to_string(std::max(0, secondsLeft)), 18, ORANGE, 3);
  c.centered("for Wi-Fi setup", 50, GREY);
}

void updating(Canvas& c, const std::string& version, int percent) {
  c.clear();
  int pct = std::max(0, std::min(100, percent));
  c.centered("Updating", 6, WHITE, 2);
  c.centered("to v" + version, 26, GREY);
  c.fillRect(14, 38, 100, 5, DARK);
  c.fillRect(14, 38, pct, 5, ORANGE);
  c.centered("Don't unplug", 52, GREY);
}

void safeMode(Canvas& c) {
  c.clear();
  c.centered("Safe mode", 10, RED, 2);
  c.centered("Waiting for a fix", 34, GREY);
  c.centered("from the service", 44, GREY);
}

}  // namespace devscreens
