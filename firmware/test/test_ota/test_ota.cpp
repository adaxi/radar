// Firmware updates on the device (008/T2–T4 logic): R1.4 signature, R1.6 update window,
// R2.2/R2.3 rollback, R3.1/R3.2 safe mode. testdata/firmware/ is written by
// service/tools/export-firmware-fixtures.ts with the same signing code as releases.
#include <unity.h>

#include <filesystem>
#include <fstream>
#include <sstream>

#include "ota.h"

namespace fs = std::filesystem;
using namespace ota;

void setUp() {}
void tearDown() {}

static std::string readFile(const std::string& name) {
  for (fs::path dir : {fs::path("../testdata/firmware"), fs::path("testdata/firmware")}) {
    std::ifstream in(dir / name, std::ios::binary);
    if (in) {
      std::stringstream buf;
      buf << in.rdbuf();
      std::string s = buf.str();
      while (!s.empty() && s.back() == '\n') s.pop_back();
      return s;
    }
  }
  TEST_FAIL_MESSAGE(("missing fixture " + name).c_str());
  return "";
}

struct Fixture {
  Offer offer;
  uint8_t key[32];
};

static Fixture load() {
  Fixture f;
  JsonDocument doc;
  TEST_ASSERT_FALSE(deserializeJson(doc, readFile("ota.json")));
  TEST_ASSERT_TRUE(parseOffer(doc["args"], f.offer));
  TEST_ASSERT_TRUE(parsePublicKey(readFile("pubkey.b64"), f.key));
  return f;
}

void test_parses_the_services_ota_command() {
  Fixture f = load();
  TEST_ASSERT_EQUAL_STRING("0.2.0", f.offer.version.c_str());
  TEST_ASSERT_EQUAL_UINT32(4096, f.offer.size);
  TEST_ASSERT_EQUAL_UINT32(readFile("image.bin").size(), f.offer.size);
  TEST_ASSERT_FALSE(f.offer.urgent);
  TEST_ASSERT_EQUAL_HEX8(0xd4, f.offer.sha256[0]);
}

void test_R1_4_genuine_image_passes() {
  Fixture f = load();
  // The device hashes the download as it streams (mbedTLS); here the announced digest stands in.
  TEST_ASSERT_EQUAL(static_cast<int>(Check::Ok), static_cast<int>(verify(f.offer, f.offer.size, f.offer.sha256, f.key)));
}

void test_R1_4_wrong_size_digest_signature_or_key_are_refused() {
  Fixture f = load();
  TEST_ASSERT_EQUAL(static_cast<int>(Check::WrongSize), static_cast<int>(verify(f.offer, 4095, f.offer.sha256, f.key)));

  uint8_t other[32];
  std::copy(f.offer.sha256, f.offer.sha256 + 32, other);
  other[31] ^= 1;
  TEST_ASSERT_EQUAL(static_cast<int>(Check::WrongDigest), static_cast<int>(verify(f.offer, f.offer.size, other, f.key)));

  // An attacker who controls the download also rewrites the announced digest: the signature stops it.
  Offer forged = f.offer;
  std::copy(other, other + 32, forged.sha256);
  TEST_ASSERT_EQUAL(static_cast<int>(Check::BadSignature), static_cast<int>(verify(forged, forged.size, other, f.key)));

  uint8_t wrongKey[32];
  std::copy(f.key, f.key + 32, wrongKey);
  wrongKey[0] ^= 0x40;
  TEST_ASSERT_EQUAL(static_cast<int>(Check::BadSignature), static_cast<int>(verify(f.offer, f.offer.size, f.offer.sha256, wrongKey)));
}

void test_malformed_offers_are_rejected() {
  Offer o;
  JsonDocument doc;
  deserializeJson(doc, R"({"version":"1","url":"u","size":1,"sha256":"zz","signature":"AAAA"})");
  TEST_ASSERT_FALSE(parseOffer(doc.as<JsonVariantConst>(), o));
  deserializeJson(doc, R"({"version":"1","url":"u","size":1})");
  TEST_ASSERT_FALSE(parseOffer(doc.as<JsonVariantConst>(), o));
  uint8_t k[32];
  TEST_ASSERT_FALSE(parsePublicKey("c2hvcnQ=", k));
}

void test_R1_6_update_window_and_install_now() {
  const int start = 3 * 60, end = 5 * 60;
  TEST_ASSERT_FALSE(mayInstall(false, start, end, 12 * 60));
  TEST_ASSERT_TRUE(mayInstall(false, start, end, 4 * 60));
  TEST_ASSERT_TRUE(mayInstall(true, start, end, 12 * 60));          // "install now"
  TEST_ASSERT_TRUE(mayInstall(false, 23 * 60, 2 * 60, 1 * 60));     // window across midnight
  TEST_ASSERT_FALSE(mayInstall(false, 23 * 60, 2 * 60, 12 * 60));
}

void test_token_only_goes_to_the_service() {
  const char* svc = "wss://radar.example.com";
  TEST_ASSERT_TRUE(downloadAllowed("https://radar.example.com/device/firmware/0.2.0", svc));
  TEST_ASSERT_TRUE(downloadAllowed("https://RADAR.example.com:443/device/firmware/0.2.0", svc));
  TEST_ASSERT_FALSE(downloadAllowed("http://radar.example.com/device/firmware/0.2.0", svc));   // no downgrade
  TEST_ASSERT_FALSE(downloadAllowed("https://evil.example/device/firmware/0.2.0", svc));
  TEST_ASSERT_FALSE(downloadAllowed("https://radar.example.com.evil.example/x", svc));
  TEST_ASSERT_FALSE(downloadAllowed("https://radar.example.com@evil.example/x", svc));
  TEST_ASSERT_FALSE(downloadAllowed("https://radar.example.com:8443/x", svc));
  TEST_ASSERT_TRUE(downloadAllowed("http://192.168.1.20:8080/device/firmware/0.2.0", "ws://192.168.1.20:8080"));  // bench
  TEST_ASSERT_FALSE(downloadAllowed("ftp://radar.example.com/x", svc));
}

void test_R2_2_new_image_is_valid_once_the_service_answers() {
  TEST_ASSERT_EQUAL(static_cast<int>(ImageAction::MarkValid), static_cast<int>(checkImage(true, true, 30'000)));
  TEST_ASSERT_EQUAL(static_cast<int>(ImageAction::None), static_cast<int>(checkImage(true, false, 30'000)));
  TEST_ASSERT_EQUAL(static_cast<int>(ImageAction::None), static_cast<int>(checkImage(false, true, 30'000)));
}

void test_R2_3_rolls_back_without_the_service_after_10_minutes() {
  TEST_ASSERT_EQUAL(static_cast<int>(ImageAction::None), static_cast<int>(checkImage(true, false, 10 * 60'000 - 1)));
  TEST_ASSERT_EQUAL(static_cast<int>(ImageAction::RollBack), static_cast<int>(checkImage(true, false, 10 * 60'000)));
}

void test_R3_1_three_crashes_with_a_new_config_revert_to_the_good_one() {
  uint8_t n = 0;  // the device had run 5 minutes: counter cleared
  Crashes c = onBoot(n, true, false);  // e.g. the reboot that follows the config
  TEST_ASSERT_EQUAL(static_cast<int>(Boot::Normal), static_cast<int>(c.boot));
  n = c.store;
  for (int i = 0; i < 2; i++) {  // crashes 1 and 2: still trying the new config
    c = onBoot(n, true, true);
    TEST_ASSERT_EQUAL(static_cast<int>(Boot::Normal), static_cast<int>(c.boot));
    n = c.store;
  }
  c = onBoot(n, true, true);  // third crash (bench: this took four before)
  TEST_ASSERT_EQUAL(static_cast<int>(Boot::RevertConfig), static_cast<int>(c.boot));
}

void test_R3_2_six_crashes_start_safe_mode() {
  uint8_t n = 0;
  Crashes c{};
  for (int i = 0; i < 5; i++) {
    c = onBoot(n, false, true);  // config already reverted: nothing pending
    TEST_ASSERT_EQUAL(static_cast<int>(Boot::Normal), static_cast<int>(c.boot));
    n = c.store;
  }
  c = onBoot(n, false, true);  // sixth
  TEST_ASSERT_EQUAL(static_cast<int>(Boot::SafeMode), static_cast<int>(c.boot));
  TEST_ASSERT_TRUE(stable(5 * 60'000));  // 5 minutes up: the counter is cleared, next boot normal
  TEST_ASSERT_FALSE(stable(5 * 60'000 - 1));
}

void test_R3_crashes_without_a_new_config_do_not_revert() {
  TEST_ASSERT_EQUAL(static_cast<int>(Boot::Normal), static_cast<int>(onBoot(4, false, true).boot));
}

void test_R3_restarts_and_power_cuts_are_not_crashes() {
  // Found on the bench: seven quick resets put the board in safe mode.
  uint8_t n = 0;
  Crashes c{};
  for (int i = 0; i < 10; i++) {
    c = onBoot(n, true, false);
    TEST_ASSERT_EQUAL(static_cast<int>(Boot::Normal), static_cast<int>(c.boot));
    n = c.store;
  }
  TEST_ASSERT_EQUAL(0, n);
  c = onBoot(5, false, false);  // a power cut in the middle of a crash loop starts over
  TEST_ASSERT_EQUAL(static_cast<int>(Boot::Normal), static_cast<int>(c.boot));
  TEST_ASSERT_EQUAL(0, c.store);
}

int main() {
  UNITY_BEGIN();
  RUN_TEST(test_parses_the_services_ota_command);
  RUN_TEST(test_R1_4_genuine_image_passes);
  RUN_TEST(test_R1_4_wrong_size_digest_signature_or_key_are_refused);
  RUN_TEST(test_malformed_offers_are_rejected);
  RUN_TEST(test_R1_6_update_window_and_install_now);
  RUN_TEST(test_token_only_goes_to_the_service);
  RUN_TEST(test_R2_2_new_image_is_valid_once_the_service_answers);
  RUN_TEST(test_R2_3_rolls_back_without_the_service_after_10_minutes);
  RUN_TEST(test_R3_1_three_crashes_with_a_new_config_revert_to_the_good_one);
  RUN_TEST(test_R3_2_six_crashes_start_safe_mode);
  RUN_TEST(test_R3_crashes_without_a_new_config_do_not_revert);
  RUN_TEST(test_R3_restarts_and_power_cuts_are_not_crashes);
  return UNITY_END();
}
