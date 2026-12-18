import { encode } from "uqr";
import { browseNext, initialRotation, isStale, showNow, skip, tick, type RotScreen, type RotState } from "../shared/rotation.js";
import { EmulatorClient, type DeviceConfig } from "./client.js";
import { Panel, type Frame, type GlyphFont } from "./panel.js";

// Emulator page bootstrap (009 R1–R3): wires the protocol client, the shared rotation and
// the panel, and keeps the inspector up to date.

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

function minutesIn(tz: string | undefined, at: number): number {
  try {
    const parts = new Intl.DateTimeFormat("en-GB", { timeZone: tz ?? "UTC", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(at);
    const n = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
    return n("hour") * 60 + n("minute");
  } catch {
    return new Date(at).getHours() * 60 + new Date(at).getMinutes();
  }
}

function clock(tz: string | undefined, at: number): string {
  const m = minutesIn(tz, at);
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

/** Brightness 0–1 and whether the display is off, from the night schedule (001 R5). */
function lighting(cfg: DeviceConfig, at: number): { level: number; off: boolean } {
  const day = (cfg.brightness ?? 60) / 100;
  const n = cfg.night;
  if (!n?.enabled) return { level: day, off: false };
  const toMin = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
  const now = minutesIn(cfg.timezone, at);
  const [s, e] = [toMin(n.start), toMin(n.end)];
  const inNight = s <= e ? now >= s && now < e : now >= s || now < e; // window may cross midnight
  if (!inNight) return { level: day, off: false };
  return n.off ? { level: 0, off: true } : { level: n.brightness / 100, off: false };
}

async function start(): Promise<void> {
  const root = $("emulator");
  const font = (await (await fetch(root.dataset.font!)).json()) as GlyphFont;
  const wsUrl = `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/device/ws`;
  const client = new EmulatorClient(wsUrl, root.dataset.fw ?? "emulator");
  const panel = new Panel($<HTMLCanvasElement>("panel"), font);

  // Virtual clock: rotation and scrolling run on it, so "speed" makes time pass faster (009 R3.2).
  let speed = 1;
  let paused = false;
  let base = Date.now();
  let realBase = performance.now();
  const vnow = () => base + (performance.now() - realBase) * speed;
  const setSpeed = (s: number) => {
    base = vnow();
    realBase = performance.now();
    speed = s;
  };

  let rot: RotState = initialRotation();
  let patternUntil = 0;
  // Setup mode (005 R1.2, R3.4, R3.5): the emulator has no access point, so it only shows
  // what the panel would, and leaves after 10 idle minutes or on "Leave setup mode".
  let setup: { until: number; password: string; qr: boolean[][] } | undefined;
  let bootDownAt: number | undefined; // BOOT "held" since (real time, like a finger)
  let updating: { version: string; pct: number } | undefined;
  /** "Join Wi-Fi" QR payload, escaping backslash ; , : " like the firmware. */
  const wifiQrText = (ssid: string, psk: string) => {
    const esc = (v: string) => v.replace(/[\\;,:"]/g, (c) => `\\${c}`);
    return `WIFI:T:WPA;S:${esc(ssid)};P:${esc(psk)};;`;
  };
  const apName = () => `radar-${client.hwId.slice(-4).toUpperCase()}`;
  const enterSetup = (now: number) => {
    const password = String(Math.floor(Math.random() * 1e8)).padStart(8, "0");
    // Same payload and error correction as the firmware (setupui::wifiQrText, ECC M).
    const qr = encode(wifiQrText(apName(), password), { ecc: "M", border: 0 }).data;
    setup = { until: now + 10 * 60_000, password, qr };
    $("b-boot").textContent = "Leave setup mode";
  };
  const leaveSetup = () => {
    setup = undefined;
    $("b-boot").textContent = "Hold BOOT";
  };

  const frame = (now: number, displayOff: boolean): Frame => {
    if (now < patternUntil) return { kind: "pattern", key: "pattern" };
    if (updating) return { kind: "updating", key: "updating", ...updating };
    const held = bootDownAt === undefined ? 0 : performance.now() - bootDownAt;
    if (held >= 2000) return { kind: "countdown", key: "countdown", seconds: Math.ceil((5000 - held) / 1000) };
    if (setup) return { kind: "setup", key: "setup", apName: apName(), password: setup.password, qr: setup.qr };
    if (client.connection === "pairing" && client.pairCode) return { kind: "pairing", key: `pair:${client.pairCode.code}`, code: client.pairCode.code };
    if (!client.deviceId) return { kind: "status", key: "connecting", lines: ["radar", "connecting..."] };
    if (displayOff) return { kind: "blank", key: "off" };
    const screen = rot.current ? client.screens.get(rot.current) : undefined;
    if (!screen) {
      const why = client.connection === "online" ? "no screens yet" : "offline";
      return { kind: "status", key: "status", lines: [clock(client.config.timezone, now), why] };
    }
    return { kind: "screen", key: `s:${screen.meta.id}`, screen, elapsedMs: now - rot.shownAt, stale: isStale(screen.meta, now) };
  };

  /** BOOT held 5 s → setup mode; 10 idle minutes → leave it (like triggers.h, wifi.h). */
  const setupTimers = (now: number) => {
    if (bootDownAt !== undefined && performance.now() - bootDownAt >= 5000) {
      bootDownAt = undefined;
      enterSetup(now);
    }
    if (setup && now >= setup.until) leaveSetup();
  };

  const loop = () => {
    const now = vnow();
    setupTimers(now);
    const light = lighting(client.config, now);
    const screens: RotScreen[] = [...client.screens.values()].map((s) => s.meta);
    const cfg = { flight_priority: client.config.rotation?.flight_priority ?? true, display_off: light.off };
    if (paused) rot = { ...rot, until: now + 1 };
    rot = tick(rot, now, screens, client.playlist, cfg);
    const offline = client.connection === "offline" ? "service" : "none";
    // A floor keeps very dim settings readable on a monitor; the real panel uses the exact level.
    panel.render(frame(now, light.off), { brightness: light.off ? 0 : Math.max(light.level, 0.25), offline }, performance.now());
    requestAnimationFrame(loop);
  };

  const inspector = () => {
    const now = vnow();
    $("i-conn").textContent = client.connection;
    $("i-device").textContent = client.deviceId ?? "not linked";
    $("i-hw").textContent = client.hwId;
    $("i-screen").textContent = rot.current ? `${rot.current} (${Math.max(0, Math.ceil((rot.until - now) / 1000))} s left)` : "status screen";
    $("i-config").textContent = client.configVersion === undefined ? "none" : `v${client.configVersion}`;
    $("i-speed").textContent = `×${speed}${paused ? ", paused" : ""}`;
    const list = $("i-playlist");
    list.replaceChildren(
      ...client.playlist.map((id) => {
        const li = document.createElement("li");
        li.textContent = id;
        if (id === rot.current) li.className = "current";
        return li;
      }),
    );
    $("i-log").textContent = client.log.slice(0, 8).join("\n");
  };

  // Browses every screen, not only the cycle in force (planes overhead keep weather and
  // crypto waiting on the real panel). The chosen screen holds one turn, then the rules resume.
  $("b-next").onclick = () => {
    const now = vnow();
    const next = browseNext(rot.current, now, [...client.screens.values()].map((s) => s.meta), client.playlist);
    rot = next ? showNow(rot, next, now) : skip(rot);
  };
  $("b-pause").onclick = () => {
    paused = !paused;
    $("b-pause").textContent = paused ? "Resume" : "Pause";
  };
  $("b-offline").onclick = () => {
    if (client.connection === "offline") client.connect();
    else client.disconnect();
  };
  $("b-speed").onclick = () => {
    setSpeed(speed === 1 ? 10 : 1);
    $("b-speed").textContent = speed === 1 ? "Speed ×10" : "Speed ×1";
  };
  // Press and hold like the real button: countdown after 2 s, setup mode at 5 s (005 R3.5).
  const boot = $("b-boot");
  boot.onpointerdown = () => {
    if (setup) return leaveSetup();
    bootDownAt = performance.now();
  };
  boot.onpointerup = boot.onpointerleave = () => {
    bootDownAt = undefined;
  };
  $("b-forget").onclick = () => {
    rot = initialRotation();
    client.forget();
  };

  client.currentScreen = () => rot.current;

  /**
   * A pretend firmware update (008 R1.3–R1.5): really downloads the file with the device
   * token and checks its SHA-256, reports progress, then "reboots" into the new version.
   * The signature is checked by the real firmware only.
   */
  const pretendUpdate = async (args: Record<string, unknown>) => {
    const version = String(args.version);
    // Same service the page came from, whatever its public URL says (proxies, tests).
    const url = new URL(new URL(String(args.url)).pathname, location.origin);
    const res = await fetch(url, { headers: client.authHeader() }).catch(() => undefined);
    if (!res) return { ok: false, err: "download failed (network)" };
    if (!res.ok || !res.body) return { ok: false, err: `download failed (HTTP ${res.status})` };
    const size = Number(args.size) || 1;
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let got = 0;
    let lastPct = -10;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      got += value.length;
      const pct = Math.min(100, Math.floor((got / size) * 100));
      if (pct >= lastPct + 10) {
        lastPct = pct;
        updating = { version, pct };
        client.otaProgress(version, pct);
        await new Promise((r) => setTimeout(r, 150)); // slow enough to see in the UI
      }
    }
    const all = new Uint8Array(got);
    let off = 0;
    for (const c of chunks) {
      all.set(c, off);
      off += c.length;
    }
    const digest = [...new Uint8Array(await crypto.subtle.digest("SHA-256", all))].map((b) => b.toString(16).padStart(2, "0")).join("");
    updating = undefined;
    if (digest !== args.sha256) return { ok: false, err: "checksum mismatch: image discarded" };
    client.installFirmware(version);
    setTimeout(() => {
      rot = initialRotation();
      client.disconnect();
      setTimeout(() => client.connect(), 1500);
    }, 300);
    return { ok: true };
  };

  // Remote commands from the service (007 R6.1, R5.3).
  client.onCommand = (name, args) => {
    const now = vnow();
    switch (name) {
      case "status_now":
        client.sendStatus(rot.current);
        return { ok: true };
      case "test_pattern":
        patternUntil = now + 10_000;
        return { ok: true };
      case "show_screen": {
        const screen = client.screens.get(String(args.screen));
        if (!screen) return { ok: false, err: "no such screen" };
        rot = showNow(rot, screen.meta, now);
        return { ok: true };
      }
      case "reboot":
        setTimeout(() => {
          rot = initialRotation();
          client.disconnect();
          setTimeout(() => client.connect(), 1500);
        }, 100);
        return { ok: true };
      case "ota":
        return pretendUpdate(args).finally(() => (updating = undefined));
      case "setup_mode":
        enterSetup(now);
        return { ok: true };
      default:
        return { ok: false, err: "not emulated (needs the real device)" };
    }
  };

  client.onChange = () => {
    $("b-offline").textContent = client.connection === "offline" ? "Reconnect" : "Go offline";
    inspector();
  };
  setInterval(inspector, 250);
  setInterval(() => client.sendStatus(rot.current), 60_000); // like a device (009 R3.3)

  // Test hook (Playwright): read state and pixels without scraping the canvas.
  Object.assign(window, {
    __radarEmu: {
      connection: () => client.connection,
      deviceId: () => client.deviceId,
      pairCode: () => client.pairCode?.code,
      current: () => rot.current,
      setup: () => (setup ? { apName: apName(), password: setup.password, qrSize: setup.qr.length } : undefined),
      pixel: (x: number, y: number) => panel.pixels[y * 128 + x],
      hwId: () => client.hwId,
      /** Writes a log line, as the firmware's serial log would (011 R2). */
      note: (msg: string, lvl: "e" | "w" | "i" | "d" = "i") => client.note(msg, lvl),
    },
  });

  client.connect();
  requestAnimationFrame(loop);
}

void start();
