// Screens the device draws itself (001 R1.3, R2.4; 005 R1.2, R1.5, R1.9, R3.5, R4.4;
// 007 R6.1; 008 R1.5, R3.2), compared with approved images in test/golden/.
// UPDATE_GOLDEN=1 rewrites them; a missing image is written on first run.
#include <unity.h>

#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <sstream>

#include "device_screens.h"

namespace fs = std::filesystem;
using namespace devscreens;

void setUp() {}
void tearDown() {}

static fs::path goldenDir() {
  for (fs::path d : {fs::path("test/golden"), fs::path("firmware/test/golden")})
    if (fs::exists(d)) return d;
  return "test/golden";
}

static void expectGolden(const char* name, const ui::Canvas& c) {
  fs::path file = goldenDir() / (std::string(name) + ".rgb565");
  std::string got(reinterpret_cast<const char*>(c.px), sizeof(c.px));
  if (std::getenv("UPDATE_GOLDEN") || !fs::exists(file)) {
    std::ofstream(file, std::ios::binary) << got;
    return;
  }
  std::ifstream in(file, std::ios::binary);
  std::stringstream want;
  want << in.rdbuf();
  TEST_ASSERT_TRUE_MESSAGE(got == want.str(), (std::string(name) + ".rgb565 differs (UPDATE_GOLDEN=1 to accept)").c_str());
}

static ui::Canvas c;

void test_text_matches_the_service_font() {
  c.clear();
  TEST_ASSERT_EQUAL(30, c.text("radar", 0, 0, ui::WHITE));
  TEST_ASSERT_EQUAL(12, ui::measure("°→"));  // two characters, not five bytes
  c.clear();
  c.text("A", 0, 0, ui::WHITE);  // "A" row 0 is 0x20: one pixel at x=2
  TEST_ASSERT_EQUAL_HEX16(ui::WHITE, c.px[2]);
  TEST_ASSERT_EQUAL_HEX16(0, c.px[1]);
}

void test_long_lines_are_shortened_by_whole_characters() {
  TEST_ASSERT_EQUAL_STRING("short", ui::fit("short").c_str());
  std::string cut = ui::fit("Caf\xc3\xa9-Wi-Fi-Bruxelles-Centre-Gare");  // "é" is 2 bytes
  TEST_ASSERT_EQUAL(ui::W - 2, ui::measure(cut));  // 21 characters: 19 + ".."
  TEST_ASSERT_EQUAL_STRING("Caf\xc3\xa9-Wi-Fi-Bruxelle..", cut.c_str());
  TEST_ASSERT_EQUAL_STRING("ab\xc2\xb0..", ui::fit("ab\xc2\xb0" "cdefgh", 30).c_str());  // keeps "°" whole
}

void test_001_R1_3_boot() {
  boot(c, "0.1.0");
  expectGolden("boot", c);
}

void test_001_R2_4_status_and_connecting() {
  status(c, "14:35", "no screens yet");
  expectGolden("status", c);
  status(c, "radar", "connecting...");
  expectGolden("connecting", c);
}

void test_005_R4_4_pairing_code() {
  pairing(c, "K7MXQ4");
  expectGolden("pairing", c);
}

void test_007_R6_1_identify_pattern() {
  pattern(c);
  expectGolden("pattern", c);
}

void test_005_R1_2_setup_screen_fits_next_to_the_qr() {
  setupui::Qr qr;
  TEST_ASSERT_TRUE(setupui::encode(setupui::wifiQrText("radar-1A2B", "12345678"), qr));
  setupWifi(c, qr, "radar-1A2B", "12345678");
  expectGolden("setup-wifi", c);
  TEST_ASSERT_TRUE(67 + ui::measure("radar-1A2B") <= ui::W);
  TEST_ASSERT_TRUE(67 + ui::measure("Password") <= ui::W);
}

void test_005_R1_5_join_results() {
  setupJoin(c, Join::Trying, "Proximus-Home-5G");
  expectGolden("setup-trying", c);
  setupJoin(c, Join::WrongPassword, "Proximus-Home-5G");
  expectGolden("setup-wrong-password", c);
  setupJoin(c, Join::Failed, "a-network-name-that-is-much-too-long");
  expectGolden("setup-failed", c);
}

void test_005_R1_9_service_link_qr() {
  setupui::Qr qr;
  TEST_ASSERT_TRUE(setupui::encode("https://radar.example.com/d/dev_c99743bb20611d4b6664", qr));
  setupDone(c, qr);
  expectGolden("setup-done", c);
}

void test_005_R3_5_boot_button_countdown() {
  bootCountdown(c, 3);
  expectGolden("countdown", c);
}

void test_008_R1_5_update_progress() {
  updating(c, "0.2.0", 40);
  expectGolden("updating", c);
  updating(c, "0.2.0", 250);  // clamped
  TEST_ASSERT_EQUAL_HEX16(ui::ORANGE, c.px[40 * ui::W + 113]);
}

void test_008_R3_2_safe_mode() {
  safeMode(c);
  expectGolden("safe-mode", c);
}

int main() {
  UNITY_BEGIN();
  RUN_TEST(test_text_matches_the_service_font);
  RUN_TEST(test_long_lines_are_shortened_by_whole_characters);
  RUN_TEST(test_001_R1_3_boot);
  RUN_TEST(test_001_R2_4_status_and_connecting);
  RUN_TEST(test_005_R4_4_pairing_code);
  RUN_TEST(test_007_R6_1_identify_pattern);
  RUN_TEST(test_005_R1_2_setup_screen_fits_next_to_the_qr);
  RUN_TEST(test_005_R1_5_join_results);
  RUN_TEST(test_005_R1_9_service_link_qr);
  RUN_TEST(test_005_R3_5_boot_button_countdown);
  RUN_TEST(test_008_R1_5_update_progress);
  RUN_TEST(test_008_R3_2_safe_mode);
  return UNITY_END();
}
