#include "canvas.h"

#include <algorithm>

#include "font5x7.h"

namespace ui {

static const Glyph* glyph(uint32_t cp) {
  const Glyph* begin = FONT_5X7;
  const Glyph* end = FONT_5X7 + sizeof(FONT_5X7) / sizeof(FONT_5X7[0]);
  auto it = std::lower_bound(begin, end, cp, [](const Glyph& g, uint32_t c) { return g.codepoint < c; });
  if (it != end && it->codepoint == cp) return it;
  return cp == '?' ? nullptr : glyph('?');
}

/** Next codepoint of UTF-8 `s` at `i`, advancing `i`; malformed bytes read as '?'. */
static uint32_t next(const std::string& s, size_t& i) {
  auto b = static_cast<uint8_t>(s[i++]);
  if (b < 0x80) return b;
  int more = b >= 0xF0 ? 3 : b >= 0xE0 ? 2 : b >= 0xC0 ? 1 : -1;
  if (more < 0) return '?';
  uint32_t cp = b & (0x3F >> more);
  for (int k = 0; k < more; k++) {
    if (i >= s.size() || (static_cast<uint8_t>(s[i]) & 0xC0) != 0x80) return '?';
    cp = (cp << 6) | (static_cast<uint8_t>(s[i++]) & 0x3F);
  }
  return cp;
}

void Canvas::clear(uint16_t c) { std::fill(px, px + W * H, c); }

void Canvas::fillRect(int x, int y, int w, int h, uint16_t c) {
  for (int yy = std::max(0, y); yy < std::min(H, y + h); yy++)
    for (int xx = std::max(0, x); xx < std::min(W, x + w); xx++) px[yy * W + xx] = c;
}

int Canvas::text(const std::string& s, int x, int y, uint16_t c, int scale) {
  int cx = x;
  for (size_t i = 0; i < s.size();) {
    const Glyph* g = glyph(next(s, i));
    if (g)
      for (int ry = 0; ry < FONT_HEIGHT; ry++)
        for (int gx = 0; gx < 8; gx++)
          if (g->rows[ry] & (0x80 >> gx)) fillRect(cx + gx * scale, y + ry * scale, scale, scale, c);
    cx += FONT_ADVANCE * scale;
  }
  return cx - x;
}

void Canvas::centered(const std::string& s, int y, uint16_t c, int scale) {
  text(s, std::max(0, (W - measure(s, scale)) / 2), y, c, scale);
}

int measure(const std::string& s, int scale) {
  int n = 0;
  for (size_t i = 0; i < s.size(); n++) next(s, i);
  return n * FONT_ADVANCE * scale;
}

std::string fit(const std::string& s, int width) {
  if (measure(s) <= width) return s;
  std::string out = s;
  while (!out.empty() && measure(out + "..") > width) {
    // Drop one character: its continuation bytes (10xxxxxx), then its first byte.
    while (!out.empty()) {
      auto b = static_cast<uint8_t>(out.back());
      out.pop_back();
      if ((b & 0xC0) != 0x80) break;
    }
  }
  return out + "..";
}

}  // namespace ui
