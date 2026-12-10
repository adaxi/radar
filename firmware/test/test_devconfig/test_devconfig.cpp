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

int main() {
  UNITY_BEGIN();
  RUN_TEST(test_reads_the_services_config);
  RUN_TEST(test_missing_fields_keep_defaults);
  RUN_TEST(test_008_hello_reports_a_rollback_and_progress_messages);
  return UNITY_END();
}
