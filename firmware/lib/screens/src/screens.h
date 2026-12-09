#pragma once

// The device's screen store (001 R2.3, 005 R5.1) and the compositor that turns a stored
// screen into panel pixels, scrolling included (001 R4.2). Pure logic.

#include <cstdint>
#include <map>
#include <string>
#include <vector>

#include "protocol.h"
#include "rotation.h"

namespace screens {

constexpr int W = 128;
constexpr int H = 64;

/** Inflates zlib data into exactly `outLen` bytes (ESP32: ROM miniz; native: zlib). */
bool inflateZlib(const uint8_t* in, size_t inLen, uint8_t* out, size_t outLen);

struct Layer {
  protocol::LayerMeta meta;
  std::vector<uint16_t> pixels;  // RGB565, w*h
};

struct Stored {
  protocol::ScreenMeta meta;
  std::vector<Layer> layers;
};

class Store {
 public:
  /** Adds or replaces a screen from its meta and binary frame. False if the data is inconsistent. */
  bool put(const protocol::ScreenMeta& meta, const uint8_t* binary, size_t len);
  void remove(const std::string& id);
  void setPlaylist(const std::vector<std::string>& ids) { playlist_ = ids; }
  /** Drops expired screens that have no stale display (001 R2.3). */
  void purgeExpired(int64_t now);

  const Stored* get(const std::string& id) const;
  const std::vector<std::string>& playlist() const { return playlist_; }
  /** Screens in arrival order, as the rotation sees them. */
  std::vector<rotation::Screen> forRotation() const;
  size_t size() const { return order_.size(); }

 private:
  std::map<std::string, Stored> screens_;
  std::vector<std::string> order_;  // arrival order (plane screens keep it, arch §5)
  std::vector<std::string> playlist_;
};

/**
 * Draws `s` as it looks `elapsedMs` into its turn: layers composited, scrolling layers
 * shifted (wrapping), a dim stripe in the top-right corner when stale (006 R5.3).
 */
void compose(const Stored& s, int64_t elapsedMs, bool stale, uint16_t* out /* W*H */);

}  // namespace screens
