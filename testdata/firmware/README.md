# Firmware update samples

Written by `service/tools/export-firmware-fixtures.ts` with the same signing code as real
releases (`service/src/firmware/signature.ts`), and checked by `firmware/test/test_ota`.

- `image.bin`: a 4 KB stand-in firmware image.
- `ota.json`: the `cmd ota` message the service sends for it (size, SHA-256, signature).
- `pubkey.b64`: the public half of a **fixed test key**. Never use it for real releases.
