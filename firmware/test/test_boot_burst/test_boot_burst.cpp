// Forcing setup mode by hand (005/T4): R3.3 power cycles, R3.5 BOOT button.
#include <unity.h>

#include "triggers.h"

using namespace triggers;

void setUp() {}
void tearDown() {}

void test_R3_3_third_short_boot_enters_setup_and_resets_the_counter() {
  Burst b = onBoot(0, true);
  TEST_ASSERT_FALSE(b.setup);
  b = onBoot(b.store, true);
  TEST_ASSERT_FALSE(b.setup);
  b = onBoot(b.store, true);
  TEST_ASSERT_TRUE(b.setup);
  TEST_ASSERT_EQUAL_UINT8(0, b.store);
}

void test_R3_3_crashes_and_restarts_are_not_power_cycles() {
  Burst b = onBoot(0, true);
  b = onBoot(b.store, true);
  b = onBoot(b.store, false);  // a crash restart: the burst is over, no setup mode
  TEST_ASSERT_FALSE(b.setup);
  TEST_ASSERT_EQUAL_UINT8(0, b.store);
  b = onBoot(b.store, true);
  TEST_ASSERT_FALSE(b.setup);
}

void test_R3_3_a_boot_that_stays_up_10_s_ends_the_burst() {
  TEST_ASSERT_FALSE(burstOver(9'999));
  TEST_ASSERT_TRUE(burstOver(10'000));
}

void test_R3_3_garbage_in_nvs_counts_as_a_first_boot() {
  TEST_ASSERT_EQUAL_UINT8(1, onBoot(200, true).store);
}

void test_R3_5_hold_shows_countdown_after_2_s_and_fires_once_at_5_s() {
  Hold h;
  Press p = sample(h, true, 1000);
  TEST_ASSERT_EQUAL(0, p.countdown);
  p = sample(p.hold, true, 2500);  // 1.5 s held
  TEST_ASSERT_EQUAL(0, p.countdown);
  p = sample(p.hold, true, 3000);  // 2 s: countdown starts
  TEST_ASSERT_EQUAL(3, p.countdown);
  p = sample(p.hold, true, 5100);
  TEST_ASSERT_EQUAL(1, p.countdown);
  TEST_ASSERT_FALSE(p.setup);
  p = sample(p.hold, true, 6000);
  TEST_ASSERT_TRUE(p.setup);
  p = sample(p.hold, true, 9000);  // still held: no second trigger
  TEST_ASSERT_FALSE(p.setup);
}

void test_R3_5_releasing_early_cancels() {
  Press p = sample(Hold{}, true, 0);
  p = sample(p.hold, true, 4000);
  p = sample(p.hold, false, 4500);
  p = sample(p.hold, true, 5000);
  p = sample(p.hold, true, 6000);
  TEST_ASSERT_FALSE(p.setup);
}

int main() {
  UNITY_BEGIN();
  RUN_TEST(test_R3_3_third_short_boot_enters_setup_and_resets_the_counter);
  RUN_TEST(test_R3_3_crashes_and_restarts_are_not_power_cycles);
  RUN_TEST(test_R3_3_a_boot_that_stays_up_10_s_ends_the_burst);
  RUN_TEST(test_R3_3_garbage_in_nvs_counts_as_a_first_boot);
  RUN_TEST(test_R3_5_hold_shows_countdown_after_2_s_and_fires_once_at_5_s);
  RUN_TEST(test_R3_5_releasing_early_cancels);
  return UNITY_END();
}
