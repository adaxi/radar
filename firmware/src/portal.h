#pragma once

// Setup mode's access point, DNS catch-all and web server (005 design "Setup mode").
// Serves setupui::PORTAL_PAGE; the join itself is done by the network task.

#include <string>

namespace portal {

/** Starts radar-XXXX with a new password (AP+STA, so saved networks keep being tried). */
void start(const std::string& apName, const std::string& password);
void stop();
bool running();
/** Call often: DNS and HTTP. */
void loop();

/** Credentials submitted on the page, if any since the last call. */
bool takeSubmission(std::string& ssid, std::string& psk);
/** What `/status` reports: idle, joining, ok, wrong_password, failed. */
void setStatus(const char* state, const std::string& link = "");
/** millis() of the last request, 0 = none: "someone is using the page" (005 R3.2). */
int64_t lastRequest();

}  // namespace portal
