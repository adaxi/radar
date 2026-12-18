// The device side of the live log (011/T6): R2.2, R2.3, R2.7, and its messages. Same
// cases as service/test/shared/livelog.test.ts (the emulator's copy).
#include <unity.h>

#include <ArduinoJson.h>

#include <cstring>

#include "livelog.h"
#include "protocol.h"

using livelog::Entry;
using livelog::Stream;

void setUp() {}
void tearDown() {}

static size_t takeCount(Stream& s, uint32_t& dropped) {
  std::vector<Entry> out;
  if (!s.take(out, dropped)) return 0;
  return out.size();
}

void test_R2_2_nothing_until_asked_then_streams_for_for_s() {
  Stream s;
  std::vector<Entry> out;
  uint32_t dropped = 9;
  s.add(0, 0, 'i', "before");
  TEST_ASSERT_FALSE(s.take(out, dropped));
  s.request(30, 1000);
  TEST_ASSERT_TRUE(s.active(1000));
  s.add(1000, 1766073600000, 'w', "one");
  TEST_ASSERT_TRUE(s.take(out, dropped));
  TEST_ASSERT_EQUAL(1, out.size());
  TEST_ASSERT_EQUAL_STRING("one", out[0].msg.c_str());
  TEST_ASSERT_EQUAL('w', out[0].lvl);
  TEST_ASSERT_EQUAL(0, dropped);
  TEST_ASSERT_FALSE(s.take(out, dropped));
}

void test_R2_3_stops_30_s_after_the_last_request() {
  Stream s;
  s.request(30, 0);
  TEST_ASSERT_TRUE(s.active(29999));
  TEST_ASSERT_FALSE(s.active(30000));
  s.request(30, 0);
  s.request(30, 20000);  // renewed
  TEST_ASSERT_TRUE(s.active(49999));
  TEST_ASSERT_FALSE(s.active(50000));
  s.request(600, 0);  // capped at 60 s
  TEST_ASSERT_FALSE(s.active(60000));
  s.request(30, 0);
  s.request(0, 1);  // stop
  TEST_ASSERT_FALSE(s.active(2));
  uint32_t dropped;
  s.add(31000, 0, 'i', "after");
  TEST_ASSERT_EQUAL(0, takeCount(s, dropped));
}

void test_R2_7_drops_beyond_50_a_second_and_counts_them() {
  Stream s;
  s.request(30, 0);
  for (int i = 0; i < 70; i++) s.add(500, 0, 'i', "line");
  uint32_t dropped;
  TEST_ASSERT_EQUAL(50, takeCount(s, dropped));
  TEST_ASSERT_EQUAL(20, dropped);
  TEST_ASSERT_EQUAL(0, takeCount(s, dropped));
  s.add(1500, 0, 'i', "next second");
  TEST_ASSERT_EQUAL(1, takeCount(s, dropped));
  TEST_ASSERT_EQUAL(0, dropped);
}

void test_R2_7_full_queue_drops_and_batches_hold_50() {
  Stream s;
  s.request(60, 0);
  for (int sec = 0; sec < 3; sec++)
    for (int i = 0; i < 50; i++) s.add(sec * 1000, 0, 'i', "x");
  uint32_t dropped;
  TEST_ASSERT_EQUAL(50, takeCount(s, dropped));
  TEST_ASSERT_EQUAL(50, dropped);  // the queue holds 100
  TEST_ASSERT_EQUAL(50, takeCount(s, dropped));
  TEST_ASSERT_EQUAL(0, takeCount(s, dropped));
}

void test_starting_afresh_forgets_old_lines() {
  Stream s;
  s.request(1, 0);
  for (int i = 0; i < 60; i++) s.add(0, 0, 'i', "old");
  s.request(30, 5000);
  uint32_t dropped;
  TEST_ASSERT_EQUAL(0, takeCount(s, dropped));
}

void test_R2_2_log_live_and_live_batch_messages() {
  const char* in = R"({"type":"log.live","for_s":30})";
  protocol::Message m;
  TEST_ASSERT_TRUE(protocol::parse(in, std::strlen(in), m));
  TEST_ASSERT_TRUE(m.type == protocol::Type::LogLive);
  TEST_ASSERT_EQUAL(30, m.forS);

  std::vector<Entry> entries = {{1766073600000, 'i', "playlist: 3 screens"}, {1234, 'w', "service: connection lost"}};
  JsonDocument d;
  TEST_ASSERT_FALSE(deserializeJson(d, protocol::liveLog(entries, 7)));
  TEST_ASSERT_EQUAL_STRING("log", d["type"] | "");
  TEST_ASSERT_TRUE(d["live"] | false);
  TEST_ASSERT_EQUAL(7, d["dropped"] | -1);
  TEST_ASSERT_EQUAL(2, d["entries"].size());
  TEST_ASSERT_TRUE(d["entries"][0]["t"].as<int64_t>() == 1766073600000LL);
  TEST_ASSERT_EQUAL_STRING("i", d["entries"][0]["lvl"] | "");
  TEST_ASSERT_EQUAL_STRING("w", d["entries"][1]["lvl"] | "");
  TEST_ASSERT_EQUAL_STRING("service: connection lost", d["entries"][1]["msg"] | "");
}

int main() {
  UNITY_BEGIN();
  RUN_TEST(test_R2_2_nothing_until_asked_then_streams_for_for_s);
  RUN_TEST(test_R2_3_stops_30_s_after_the_last_request);
  RUN_TEST(test_R2_7_drops_beyond_50_a_second_and_counts_them);
  RUN_TEST(test_R2_7_full_queue_drops_and_batches_hold_50);
  RUN_TEST(test_starting_afresh_forgets_old_lines);
  RUN_TEST(test_R2_2_log_live_and_live_batch_messages);
  return UNITY_END();
}
