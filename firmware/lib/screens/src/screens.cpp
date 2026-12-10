#include "screens.h"

#include <algorithm>
#include <cstring>

#if defined(ESP_PLATFORM)
#include "miniz.h"  // esp_rom: the inflater in the chip ROM
#else
#include <zlib.h>
#endif

#include "display.h"

namespace screens {

bool inflateZlib(const uint8_t* in, size_t inLen, uint8_t* out, size_t outLen) {
#if defined(ESP_PLATFORM)
  // The inflater in the ESP32 ROM (arch §4): no extra flash, no heap for the decoder state
  // beyond this struct.
  static tinfl_decompressor decomp;
  tinfl_init(&decomp);
  size_t inBytes = inLen;
  size_t outBytes = outLen;
  tinfl_status st = tinfl_decompress(&decomp, in, &inBytes, out, out, &outBytes,
                                     TINFL_FLAG_PARSE_ZLIB_HEADER | TINFL_FLAG_USING_NON_WRAPPING_OUTPUT_BUF);
  return st == TINFL_STATUS_DONE && outBytes == outLen;
#else
  uLongf got = outLen;
  return uncompress(out, &got, in, inLen) == Z_OK && got == outLen;
#endif
}

bool Store::put(const protocol::ScreenMeta& meta, const uint8_t* binary, size_t len) {
  size_t total = 0;
  for (const auto& l : meta.layers) total += l.bytes;
  if (total != len) return false;

  Stored s;
  s.meta = meta;
  // Each scrolling layer finishes its loop before the screen's turn ends (001 R4.2).
  for (const auto& lm : meta.layers)
    s.meta.rot.durationMs = std::max(
        s.meta.rot.durationMs, display::extendForScroll(meta.rot.durationMs, lm.w, std::min(W - lm.x, lm.w), lm.scrollPxPerS));
  size_t offset = 0;
  for (const auto& lm : meta.layers) {
    Layer layer;
    layer.meta = lm;
    layer.pixels.resize(static_cast<size_t>(lm.w) * lm.h);
    // Pixels arrive little-endian RGB565, which is also the ESP32's and the PC's byte order.
    if (!inflateZlib(binary + offset, lm.bytes, reinterpret_cast<uint8_t*>(layer.pixels.data()),
                     layer.pixels.size() * 2))
      return false;
    offset += lm.bytes;
    s.layers.push_back(std::move(layer));
  }
  const std::string id = meta.rot.id;
  if (!screens_.count(id)) order_.push_back(id);
  screens_[id] = std::move(s);
  return true;
}

void Store::remove(const std::string& id) {
  screens_.erase(id);
  order_.erase(std::remove(order_.begin(), order_.end(), id), order_.end());
}

void Store::purgeExpired(int64_t now) {
  std::vector<std::string> gone;
  for (const auto& [id, s] : screens_)
    if (!rotation::isEligible(s.meta.rot, now)) gone.push_back(id);
  for (const auto& id : gone) remove(id);
}

const Stored* Store::get(const std::string& id) const {
  auto it = screens_.find(id);
  return it == screens_.end() ? nullptr : &it->second;
}

std::vector<rotation::Screen> Store::forRotation() const {
  std::vector<rotation::Screen> out;
  out.reserve(order_.size());
  for (const auto& id : order_) out.push_back(screens_.at(id).meta.rot);
  return out;
}

void compose(const Stored& s, int64_t elapsedMs, bool stale, uint16_t* out) {
  std::memset(out, 0, W * H * sizeof(uint16_t));
  for (const auto& layer : s.layers) {
    const auto& m = layer.meta;
    const int boxW = std::min(W - m.x, m.w);
    int shift = 0;
    if (m.scrollPxPerS > 0 && m.w > boxW) shift = static_cast<int>((elapsedMs * m.scrollPxPerS) / 1000) % m.w;
    for (int y = 0; y < std::min(m.h, H - m.y); y++) {
      for (int x = 0; x < boxW; x++) {
        out[(m.y + y) * W + m.x + x] = layer.pixels[static_cast<size_t>(y) * m.w + (x + shift) % m.w];
      }
    }
  }
  if (stale) {
    // Same marker as the emulator: dim diagonal stripes in the top-right corner.
    const uint16_t grey = ((90 & 0xf8) << 8) | ((90 & 0xfc) << 3) | (90 >> 3);
    for (int y = 0; y < 8; y++)
      for (int x = W - 8 + y; x < W; x++)
        if ((x + y) % 2 == 0) out[y * W + x] = grey;
  }
}

}  // namespace screens
