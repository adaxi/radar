// Wi-Fi state machine and saved networks (005/T2, T5): R2.1–R2.3, R3.1, R3.2, R3.4.
#include <unity.h>

#include "wifi.h"

using namespace wifi;

void setUp() {}
void tearDown() {}

static const int64_t MIN = 60'000;

static Saved net(const char* ssid, int64_t lastOk = 0, bool fromService = false) {
  Saved s;
  s.ssid = ssid;
  s.psk = "pw";
  s.lastOk = lastOk;
  s.fromService = fromService;
  return s;
}

void test_R2_1_keeps_8_networks_dropping_the_one_unused_longest() {
  std::vector<Saved> saved;
  for (int i = 0; i < 8; i++) remember(saved, net(("n" + std::to_string(i)).c_str(), 100 + i));
  saved[3].lastOk = 1;  // n3 unused the longest
  remember(saved, net("new"));
  TEST_ASSERT_EQUAL(8, saved.size());
  for (auto& s : saved) TEST_ASSERT_TRUE(s.ssid != "n3");
  TEST_ASSERT_EQUAL_STRING("new", saved.back().ssid.c_str());
}

void test_remember_updates_the_password_of_a_known_network() {
  std::vector<Saved> saved{net("home")};
  Saved n = net("home");
  n.psk = "new";
  remember(saved, n);
  TEST_ASSERT_EQUAL(1, saved.size());
  TEST_ASSERT_EQUAL_STRING("new", saved[0].psk.c_str());
}

void test_R2_2_tries_saved_networks_in_range_strongest_first() {
  std::vector<Saved> saved{net("a"), net("b"), net("c")};
  auto c = candidates(saved, {{"x", -30}, {"c", -70}, {"a", -50}, {"c", -60}});
  TEST_ASSERT_EQUAL(2, c.size());
  TEST_ASSERT_EQUAL_STRING("a", c[0].ssid.c_str());
  TEST_ASSERT_EQUAL_STRING("c", c[1].ssid.c_str());
}

void test_R2_3_service_list_adds_updates_and_removes_only_its_own() {
  std::vector<Saved> saved{net("old", 5, true), net("portal"), net("kept", 0, true)};
  merge(saved, {net("kept"), net("new-home")});
  std::vector<std::string> names;
  for (auto& s : saved) names.push_back(s.ssid);
  TEST_ASSERT_EQUAL(3, names.size());
  TEST_ASSERT_EQUAL_STRING("portal", names[0].c_str());  // added on the portal: stays
  TEST_ASSERT_EQUAL_STRING("kept", names[1].c_str());
  TEST_ASSERT_EQUAL_STRING("new-home", names[2].c_str());
  TEST_ASSERT_TRUE(saved[2].fromService);
}

void test_joined_records_last_success() {
  std::vector<Saved> saved{net("home")};
  joined(saved, "home", 42);
  TEST_ASSERT_EQUAL_INT64(42, saved[0].lastOk);
}

void test_online_when_joined_and_back_to_connecting_when_lost() {
  State s = boot(0, false);
  TEST_ASSERT_EQUAL(static_cast<int>(Mode::Connecting), static_cast<int>(s.mode));
  s = step(s, {true, false}, 1000);
  TEST_ASSERT_EQUAL(static_cast<int>(Mode::Online), static_cast<int>(s.mode));
  s = step(s, {false, false}, 2000);
  TEST_ASSERT_EQUAL(static_cast<int>(Mode::Connecting), static_cast<int>(s.mode));
  TEST_ASSERT_EQUAL_INT64(2000, s.since);
}

void test_R3_1_no_network_for_2_minutes_enters_setup() {
  State s = boot(0, false);
  s = step(s, {}, 2 * MIN - 1);
  TEST_ASSERT_EQUAL(static_cast<int>(Mode::Connecting), static_cast<int>(s.mode));
  s = step(s, {}, 2 * MIN);
  TEST_ASSERT_EQUAL(static_cast<int>(Mode::Setup), static_cast<int>(s.mode));
  TEST_ASSERT_EQUAL(static_cast<int>(Reason::NoNetwork), static_cast<int>(s.reason));
}

void test_R3_2_saved_network_back_leaves_setup_only_when_portal_idle() {
  State s = enterSetup(boot(0, false), Reason::NoNetwork, 0);
  s = portalUsed(s, 10 * MIN);
  s = step(s, {true, false}, 11 * MIN);  // rejoined, but someone is on the page
  TEST_ASSERT_EQUAL(static_cast<int>(Mode::Setup), static_cast<int>(s.mode));
  s = step(s, {true, false}, 12 * MIN);  // idle for 2 min
  TEST_ASSERT_EQUAL(static_cast<int>(Mode::Online), static_cast<int>(s.mode));
}

void test_R3_2_a_saved_network_that_refuses_us_does_not_end_setup() {
  State s = enterSetup(boot(0, false), Reason::NoNetwork, 0);
  for (int64_t t = MIN; t < 60 * MIN; t += MIN) s = step(s, {false, false}, t);  // in range, wrong password
  TEST_ASSERT_EQUAL(static_cast<int>(Mode::Setup), static_cast<int>(s.mode));
}

void test_R1_5_submitted_credentials_go_online() {
  State s = enterSetup(boot(0, false), Reason::NoNetwork, 0);
  s = step(s, {true, true}, 1000);
  TEST_ASSERT_EQUAL(static_cast<int>(Mode::Online), static_cast<int>(s.mode));
}

void test_R3_4_forced_setup_ignores_the_usual_network_and_ends_after_10_idle_minutes() {
  State s = enterSetup(boot(0, false), Reason::BootButton, 0);
  s = step(s, {true, false}, 5 * MIN);  // the home network is right there: stay
  TEST_ASSERT_EQUAL(static_cast<int>(Mode::Setup), static_cast<int>(s.mode));
  s = portalUsed(s, 6 * MIN);
  s = step(s, {true, false}, 15 * MIN);
  TEST_ASSERT_EQUAL(static_cast<int>(Mode::Setup), static_cast<int>(s.mode));  // 9 min since last use
  s = step(s, {true, false}, 16 * MIN);
  TEST_ASSERT_EQUAL(static_cast<int>(Mode::Connecting), static_cast<int>(s.mode));
}

void test_R3_3_power_cycle_boot_starts_in_forced_setup() {
  State s = boot(0, true);
  TEST_ASSERT_EQUAL(static_cast<int>(Mode::Setup), static_cast<int>(s.mode));
  TEST_ASSERT_EQUAL(static_cast<int>(Reason::PowerCycles), static_cast<int>(s.reason));
}

int main() {
  UNITY_BEGIN();
  RUN_TEST(test_R2_1_keeps_8_networks_dropping_the_one_unused_longest);
  RUN_TEST(test_remember_updates_the_password_of_a_known_network);
  RUN_TEST(test_R2_2_tries_saved_networks_in_range_strongest_first);
  RUN_TEST(test_R2_3_service_list_adds_updates_and_removes_only_its_own);
  RUN_TEST(test_joined_records_last_success);
  RUN_TEST(test_online_when_joined_and_back_to_connecting_when_lost);
  RUN_TEST(test_R3_1_no_network_for_2_minutes_enters_setup);
  RUN_TEST(test_R3_2_saved_network_back_leaves_setup_only_when_portal_idle);
  RUN_TEST(test_R3_2_a_saved_network_that_refuses_us_does_not_end_setup);
  RUN_TEST(test_R1_5_submitted_credentials_go_online);
  RUN_TEST(test_R3_4_forced_setup_ignores_the_usual_network_and_ends_after_10_idle_minutes);
  RUN_TEST(test_R3_3_power_cycle_boot_starts_in_forced_setup);
  return UNITY_END();
}
