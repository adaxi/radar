// Reading the service's `config` (005/T5, arch §6) from the sample the service itself
// writes (testdata/protocol/messages.jsonl, service/tools/export-protocol-fixtures.ts);
// and the device → service messages added for 008 (rolled_back_from, ota.progress).
#include <unity.h>

#include <filesystem>
#include <fstream>

#include "devconfig.h"
#include "protocol.h"

namespace fs = std::filesystem;

void setUp() {}
void tearDown() {}

static std::string configLine() {
  for (fs::path dir : {fs::path("../testdata/protocol"), fs::path("testdata/protocol")}) {
    std::ifstream in(dir / "messages.jsonl");
    for (std::string line; std::getline(in, line);)
      if (line.find("\"type\":\"config\"") != std::string::npos) return line;
  }
  TEST_FAIL_MESSAGE("no config sample");
  return "";
}

void test_reads_the_services_config() {
  std::string line = configLine();
  protocol::Message m;
  TEST_ASSERT_TRUE(protocol::parse(line.data(), line.size(), m));
  devconfig::Config c;
  TEST_ASSERT_TRUE(devconfig::parse(m.doc.as<JsonVariantConst>(), c));
  TEST_ASSERT_EQUAL_STRING("<+01>-1<+02>,M3.5.0/2,M10.5.0/3", c.tzPosix.c_str());  // 005 R6.2
  TEST_ASSERT_EQUAL(60, c.brightness);
  TEST_ASSERT_TRUE(c.night.enabled);
  TEST_ASSERT_EQUAL(23 * 60, c.night.startMin);
  TEST_ASSERT_EQUAL(7 * 60, c.night.endMin);
  TEST_ASSERT_EQUAL(10, c.night.brightness);
  TEST_ASSERT_EQUAL_UINT32(10000, c.durationMs);
  TEST_ASSERT_EQUAL(3 * 60, c.updateStartMin);
  TEST_ASSERT_EQUAL(5 * 60, c.updateEndMin);
  TEST_ASSERT_EQUAL(1, c.wifi.size());
  TEST_ASSERT_EQUAL_STRING("home", c.wifi[0].ssid.c_str());
  TEST_ASSERT_TRUE(c.wifi[0].fromService);
  // 011 R1.1: the sample sets 10 MHz, blanking 3, inverted clock.
  TEST_ASSERT_EQUAL(10, c.panel.clockMhz);
  TEST_ASSERT_EQUAL(3, c.panel.latchBlanking);
  TEST_ASSERT_TRUE(c.panel.clockInverted);
}

void test_missing_fields_keep_defaults() {
  JsonDocument d;
  deserializeJson(d, "{}");
  devconfig::Config c;
  TEST_ASSERT_TRUE(devconfig::parse(d.as<JsonVariantConst>(), c));
  TEST_ASSERT_EQUAL_STRING("UTC0", c.tzPosix.c_str());
  TEST_ASSERT_FALSE(c.night.enabled);
  deserializeJson(d, "[1]");
  TEST_ASSERT_FALSE(devconfig::parse(d.as<JsonVariantConst>(), c));
}

void test_008_hello_reports_a_rollback_and_progress_messages() {
  JsonDocument d;
  deserializeJson(d, protocol::hello("aabbccddeeff", "0.1.0", {"scroll"}, "0.2.0"));
  TEST_ASSERT_EQUAL_STRING("0.2.0", d["rolled_back_from"] | "");
  deserializeJson(d, protocol::hello("aabbccddeeff", "0.1.0", {}));
  TEST_ASSERT_TRUE(d["rolled_back_from"].isNull());
  deserializeJson(d, protocol::otaProgress("0.2.0", 140));
  TEST_ASSERT_EQUAL_STRING("ota.progress", d["type"] | "");
  TEST_ASSERT_EQUAL(100, d["pct"] | 0);
}

// 011 R1.1, R1.3: panel timing from the config; defaults are what 0.2.2 hard-coded.
void test_011_R1_1_panel_defaults_and_values() {
  devconfig::Panel d = devconfig::panelOf("{}");
  TEST_ASSERT_EQUAL(8, d.clockMhz);
  TEST_ASSERT_EQUAL(0, d.latchBlanking);
  TEST_ASSERT_FALSE(d.clockInverted);
  TEST_ASSERT_TRUE(devconfig::same(d, devconfig::Panel{}));
  devconfig::Panel p = devconfig::panelOf(R"({"panel":{"clock_mhz":20,"latch_blanking":6,"clock_phase":"inverted"}})");
  TEST_ASSERT_EQUAL(20, p.clockMhz);
  TEST_ASSERT_EQUAL(6, p.latchBlanking);
  TEST_ASSERT_TRUE(p.clockInverted);
  TEST_ASSERT_FALSE(devconfig::same(p, d));
  // Not valid JSON (an empty or damaged file): the defaults.
  TEST_ASSERT_TRUE(devconfig::same(devconfig::panelOf(""), d));
  TEST_ASSERT_TRUE(devconfig::same(devconfig::panelOf("{\"panel\":"), d));
}

void test_011_R1_1_values_not_offered_fall_back() {
  devconfig::Panel p = devconfig::panelOf(R"({"panel":{"clock_mhz":12,"latch_blanking":40,"clock_phase":"sideways"}})");
  TEST_ASSERT_EQUAL(8, p.clockMhz);
  TEST_ASSERT_EQUAL(8, p.latchBlanking);
  TEST_ASSERT_FALSE(p.clockInverted);
  TEST_ASSERT_EQUAL(0, devconfig::panelOf(R"({"panel":{"latch_blanking":-3}})").latchBlanking);
}

void test_011_R1_1_auto_blanking_is_the_drivers_own() {
  devconfig::Panel p;
  for (int mhz : {8, 10}) {
    p.clockMhz = mhz;
    TEST_ASSERT_EQUAL(4, devconfig::effectiveLatch(p));
  }
  for (int mhz : {16, 20}) {
    p.clockMhz = mhz;
    TEST_ASSERT_EQUAL(8, devconfig::effectiveLatch(p));
  }
  p.latchBlanking = 2;
  TEST_ASSERT_EQUAL(2, devconfig::effectiveLatch(p));
}

void test_011_R1_5_describes_the_timing_for_the_revert_note() {
  devconfig::Panel p;
  TEST_ASSERT_EQUAL_STRING("8 MHz, blanking 4 (auto), clock normal", devconfig::describe(p).c_str());
  p.clockMhz = 16;
  p.latchBlanking = 3;
  p.clockInverted = true;
  TEST_ASSERT_EQUAL_STRING("16 MHz, blanking 3, clock inverted", devconfig::describe(p).c_str());
}

int main() {
  UNITY_BEGIN();
  RUN_TEST(test_reads_the_services_config);
  RUN_TEST(test_missing_fields_keep_defaults);
  RUN_TEST(test_008_hello_reports_a_rollback_and_progress_messages);
  RUN_TEST(test_011_R1_1_panel_defaults_and_values);
  RUN_TEST(test_011_R1_1_values_not_offered_fall_back);
  RUN_TEST(test_011_R1_1_auto_blanking_is_the_drivers_own);
  RUN_TEST(test_011_R1_5_describes_the_timing_for_the_revert_note);
  return UNITY_END();
}
