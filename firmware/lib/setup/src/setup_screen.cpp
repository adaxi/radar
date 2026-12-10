#include "setup_screen.h"

#include <algorithm>
#include <cstdio>

#include "qrcode.h"

namespace setupui {

constexpr int FRAME_W = 128;
constexpr int FRAME_H = 64;
constexpr int MIN_QUIET_PX = 2;  // lit margin; less than the standard 4 modules, but the panel is the only light around

std::string apName(const uint8_t mac[6]) {
  char buf[16];
  std::snprintf(buf, sizeof buf, "radar-%02X%02X", mac[4], mac[5]);
  return buf;
}

std::string apPassword(uint32_t random) {
  char buf[9];
  std::snprintf(buf, sizeof buf, "%08u", static_cast<unsigned>(random % 100000000u));
  return buf;
}

static std::string escape(const std::string& s) {
  std::string out;
  for (char c : s) {
    if (c == '\\' || c == ';' || c == ',' || c == ':' || c == '"') out += '\\';
    out += c;
  }
  return out;
}

std::string wifiQrText(const std::string& ssid, const std::string& password) {
  return "WIFI:T:WPA;S:" + escape(ssid) + ";P:" + escape(password) + ";;";
}

// Byte-mode capacity at medium error correction, versions 1–6 (ISO/IEC 18004 table 7).
// The QR library doesn't check capacity and would write past its buffers.
constexpr size_t BYTES_M[] = {14, 26, 42, 62, 84, 106};

bool encode(const std::string& text, Qr& out) {
  for (uint8_t version = 1; version <= 6; version++) {
    if (text.size() > BYTES_M[version - 1]) continue;
    std::vector<uint8_t> buffer(qrcode_getBufferSize(version));
    QRCode qr;
    if (qrcode_initText(&qr, buffer.data(), version, ECC_MEDIUM, text.c_str()) != 0) continue;
    out.size = qr.size;
    out.modules.assign(qr.size * qr.size, 0);
    for (int y = 0; y < qr.size; y++)
      for (int x = 0; x < qr.size; x++) out.modules[y * qr.size + x] = qrcode_getModule(&qr, x, y) ? 1 : 0;
    return true;
  }
  return false;
}

int draw(const Qr& qr, uint16_t* frame, int x, int y, int maxPx, uint16_t light) {
  int scale = (maxPx - 2 * MIN_QUIET_PX) / qr.size;
  if (scale < 1) return 0;
  // Lit margin of up to one module (min 2 px), centred in the box: no more lit area than needed.
  int quiet = std::min((maxPx - qr.size * scale) / 2, std::max(MIN_QUIET_PX, scale + 1));
  int side = qr.size * scale + 2 * quiet;
  int offset = (maxPx - side) / 2;
  x += offset;
  y += offset;
  for (int py = 0; py < side; py++) {
    for (int px = 0; px < side; px++) {
      int fx = x + px, fy = y + py;
      if (fx < 0 || fy < 0 || fx >= FRAME_W || fy >= FRAME_H) continue;
      int mx = (px - quiet) / scale, my = (py - quiet) / scale;
      bool inside = px >= quiet && py >= quiet && mx < qr.size && my < qr.size;
      bool dark = inside && qr.dark(mx, my);
      frame[fy * FRAME_W + fx] = dark ? 0 : light;
    }
  }
  return side + 2 * offset;
}

}  // namespace setupui
