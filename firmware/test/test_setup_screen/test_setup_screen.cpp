// Setup screen (005/T3 logic): R1.2 QR + name + password, R1.9 link QR, NFR3 password.
#include <unity.h>

#include <fstream>

#include "setup_screen.h"

using namespace setupui;

void setUp() {}
void tearDown() {}

void test_R1_2_access_point_name_from_the_mac() {
  const uint8_t mac[6] = {0x24, 0x6f, 0x28, 0x00, 0x1a, 0x2b};
  TEST_ASSERT_EQUAL_STRING("radar-1A2B", apName(mac).c_str());
}

void test_NFR3_password_is_always_8_digits() {
  TEST_ASSERT_EQUAL_STRING("00000042", apPassword(42).c_str());
  TEST_ASSERT_EQUAL_STRING("94967295", apPassword(4294967295u).c_str());
}

void test_R1_2_wifi_qr_text_escapes_special_characters() {
  TEST_ASSERT_EQUAL_STRING("WIFI:T:WPA;S:radar-1A2B;P:12345678;;", wifiQrText("radar-1A2B", "12345678").c_str());
  TEST_ASSERT_EQUAL_STRING("WIFI:T:WPA;S:a\\;b\\,c;P:x\\:y\\\\z\\\";;", wifiQrText("a;b,c", "x:y\\z\"").c_str());
}

/** A finder pattern: 7×7 dark ring, light ring, 3×3 dark centre. */
static bool finderAt(const Qr& q, int x0, int y0) {
  for (int y = 0; y < 7; y++)
    for (int x = 0; x < 7; x++) {
      bool ring = x == 0 || y == 0 || x == 6 || y == 6;
      bool centre = x >= 2 && x <= 4 && y >= 2 && y <= 4;
      if (q.dark(x0 + x, y0 + y) != (ring || centre)) return false;
    }
  return true;
}

void test_R1_2_wifi_qr_is_version_3_and_fills_the_panel_height_at_2x() {
  Qr q;
  TEST_ASSERT_TRUE(encode(wifiQrText("radar-1A2B", "12345678"), q));
  TEST_ASSERT_EQUAL(29, q.size);  // version 3 (design)
  TEST_ASSERT_TRUE(finderAt(q, 0, 0));
  TEST_ASSERT_TRUE(finderAt(q, 22, 0));
  TEST_ASSERT_TRUE(finderAt(q, 0, 22));
  for (int i = 8; i < 21; i++) TEST_ASSERT_EQUAL(i % 2 == 0, q.dark(i, 6));  // timing pattern

  std::vector<uint16_t> frame(128 * 64, 0x1234);
  TEST_ASSERT_EQUAL(64, draw(q, frame.data(), 0, 0, 64, 0xFFFF));
  // 3 px lit margin, then 2×2 px modules: the top-left finder starts dark at (3,3).
  TEST_ASSERT_EQUAL_HEX16(0xFFFF, frame[2 * 128 + 2]);
  TEST_ASSERT_EQUAL_HEX16(0x0000, frame[3 * 128 + 3]);
  TEST_ASSERT_EQUAL_HEX16(0x0000, frame[4 * 128 + 4]);
  TEST_ASSERT_EQUAL_HEX16(0xFFFF, frame[5 * 128 + 5]);  // light ring of the finder
  TEST_ASSERT_EQUAL_HEX16(0x1234, frame[0 * 128 + 64]); // nothing drawn right of the QR

  // Written for a one-off check with a real QR reader (not part of the assertions).
  std::ofstream pgm(".pio/setup-qr.pgm", std::ios::binary);
  pgm << "P5 128 64 255\n";
  for (uint16_t p : frame) pgm.put(static_cast<char>(p == 0xFFFF ? 255 : 0));
}

void test_R1_9_service_link_qr_fits_in_the_panel() {
  Qr q;
  TEST_ASSERT_TRUE(encode("https://radar.example.com/d/dev_c99743bb20611d4b6664", q));
  std::vector<uint16_t> frame(128 * 64, 0);
  TEST_ASSERT_TRUE(draw(q, frame.data(), 0, 0, 64, 0xFFFF) > 0);
}

void test_too_long_text_is_refused() {
  Qr q;
  TEST_ASSERT_FALSE(encode(std::string(300, 'x'), q));
}

int main() {
  UNITY_BEGIN();
  RUN_TEST(test_R1_2_access_point_name_from_the_mac);
  RUN_TEST(test_NFR3_password_is_always_8_digits);
  RUN_TEST(test_R1_2_wifi_qr_text_escapes_special_characters);
  RUN_TEST(test_R1_2_wifi_qr_is_version_3_and_fills_the_panel_height_at_2x);
  RUN_TEST(test_R1_9_service_link_qr_fits_in_the_panel);
  RUN_TEST(test_too_long_text_is_refused);
  return UNITY_END();
}
