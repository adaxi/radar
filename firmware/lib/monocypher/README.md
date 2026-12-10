# Monocypher 4.0.2

Vendored from https://monocypher.org/download/monocypher-4.0.2.tar.gz
(sha256 `38d07179738c0c90677dba3ceb7a7b8496bcfea758ba1a53e803fed30ae0879c`), unchanged:
`src/monocypher.{c,h}` and `src/optional/monocypher-ed25519.{c,h}`.
Licence: BSD-2-Clause or CC0, see LICENCE.md.

Used for Ed25519 firmware signatures (008 NFR1). The PlatformIO registry only has 2.0.6,
whose Ed25519 mode needs a file the package doesn't ship.
