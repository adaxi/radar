// Reconnecting to the service (005/T5): R5.2 backoff 1 s doubling, capped at 5 min.
#include <unity.h>

#include "wifi.h"

void setUp() {}
void tearDown() {}

void test_R5_2_backoff_doubles_from_1_s_and_caps_at_5_min() {
  TEST_ASSERT_EQUAL_INT64(0, wifi::backoffMs(0));
  TEST_ASSERT_EQUAL_INT64(1000, wifi::backoffMs(1));
  TEST_ASSERT_EQUAL_INT64(2000, wifi::backoffMs(2));
  TEST_ASSERT_EQUAL_INT64(4000, wifi::backoffMs(3));
  TEST_ASSERT_EQUAL_INT64(256000, wifi::backoffMs(9));
  TEST_ASSERT_EQUAL_INT64(300000, wifi::backoffMs(10));
  TEST_ASSERT_EQUAL_INT64(300000, wifi::backoffMs(1000));
}

int main() {
  UNITY_BEGIN();
  RUN_TEST(test_R5_2_backoff_doubles_from_1_s_and_caps_at_5_min);
  return UNITY_END();
}
