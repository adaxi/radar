#pragma once

// The screens the device draws itself, because they must work without the service
// (001 R1.3, R2.4; 005 R1.2, R1.5, R1.9, R3.5, R4.4; 007 R6.1; 008 R1.5, R3.2).
// Boot, connecting, status, pairing and test pattern look exactly like the emulator's
// (service/src/emulator/panel.ts). Each draws a whole frame into `c`.

#include <string>

#include "canvas.h"
#include "setup_screen.h"

namespace devscreens {

void boot(ui::Canvas& c, const std::string& version);

/** Status screen: a big first line (time, or "radar" while connecting) and a reason. */
void status(ui::Canvas& c, const std::string& big, const std::string& reason);

/** Pairing code while the device isn't linked to the service yet (005 R4.4). */
void pairing(ui::Canvas& c, const std::string& code);

/** Colour bars + white border, for "identify" from the service (007 R6.1). */
void pattern(ui::Canvas& c);

/** Setup mode: QR to join the access point, its name and password (005 R1.2). */
void setupWifi(ui::Canvas& c, const setupui::Qr& qr, const std::string& apName, const std::string& password);

enum class Join { Trying, WrongPassword, Failed };

/** Result of credentials submitted on the phone, on the panel too (005 R1.5). */
void setupJoin(ui::Canvas& c, Join state, const std::string& ssid);

/** Connected: QR of the device's page on the service, shown 60 s (005 R1.9). */
void setupDone(ui::Canvas& c, const setupui::Qr& link);

/** BOOT held: seconds left before setup mode starts (005 R3.5). */
void bootCountdown(ui::Canvas& c, int secondsLeft);

/** Firmware update in progress (008 R1.5). */
void updating(ui::Canvas& c, const std::string& version, int percent);

/** Still crashing after the configuration was reverted (008 R3.2). */
void safeMode(ui::Canvas& c);

}  // namespace devscreens
