// Brightness, night schedule and power cap (001/T5): R5.1–R5.3, NFR1.
#include <unity.h>

#include "display.h"

using namespace display;

void setUp() {}
void tearDown() {}

static Night night(const char* start, const char* end, int pct, bool off) {
  Night n;
  n.enabled = true;
  n.startMin = parseHhmm(start);
  n.endMin = parseHhmm(end);
  n.brightness = pct;
  n.off = off;
  return n;
}

void test_parse_hhmm() {
  TEST_ASSERT_EQUAL(1380, parseHhmm("23:00"));
  TEST_ASSERT_EQUAL(0, parseHhmm("00:00"));
  TEST_ASSERT_EQUAL(-1, parseHhmm("24:00"));
  TEST_ASSERT_EQUAL(-1, parseHhmm("7:00"));
}

void test_R5_2_night_window_crossing_midnight() {
  Night n = night("23:00", "07:00", 10, false);
  TEST_ASSERT_FALSE(isNight(n, parseHhmm("22:59")));
  TEST_ASSERT_TRUE(isNight(n, parseHhmm("23:00")));
  TEST_ASSERT_TRUE(isNight(n, parseHhmm("03:00")));
  TEST_ASSERT_FALSE(isNight(n, parseHhmm("07:00")));
}

void test_R5_2_night_window_within_a_day_and_disabled() {
  Night n = night("13:00", "15:00", 10, false);
  TEST_ASSERT_TRUE(isNight(n, parseHhmm("14:00")));
  TEST_ASSERT_FALSE(isNight(n, parseHhmm("16:00")));
  n.enabled = false;
  TEST_ASSERT_FALSE(isNight(n, parseHhmm("14:00")));
}

void test_R5_1_gamma_keeps_low_levels_visible() {
  TEST_ASSERT_EQUAL_UINT8(0, driverLevel(0));
  TEST_ASSERT_EQUAL_UINT8(1, driverLevel(1));
  TEST_ASSERT_EQUAL_UINT8(255, driverLevel(100));
  TEST_ASSERT_TRUE(driverLevel(50) < 128);  // perceptual: half setting is well under half PWM
  for (int p = 1; p < 100; p++) TEST_ASSERT_TRUE(driverLevel(p) <= driverLevel(p + 1));
}

void test_R5_2_and_R5_3_night_brightness_and_off() {
  Night dim = night("23:00", "07:00", 10, false);
  Level day = level(60, dim, parseHhmm("12:00"), 100);
  Level nightLevel = level(60, dim, parseHhmm("01:00"), 100);
  TEST_ASSERT_FALSE(day.off);
  TEST_ASSERT_EQUAL_UINT8(driverLevel(60), day.driver);
  TEST_ASSERT_EQUAL_UINT8(driverLevel(10), nightLevel.driver);
  Level off = level(60, night("23:00", "07:00", 10, true), parseHhmm("01:00"), 100);
  TEST_ASSERT_TRUE(off.off);
}

void test_NFR1_screen_cap_from_the_service_wins() {
  Night none;
  TEST_ASSERT_EQUAL_UINT8(driverLevel(35), level(80, none, 600, 35).driver);
  TEST_ASSERT_EQUAL_UINT8(driverLevel(20), level(20, none, 600, 35).driver);
  TEST_ASSERT_TRUE(level(0, none, 600, 100).off);
}

int main() {
  UNITY_BEGIN();
  RUN_TEST(test_parse_hhmm);
  RUN_TEST(test_R5_2_night_window_crossing_midnight);
  RUN_TEST(test_R5_2_night_window_within_a_day_and_disabled);
  RUN_TEST(test_R5_1_gamma_keeps_low_levels_visible);
  RUN_TEST(test_R5_2_and_R5_3_night_brightness_and_off);
  RUN_TEST(test_NFR1_screen_cap_from_the_service_wins);
  return UNITY_END();
}
