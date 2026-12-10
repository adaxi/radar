#include "ota.h"

#include <cctype>
#include <cstdlib>
#include <vector>

#include "monocypher-ed25519.h"

namespace ota {

static int b64value(char c) {
  if (c >= 'A' && c <= 'Z') return c - 'A';
  if (c >= 'a' && c <= 'z') return c - 'a' + 26;
  if (c >= '0' && c <= '9') return c - '0' + 52;
  if (c == '+') return 62;
  if (c == '/') return 63;
  return -1;
}

static bool base64(const std::string& in, std::vector<uint8_t>& out) {
  out.clear();
  uint32_t acc = 0;
  int bits = 0;
  size_t i = 0;
  for (; i < in.size() && in[i] != '='; i++) {
    int v = b64value(in[i]);
    if (v < 0) return false;
    acc = (acc << 6) | static_cast<uint32_t>(v);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out.push_back(static_cast<uint8_t>(acc >> bits));
    }
  }
  for (; i < in.size(); i++)
    if (in[i] != '=') return false;
  return true;
}

static bool hex32(const std::string& in, uint8_t out[32]) {
  if (in.size() != 64) return false;
  for (size_t i = 0; i < 32; i++) {
    int v = 0;
    for (char c : {in[2 * i], in[2 * i + 1]}) {
      int d = c >= '0' && c <= '9' ? c - '0' : c >= 'a' && c <= 'f' ? c - 'a' + 10 : c >= 'A' && c <= 'F' ? c - 'A' + 10 : -1;
      if (d < 0) return false;
      v = v * 16 + d;
    }
    out[i] = static_cast<uint8_t>(v);
  }
  return true;
}

bool parsePublicKey(const std::string& b64, uint8_t out[32]) {
  std::vector<uint8_t> raw;
  if (!base64(b64, raw) || raw.size() != 32) return false;
  std::copy(raw.begin(), raw.end(), out);
  return true;
}

bool parseOffer(JsonVariantConst args, Offer& out) {
  if (!args["version"].is<const char*>() || !args["url"].is<const char*>() || !args["size"].is<uint32_t>() ||
      !args["sha256"].is<const char*>() || !args["signature"].is<const char*>())
    return false;
  out.version = args["version"].as<const char*>();
  out.url = args["url"].as<const char*>();
  out.size = args["size"].as<uint32_t>();
  out.urgent = args["urgent"] | false;
  std::vector<uint8_t> sig;
  if (!hex32(args["sha256"].as<const char*>(), out.sha256)) return false;
  if (!base64(args["signature"].as<const char*>(), sig) || sig.size() != 64) return false;
  std::copy(sig.begin(), sig.end(), out.signature);
  return true;
}

Check verify(const Offer& offer, uint32_t downloadedSize, const uint8_t digest[32], const uint8_t publicKey[32]) {
  if (downloadedSize != offer.size) return Check::WrongSize;
  uint8_t diff = 0;
  for (int i = 0; i < 32; i++) diff |= digest[i] ^ offer.sha256[i];
  if (diff) return Check::WrongDigest;
  // The service signs the SHA-256 digest, not the image (service/src/firmware/signature.ts).
  return crypto_ed25519_check(offer.signature, publicKey, digest, 32) == 0 ? Check::Ok : Check::BadSignature;
}

struct Origin {
  bool secure = false;
  std::string host;
  int port = 0;
};

static bool origin(const std::string& url, Origin& o) {
  size_t sep = url.find("://");
  if (sep == std::string::npos) return false;
  std::string scheme = url.substr(0, sep);
  for (char& c : scheme) c = static_cast<char>(tolower(c));
  if (scheme == "https" || scheme == "wss") o.secure = true;
  else if (scheme != "http" && scheme != "ws") return false;
  std::string rest = url.substr(sep + 3);
  rest = rest.substr(0, rest.find_first_of("/?#"));
  if (rest.find('@') != std::string::npos) return false;  // no user:pass@ tricks
  size_t colon = rest.rfind(':');
  o.host = rest.substr(0, colon);
  for (char& c : o.host) c = static_cast<char>(tolower(c));
  o.port = colon == std::string::npos ? (o.secure ? 443 : 80) : atoi(rest.c_str() + colon + 1);
  return !o.host.empty() && o.port > 0;
}

bool downloadAllowed(const std::string& url, const std::string& serviceUrl) {
  Origin d, s;
  if (!origin(url, d) || !origin(serviceUrl, s)) return false;
  return d.host == s.host && d.port == s.port && (d.secure || !s.secure);
}

bool mayInstall(bool urgent, int start, int end, int m) {
  if (urgent || start == end) return true;
  return start < end ? m >= start && m < end : m >= start || m < end;
}

ImageAction checkImage(bool pendingVerify, bool serviceAnswered, int64_t uptimeMs) {
  if (!pendingVerify) return ImageAction::None;
  if (serviceAnswered) return ImageAction::MarkValid;
  return uptimeMs >= VALIDATE_WITHIN_MS ? ImageAction::RollBack : ImageAction::None;
}

Crashes onBoot(uint8_t stored, bool pendingConfig, bool crashed) {
  uint8_t n = !crashed ? 1 : stored >= 250 ? 250 : static_cast<uint8_t>(stored + 1);
  if (n > SAFE_AFTER) return {n, Boot::SafeMode};  // this boot is the 7th short one: give up on screens
  if (pendingConfig && n > REVERT_AFTER) return {n, Boot::RevertConfig};
  return {n, Boot::Normal};
}

}  // namespace ota
