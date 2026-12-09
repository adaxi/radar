# Rotation scenarios

Shared test cases for the screen rotation rules (arch §5, 001 R2–R3, 006 R3/R6).
The service's TypeScript rotation (`service/src/shared/rotation.ts`, used by the browser
emulator) and the firmware's C++ rotation must both pass every file here (009 NFR1).

Format:

```json
{
  "name": "what this checks",
  "covers": ["001 R2.1"],
  "config": { "flight_priority": true, "display_off": false },
  "steps": [
    { "at": 0, "put": [{ "id": "a" }], "playlist": ["a"], "expect": "a" },
    { "at": 10000, "del": ["a"], "expect": null }
  ]
}
```

- Each step applies `put` (add/replace screens), `del` (remove by id), `playlist`
  (replace the normal order) and `show` (a "show screen" command for that id) at time
  `at` (ms), then ticks the rotation once at `at` and
  checks the screen shown. `expect: null` means the device-drawn status screen.
- Screen defaults: `class` `"normal"`, `with_priority` `false`, `duration_ms` `10000`,
  `expires_at` `1e12`, `stale_style` `false`.
- `config` defaults: `flight_priority` `true`, `display_off` `false`.
- Ticks happen only at the listed times, so list a step at every boundary you care about.
