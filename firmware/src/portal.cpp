#include "portal.h"

#include <ArduinoJson.h>
#include <DNSServer.h>
#include <WebServer.h>
#include <WiFi.h>

#include <mutex>

#include "portal_page.h"

namespace portal {

static DNSServer dns;
static WebServer* server = nullptr;
static std::mutex m;
static bool submitted = false;
static std::string subSsid, subPsk, state = "idle", link;
static int64_t lastReq = 0;

static void touch() { lastReq = millis(); }

static void handleRoot() {
  touch();
  server->sendHeader("Cache-Control", "no-store");
  server->send_P(200, "text/html; charset=utf-8", setupui::PORTAL_PAGE);
}

/** OS connectivity probes (Android /generate_204, Apple /hotspot-detect.html, Windows
 *  /connecttest.txt, …) and every other path: redirect to the page, so phones open it. */
static void handleOther() {
  touch();
  server->sendHeader("Location", String("http://") + WiFi.softAPIP().toString() + "/", true);
  server->send(302, "text/plain", "");
}

static void handleScan() {
  touch();
  int n = WiFi.scanComplete();
  if (n == WIFI_SCAN_FAILED) WiFi.scanNetworks(true);
  JsonDocument doc;
  JsonArray arr = doc.to<JsonArray>();
  for (int i = 0; i < n; i++) {
    if (WiFi.SSID(i).isEmpty()) continue;
    JsonObject o = arr.add<JsonObject>();
    o["ssid"] = WiFi.SSID(i);
    o["rssi"] = WiFi.RSSI(i);
    o["secure"] = WiFi.encryptionType(i) != WIFI_AUTH_OPEN;
  }
  std::string out;
  serializeJson(doc, out);
  server->send(200, "application/json", out.c_str());
  if (n >= 0) WiFi.scanDelete(), WiFi.scanNetworks(true);  // fresh list for the next request
}

static void handleJoin() {
  touch();
  std::lock_guard<std::mutex> g(m);
  subSsid = server->arg("ssid").c_str();
  subPsk = server->arg("psk").c_str();
  submitted = !subSsid.empty();
  state = submitted ? "joining" : "failed";
  server->send(202, "text/plain", "");
}

static void handleStatus() {
  touch();
  JsonDocument doc;
  {
    std::lock_guard<std::mutex> g(m);
    doc["state"] = state;
    if (!link.empty()) doc["link"] = link;
  }
  std::string out;
  serializeJson(doc, out);
  server->send(200, "application/json", out.c_str());
}

void start(const std::string& apName, const std::string& password) {
  if (server) return;
  WiFi.mode(WIFI_AP_STA);
  WiFi.softAP(apName.c_str(), password.c_str());
  dns.setErrorReplyCode(DNSReplyCode::NoError);
  dns.start(53, "*", WiFi.softAPIP());
  server = new WebServer(80);
  server->on("/", HTTP_GET, handleRoot);
  server->on("/scan", HTTP_GET, handleScan);
  server->on("/join", HTTP_POST, handleJoin);
  server->on("/status", HTTP_GET, handleStatus);
  server->onNotFound(handleOther);
  server->begin();
  WiFi.scanNetworks(true);
  std::lock_guard<std::mutex> g(m);
  state = "idle";
  link.clear();
  lastReq = 0;
}

void stop() {
  if (!server) return;
  server->stop();
  delete server;
  server = nullptr;
  dns.stop();
  WiFi.softAPdisconnect(true);
  WiFi.mode(WIFI_STA);
}

bool running() { return server != nullptr; }

void loop() {
  if (!server) return;
  dns.processNextRequest();
  server->handleClient();
}

bool takeSubmission(std::string& ssid, std::string& psk) {
  std::lock_guard<std::mutex> g(m);
  if (!submitted) return false;
  submitted = false;
  ssid = subSsid;
  psk = subPsk;
  return true;
}

void setStatus(const char* s, const std::string& l) {
  std::lock_guard<std::mutex> g(m);
  state = s;
  link = l;
}

int64_t lastRequest() { return lastReq; }

}  // namespace portal
