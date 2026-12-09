#include <unity.h>

#include "layout.h"

void setUp() {}
void tearDown() {}

void test_text_width_uses_6px_advance() {
  TEST_ASSERT_EQUAL_INT(30, ui::textWidth("radar"));
  TEST_ASSERT_EQUAL_INT(60, ui::textWidth("radar", 2));
  TEST_ASSERT_EQUAL_INT(0, ui::textWidth(""));
}

void test_center_x_centres_and_clamps() {
  TEST_ASSERT_EQUAL_INT(34, ui::centerX(60, 128));
  TEST_ASSERT_EQUAL_INT(0, ui::centerX(200, 128));
}

int main() {
  UNITY_BEGIN();
  RUN_TEST(test_text_width_uses_6px_advance);
  RUN_TEST(test_center_x_centres_and_clamps);
  return UNITY_END();
}
