// Firmware protocol parsing, screen store and compositor against files written by the
// service (testdata/protocol/, made by service/tools/export-protocol-fixtures.ts), so the
// two sides can't drift apart (001/T2, 005/T1 logic, arch §4/§6).
#include <unity.h>

#include <cstring>
#include <filesystem>
#include <fstream>
#include <sstream>

#include "protocol.h"
#include "rotation.h"
#include "screens.h"

namespace fs = std::filesystem;

void setUp() {}
void tearDown() {}

static std::string readFile(const std::string& name) {
  for (fs::path dir : {fs::path("../testdata/protocol"), fs::path("testdata/protocol")}) {
    std::ifstream in(dir / name, std::ios::binary);
    if (in) {
      std::stringstream buf;
      buf << in.rdbuf();
      return buf.str();
    }
  }
  TEST_FAIL_MESSAGE(("missing fixture " + name).c_str());
  return "";
}

static protocol::Message putFrom(const std::string& name) {
  std::string json = readFile(name + ".json");
  protocol::Message m;
  TEST_ASSERT_TRUE(protocol::parse(json.data(), json.size(), m));
  TEST_ASSERT_EQUAL(static_cast<int>(protocol::Type::ScreenPut), static_cast<int>(m.type));
  return m;
}

static void assertComposed(const screens::Stored& s, int64_t elapsed, const std::string& expectedFile) {
  std::vector<uint16_t> out(screens::W * screens::H);
  screens::compose(s, elapsed, false, out.data());
  std::string expected = readFile(expectedFile);
  TEST_ASSERT_EQUAL(out.size() * 2, expected.size());
  TEST_ASSERT_EQUAL_MEMORY_MESSAGE(expected.data(), out.data(), expected.size(), expectedFile.c_str());
}

void test_parses_every_service_message() {
  std::string all = readFile("messages.jsonl");
  std::istringstream lines(all);
  std::string line;
  std::vector<protocol::Type> types;
  while (std::getline(lines, line)) {
    if (line.empty()) continue;
    protocol::Message m;
    TEST_ASSERT_TRUE_MESSAGE(protocol::parse(line.data(), line.size(), m), line.c_str());
    types.push_back(m.type);
    if (m.type == protocol::Type::PairCode) TEST_ASSERT_EQUAL_STRING("K7MQ3X", m.code.c_str());
    if (m.type == protocol::Type::PairOk) TEST_ASSERT_EQUAL_STRING("tok_abc-DEF_123", m.token.c_str());
    if (m.type == protocol::Type::Config) {
      TEST_ASSERT_EQUAL(3, m.configVersion);
      TEST_ASSERT_EQUAL(60, m.doc["brightness"].as<int>());
      TEST_ASSERT_EQUAL_STRING("<+01>-1<+02>,M3.5.0/2,M10.5.0/3", m.doc["tz_posix"].as<const char*>());
    }
    if (m.type == protocol::Type::Playlist) TEST_ASSERT_EQUAL(2, m.ids.size());
    if (m.type == protocol::Type::Cmd) {
      TEST_ASSERT_EQUAL_STRING("show_screen", m.name.c_str());
      TEST_ASSERT_EQUAL_STRING("weather", m.doc["screen"].as<const char*>());
    }
    if (m.type == protocol::Type::LogLive) TEST_ASSERT_EQUAL(30, m.forS);  // 011 R2.2
  }
  TEST_ASSERT_EQUAL(9, types.size());
}

void test_rejects_bad_messages() {
  protocol::Message m;
  const char* bad[] = {"{", "{\"type\":\"nope\"}", "{\"type\":\"screen.put\",\"screen\":{\"id\":\"x\",\"layers\":[]}}"};
  for (const char* b : bad) TEST_ASSERT_FALSE_MESSAGE(protocol::parse(b, std::strlen(b), m), b);
}

void test_builds_device_messages() {
  TEST_ASSERT_EQUAL_STRING("{\"type\":\"hello\",\"hw_id\":\"a1b2c3d4e5f6\",\"fw\":\"0.1.0\",\"caps\":[\"scroll\",\"slide\"]}",
                           protocol::hello("a1b2c3d4e5f6", "0.1.0", {"scroll", "slide"}).c_str());
  TEST_ASSERT_EQUAL_STRING("{\"type\":\"ack\",\"id\":\"c1\",\"ok\":false,\"err\":\"busy\"}",
                           protocol::ack("c1", false, "busy").c_str());
}

void test_hello_screen_matches_service_pixels() {
  protocol::Message m = putFrom("hello");
  std::string bin = readFile("hello.bin");
  screens::Store store;
  TEST_ASSERT_TRUE(store.put(m.screen, reinterpret_cast<const uint8_t*>(bin.data()), bin.size()));
  assertComposed(*store.get("hello"), 0, "hello.expected.rgb565");
}

void test_scrolling_layer_matches_service_pixels() {
  protocol::Message m = putFrom("scroll");
  TEST_ASSERT_EQUAL(static_cast<int>(rotation::Class::Priority), static_cast<int>(m.screen.rot.cls));
  std::string bin = readFile("scroll.bin");
  screens::Store store;
  TEST_ASSERT_TRUE(store.put(m.screen, reinterpret_cast<const uint8_t*>(bin.data()), bin.size()));
  assertComposed(*store.get("scroll"), 0, "scroll.expected-0ms.rgb565");
  assertComposed(*store.get("scroll"), 2500, "scroll.expected-2500ms.rgb565");
}

void test_rejects_inconsistent_binary() {
  protocol::Message m = putFrom("hello");
  std::string bin = readFile("hello.bin");
  screens::Store store;
  TEST_ASSERT_FALSE(store.put(m.screen, reinterpret_cast<const uint8_t*>(bin.data()), bin.size() - 1));
  bin[bin.size() / 2] ^= 0x5a;  // corrupt the deflate stream
  TEST_ASSERT_FALSE(store.put(m.screen, reinterpret_cast<const uint8_t*>(bin.data()), bin.size()));
  TEST_ASSERT_EQUAL(0, store.size());
}

void test_store_feeds_rotation_and_expires() {
  std::string hb = readFile("hello.bin"), sb = readFile("scroll.bin");
  protocol::Message h = putFrom("hello"), s = putFrom("scroll");
  h.screen.rot.expiresAt = 50'000;
  screens::Store store;
  store.put(h.screen, reinterpret_cast<const uint8_t*>(hb.data()), hb.size());
  store.put(s.screen, reinterpret_cast<const uint8_t*>(sb.data()), sb.size());
  store.setPlaylist({"hello"});

  rotation::State st;
  st = rotation::tick(st, 0, store.forRotation(), store.playlist(), {});
  TEST_ASSERT_EQUAL_STRING("scroll", st.current.c_str());  // a new plane screen interrupts
  // Its turn is stretched so the scrolling line finishes its loop (001 R4.2).
  const uint32_t turn = store.get("scroll")->meta.rot.durationMs;
  TEST_ASSERT_TRUE(turn > s.screen.rot.durationMs);
  st = rotation::tick(st, s.screen.rot.durationMs, store.forRotation(), store.playlist(), {});
  TEST_ASSERT_EQUAL_STRING("scroll", st.current.c_str());
  st = rotation::tick(st, turn, store.forRotation(), store.playlist(), {});
  TEST_ASSERT_EQUAL_STRING("hello", st.current.c_str());

  store.purgeExpired(60'000);
  TEST_ASSERT_NULL(store.get("hello"));
  TEST_ASSERT_NOT_NULL(store.get("scroll"));
}

int main() {
  UNITY_BEGIN();
  RUN_TEST(test_parses_every_service_message);
  RUN_TEST(test_rejects_bad_messages);
  RUN_TEST(test_builds_device_messages);
  RUN_TEST(test_hello_screen_matches_service_pixels);
  RUN_TEST(test_scrolling_layer_matches_service_pixels);
  RUN_TEST(test_rejects_inconsistent_binary);
  RUN_TEST(test_store_feeds_rotation_and_expires);
  return UNITY_END();
}
