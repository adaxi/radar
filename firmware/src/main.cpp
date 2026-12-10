#include <Arduino.h>
#include <ESP32-HUB75-MatrixPanel-I2S-DMA.h>
#include <esp_mac.h>

#include "display.h"
#include "layout.h"
#include "ota.h"
#include "pins.h"
#include "protocol.h"
#include "screens.h"
#include "setup_screen.h"
#include "triggers.h"
#include "wifi.h"

namespace {

MatrixPanel_I2S_DMA* display = nullptr;
// Screens received from the service (wired to the network task in 005/T1).
screens::Store screenStore;

void initPanel() {
  HUB75_I2S_CFG::i2s_pins gpio = {pins::R1, pins::G1, pins::B1, pins::R2, pins::G2,
                                  pins::B2, pins::A,  pins::B,  pins::C,  pins::D,
                                  pins::E,  pins::LAT, pins::OE, pins::CLK};
  HUB75_I2S_CFG cfg(panel::WIDTH, panel::HEIGHT, 1, gpio);
  cfg.double_buff = true;
  cfg.i2sspeed = HUB75_I2S_CFG::HZ_10M;  // safe on 20 cm jumpers (arch §11)
  cfg.clkphase = false;

  display = new MatrixPanel_I2S_DMA(cfg);
  display->begin();
  display->setBrightness8(96);
  display->clearScreen();
}

// Boot screen, drawn before Wi-Fi starts (001 R1.3).
void drawBootScreen() {
  const char* title = "radar";
  const char* version = "v" FW_VERSION;

  display->clearScreen();
  display->setTextWrap(false);

  display->setTextSize(2);
  display->setTextColor(display->color565(255, 170, 0));
  display->setCursor(ui::centerX(ui::textWidth(title, 2), panel::WIDTH), 20);
  display->print(title);

  display->setTextSize(1);
  display->setTextColor(display->color565(120, 120, 120));
  display->setCursor(ui::centerX(ui::textWidth(version), panel::WIDTH), 44);
  display->print(version);

  display->flipDMABuffer();
}

}  // namespace

void setup() {
  Serial.begin(115200);
  initPanel();
  drawBootScreen();
  Serial.printf("radar %s booted in %lu ms, PSRAM %u bytes\n", FW_VERSION, millis(),
                ESP.getPsramSize());
  Serial.println(protocol::hello("000000000000", FW_VERSION, {"scroll", "slide"}).c_str());
  Serial.printf("%u screens stored\n", static_cast<unsigned>(screenStore.size()));

  // Logic built and tested natively, wired up once the board is here (005, 008, 001/T4–T5).
  uint8_t mac[6];
  esp_read_mac(mac, ESP_MAC_WIFI_STA);
  setupui::Qr qr;
  setupui::encode(setupui::wifiQrText(setupui::apName(mac), setupui::apPassword(esp_random())), qr);
  Serial.printf("setup AP %s, QR %d modules, brightness level %u, backoff %lld ms, boot %d, image %d\n",
                setupui::apName(mac).c_str(), qr.size, display::driverLevel(60),
                static_cast<long long>(wifi::backoffMs(1)), static_cast<int>(triggers::onBoot(0).setup),
                static_cast<int>(ota::checkImage(false, false, millis())));
}

void loop() { delay(1000); }
