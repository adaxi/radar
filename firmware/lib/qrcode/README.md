# QRCode 0.0.1 (ricmoo)

From the PlatformIO registry package `ricmoo/QRCode@0.0.1`
(https://github.com/ricmoo/qrcode), MIT licence (LICENSE.txt).

One change in `qrcode.h`: the C-only `typedef unsigned char bool` block is replaced by
`#include <stdbool.h>`, because the ESP32 toolchain compiles C as C23, where `bool` is a
keyword. Note the library doesn't check that the text fits the chosen version:
`setupui::encode` checks capacity first.
