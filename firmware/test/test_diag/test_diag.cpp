// Serial log state lines (005/T8): R7.1, R7.3, R7.4.
#include <unity.h>

#include "diag.h"

using namespace diag;

void setUp() {}
void tearDown() {}

static Snapshot base() {
  Snapshot s;
  s.wifi = "online";
  s.network = "Home 192.168.1.33";
  s.link = "online";
  s.deviceId = "d_1";
  s.screen = "weather";
  return s;
}

void test_R7_1_nothing_when_unchanged() {
  TEST_ASSERT_EQUAL(0, changes(base(), base(), false).size());
}

void test_R7_1_one_line_per_change() {
  Snapshot a = base(), b = base();
  b.wifi = "setup (boot button)";
  b.network = "";
  b.offline = "no internet";
  auto lines = changes(a, b, false);
  TEST_ASSERT_EQUAL(3, lines.size());
  TEST_ASSERT_EQUAL_STRING("wifi: setup (boot button)", lines[0].c_str());
  TEST_ASSERT_EQUAL_STRING("network: left", lines[1].c_str());
  TEST_ASSERT_EQUAL_STRING("offline indicator: no internet", lines[2].c_str());
}

void test_R7_1_pairing_code_and_online() {
  Snapshot a = base(), b = base();
  a.link = "connecting";
  b.link = "pairing";
  b.pairCode = "4F7K2Q";
  TEST_ASSERT_EQUAL_STRING("service: pairing, code 4F7K2Q", changes(a, b, false)[0].c_str());
  Snapshot c = b;
  c.pairCode = "9XJ3PL";  // a new code while still pairing is still news
  TEST_ASSERT_EQUAL_STRING("service: pairing, code 9XJ3PL", changes(b, c, false)[0].c_str());
  TEST_ASSERT_EQUAL_STRING("service: online as d_1", changes(c, base(), false)[0].c_str());
}

void test_R7_1_update_progress_and_countdown() {
  Snapshot a = base(), b = base();
  b.updating = "0.2.0";
  b.updatePct = 40;
  b.countdown = 3;
  auto lines = changes(a, b, false);
  TEST_ASSERT_EQUAL(2, lines.size());
  TEST_ASSERT_EQUAL_STRING("boot button: setup in 3 s", lines[0].c_str());
  TEST_ASSERT_EQUAL_STRING("update 0.2.0: 40 %", lines[1].c_str());
  TEST_ASSERT_EQUAL_STRING("update: none running", changes(b, a, false)[1].c_str());
}

void test_R7_3_R7_4_setup_password_only_on_bench_build() {
  Snapshot a = base(), b = base();
  b.apName = "radar-4c84";
  b.apPassword = "k7m2p9q4";
  std::string shipped = changes(a, b, false)[0];
  TEST_ASSERT_EQUAL_STRING("setup access point: radar-4c84, password on the panel", shipped.c_str());
  TEST_ASSERT_TRUE(shipped.find("k7m2p9q4") == std::string::npos);
  TEST_ASSERT_EQUAL_STRING("setup access point: radar-4c84, password k7m2p9q4", changes(a, b, true)[0].c_str());
  TEST_ASSERT_EQUAL_STRING("setup access point: off", changes(b, a, false)[0].c_str());
}

int main() {
  UNITY_BEGIN();
  RUN_TEST(test_R7_1_nothing_when_unchanged);
  RUN_TEST(test_R7_1_one_line_per_change);
  RUN_TEST(test_R7_1_pairing_code_and_online);
  RUN_TEST(test_R7_1_update_progress_and_countdown);
  RUN_TEST(test_R7_3_R7_4_setup_password_only_on_bench_build);
  return UNITY_END();
}
