// Runs every scenario in testdata/rotation/ against the firmware rotation (001/T3,
// 009 NFR1). The browser emulator's TypeScript rotation runs the same files.
#include <ArduinoJson.h>
#include <unity.h>

#include <algorithm>
#include <filesystem>
#include <fstream>
#include <sstream>

#include "rotation.h"

using rotation::Class;
using rotation::Screen;

namespace fs = std::filesystem;

void setUp() {}
void tearDown() {}

static fs::path scenarioDir() {
  // Tests run from the firmware/ project directory.
  for (fs::path p : {fs::path("../testdata/rotation"), fs::path("testdata/rotation")})
    if (fs::exists(p)) return p;
  return {};
}

static Screen parseScreen(JsonObjectConst o) {
  Screen s;
  s.id = o["id"].as<std::string>();
  std::string cls = o["class"] | "normal";
  s.cls = cls == "priority" ? Class::Priority : cls == "event" ? Class::Event : Class::Normal;
  s.withPriority = o["with_priority"] | false;
  s.durationMs = o["duration_ms"] | 10000;
  s.expiresAt = o["expires_at"] | static_cast<int64_t>(1000000000000);
  s.staleStyle = o["stale_style"] | false;
  return s;
}

static int checked = 0;

static void runScenario(const fs::path& file) {
  std::ifstream in(file);
  std::stringstream buf;
  buf << in.rdbuf();
  JsonDocument doc;
  DeserializationError err = deserializeJson(doc, buf.str());
  TEST_ASSERT_FALSE_MESSAGE(err, file.filename().c_str());

  rotation::Config cfg;
  cfg.flightPriority = doc["config"]["flight_priority"] | true;
  cfg.displayOff = doc["config"]["display_off"] | false;

  std::vector<Screen> screens;
  std::vector<std::string> playlist;
  rotation::State state;
  for (JsonObjectConst step : doc["steps"].as<JsonArrayConst>()) {
    int64_t at = step["at"].as<int64_t>();
    for (JsonObjectConst p : step["put"].as<JsonArrayConst>()) {
      Screen s = parseScreen(p);
      auto it = std::find_if(screens.begin(), screens.end(), [&](const Screen& x) { return x.id == s.id; });
      if (it != screens.end()) *it = s;  // replace in place, like a Map keeps insertion order
      else screens.push_back(s);
    }
    for (JsonVariantConst d : step["del"].as<JsonArrayConst>()) {
      std::string id = d.as<std::string>();
      screens.erase(std::remove_if(screens.begin(), screens.end(), [&](const Screen& x) { return x.id == id; }),
                    screens.end());
    }
    if (step["playlist"].is<JsonArrayConst>()) {
      playlist.clear();
      for (JsonVariantConst id : step["playlist"].as<JsonArrayConst>()) playlist.push_back(id.as<std::string>());
    }
    if (step["show"].is<const char*>()) {
      std::string id = step["show"].as<std::string>();
      for (const auto& s : screens)
        if (s.id == id) state = rotation::showNow(state, s, at);
    }
    state = rotation::tick(state, at, screens, playlist, cfg);

    std::string expected = step["expect"].isNull() ? "(status)" : step["expect"].as<std::string>();
    std::string got = state.hasCurrent ? state.current : "(status)";
    std::string msg = file.filename().string() + " at " + std::to_string(at);
    TEST_ASSERT_EQUAL_STRING_MESSAGE(expected.c_str(), got.c_str(), msg.c_str());
    checked++;
  }
}

void test_all_scenarios() {
  fs::path dir = scenarioDir();
  TEST_ASSERT_FALSE_MESSAGE(dir.empty(), "testdata/rotation not found");
  int files = 0;
  for (const auto& entry : fs::directory_iterator(dir)) {
    if (entry.path().extension() != ".json") continue;
    runScenario(entry.path());
    files++;
  }
  TEST_ASSERT_GREATER_OR_EQUAL(10, files);
  TEST_ASSERT_GREATER_THAN(40, checked);
}

void test_stale_and_eligible() {
  Screen s;
  s.expiresAt = 100;
  TEST_ASSERT_TRUE(rotation::isEligible(s, 99));
  TEST_ASSERT_FALSE(rotation::isEligible(s, 100));
  s.staleStyle = true;
  TEST_ASSERT_TRUE(rotation::isEligible(s, 200));
  TEST_ASSERT_TRUE(rotation::isStale(s, 200));
}

int main() {
  UNITY_BEGIN();
  RUN_TEST(test_all_scenarios);
  RUN_TEST(test_stale_and_eligible);
  return UNITY_END();
}
