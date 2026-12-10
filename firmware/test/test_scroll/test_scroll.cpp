// Transitions and scrolling (001/T4): R4.1 slide ≤ 500 ms, R4.2 scroll loops finish;
// 005 R5.4 offline dot. Numbers match service/test/shared/rotation.test.ts.
#include <unity.h>

#include <vector>

#include "display.h"

using namespace display;

void setUp() {}
void tearDown() {}

void test_R4_2_turn_is_extended_to_finish_the_scroll_loop() {
  TEST_ASSERT_EQUAL_UINT32(16000, extendForScroll(10000, 256, 128, 32));  // 8 s loops
  TEST_ASSERT_EQUAL_UINT32(16000, extendForScroll(16000, 256, 128, 32));
  TEST_ASSERT_EQUAL_UINT32(10000, extendForScroll(10000, 120, 120, 32));  // fits: no scroll
  TEST_ASSERT_EQUAL_UINT32(10000, extendForScroll(10000, 256, 128, 0));   // static
  TEST_ASSERT_EQUAL_UINT32(10000, extendForScroll(10000, 100, 98, 20));   // 5 s loops
}

static std::vector<uint16_t> filled(uint16_t v) { return std::vector<uint16_t>(W * H, v); }

void test_R4_1_slide_moves_old_up_new_in_from_below_and_ends_by_300_ms() {
  auto prev = filled(1), next = filled(2), out = filled(0);
  TEST_ASSERT_FALSE(slide(prev.data(), next.data(), 0, out.data()));
  TEST_ASSERT_EQUAL_UINT16(1, out[(H - 1) * W]);  // start: all old

  TEST_ASSERT_FALSE(slide(prev.data(), next.data(), 150, out.data()));
  // Halfway in time, ease-out: 1-(0.5)^3 = 87.5 % moved → 56 rows of the new screen.
  TEST_ASSERT_EQUAL_UINT16(1, out[7 * W]);
  TEST_ASSERT_EQUAL_UINT16(2, out[8 * W]);

  TEST_ASSERT_TRUE(slide(prev.data(), next.data(), SLIDE_MS, out.data()));
  TEST_ASSERT_EQUAL_UINT16(2, out[0]);
  TEST_ASSERT_TRUE(SLIDE_MS <= 500);
}

void test_R4_1_slide_keeps_row_content_in_place() {
  std::vector<uint16_t> prev(W * H), next(W * H), out(W * H);
  for (int y = 0; y < H; y++)
    for (int x = 0; x < W; x++) {
      prev[y * W + x] = static_cast<uint16_t>(y);
      next[y * W + x] = static_cast<uint16_t>(1000 + y);
    }
  slide(prev.data(), next.data(), 150, out.data());
  TEST_ASSERT_EQUAL_UINT16(56, out[0]);           // old row 56 now at the top
  TEST_ASSERT_EQUAL_UINT16(1000, out[8 * W]);     // new row 0 right below it
  TEST_ASSERT_EQUAL_UINT16(1055, out[63 * W]);
}

void test_005_R5_4_offline_dot() {
  auto f = filled(0);
  offlineDot(f.data(), Offline::None);
  TEST_ASSERT_EQUAL_UINT16(0, f[W - 1]);
  offlineDot(f.data(), Offline::Service);
  TEST_ASSERT_EQUAL_HEX16(0xFD40, f[W - 1]);
  TEST_ASSERT_EQUAL_HEX16(0xFD40, f[W + W - 2]);
  TEST_ASSERT_EQUAL_HEX16(0, f[W - 3]);
  offlineDot(f.data(), Offline::Internet);
  TEST_ASSERT_EQUAL_HEX16(0xF800, f[W - 1]);
}

int main() {
  UNITY_BEGIN();
  RUN_TEST(test_R4_2_turn_is_extended_to_finish_the_scroll_loop);
  RUN_TEST(test_R4_1_slide_moves_old_up_new_in_from_below_and_ends_by_300_ms);
  RUN_TEST(test_R4_1_slide_keeps_row_content_in_place);
  RUN_TEST(test_005_R5_4_offline_dot);
  return UNITY_END();
}
