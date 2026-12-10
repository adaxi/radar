import type { Change } from "../settings/diff.js";
import type { DeviceStatus } from "../status/health.js";
import type { AssetRow, CommandRow, DeviceRow, FirmwareRow, LogRow } from "../store/schema.js";
import { assetUrl, SERVICE_VERSION } from "./assets.js";
import { html, type SafeHtml } from "./html.js";

export function layout(
  title: string,
  body: SafeHtml,
  opts: { signedIn?: boolean; head?: SafeHtml; /** No site header: pages that stand alone, like the emulator. */ bare?: boolean } = {},
): SafeHtml {
  return html`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · radar</title>
<link rel="stylesheet" href="${assetUrl("app.css")}">
<script src="${assetUrl("htmx.min.js")}" defer></script>
${opts.head ?? ""}
</head>
<body>
${
  opts.bare
    ? ""
    : html`<header class="top">
  <a class="brand" href="/">radar</a>
  ${opts.signedIn ? html`<form method="post" action="/signout"><button class="link">Sign out</button></form>` : ""}
</header>`
}
<main>${body}</main>
</body>
</html>`;
}

export function signInPage(opts: { error?: string; next?: string; name?: string }): SafeHtml {
  return layout(
    "Sign in",
    html`<h1>Sign in</h1>
<form method="post" action="/signin" class="card stack">
  ${opts.error ? html`<p class="error" role="alert">${opts.error}</p>` : ""}
  <label>Secret <input name="secret" type="password" autocomplete="current-password" required autofocus></label>
  <label>Your name <input name="name" maxlength="64" required value="${opts.name ?? ""}" autocomplete="nickname">
    <small>Shown in the change history.</small></label>
  <input type="hidden" name="next" value="${opts.next ?? "/"}">
  <button>Sign in</button>
</form>`,
  );
}

function ago(date: Date | null, now: number): string {
  if (!date) return "never";
  const s = Math.round((now - date.getTime()) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}

export type DeviceCard = DeviceRow & { online: boolean };

function duration(ms: number): string {
  const m = Math.floor(ms / 60_000);
  if (m < 60) return `${m} min`;
  if (m < 48 * 60) return `${Math.floor(m / 60)} h`;
  return `${Math.floor(m / 1440)} d`;
}

/** Offline for longer than the alert threshold (007 R5.4). */
function overdue(d: DeviceCard, now: number, alertMs: number): boolean {
  return !d.online && (!d.last_seen || now - d.last_seen.getTime() > alertMs);
}

export function deviceCards(devices: DeviceCard[], now: number, alertMs: number): SafeHtml {
  if (devices.length === 0) return html`<p class="muted">No devices yet.</p>`;
  return html`${devices.map((d) => {
    const late = overdue(d, now, alertMs);
    const state = d.online
      ? "online"
      : late
        ? `offline for ${d.last_seen ? duration(now - d.last_seen.getTime()) : "ever"}`
        : `offline · seen ${ago(d.last_seen, now)}`;
    return html`<a class="card device${late ? " alert" : ""}" href="/d/${d.id}">
  <span class="dot ${d.online ? "on" : late ? "bad" : "off"}" title="${d.online ? "online" : "offline"}"></span>
  <span class="name">${d.name}</span>
  <span class="meta">${state} · fw ${d.fw_current ?? "?"}</span>
</a>`;
  })}`;
}

export function dashboardPage(devices: DeviceCard[], now: number, alertMs: number): SafeHtml {
  return layout(
    "Devices",
    html`<div class="row"><h1>Devices</h1><a class="button" href="/devices/add">Add device</a></div>
<p class="muted"><a href="/emulator" target="_blank" rel="noopener">Open emulator ↗</a> · <a href="/assets">Logos</a> · <a href="/firmware">Firmware</a></p>
<section id="devices" class="stack" hx-get="/partials/devices" hx-trigger="every 10s" hx-swap="innerHTML">
${deviceCards(devices, now, alertMs)}
</section>`,
    { signedIn: true },
  );
}

export function addDevicePage(opts: { error?: string; code?: string; name?: string }): SafeHtml {
  return layout(
    "Add device",
    html`<h1>Add device</h1>
<form method="post" action="/devices/add" class="card stack">
  ${opts.error ? html`<p class="error" role="alert">${opts.error}</p>` : ""}
  <label>Pairing code <input name="code" required autocomplete="off" autocapitalize="characters"
    inputmode="text" maxlength="12" value="${opts.code ?? ""}" placeholder="e.g. K7MQ3X">
    <small>Shown on the panel of a device that isn't linked yet.</small></label>
  <label>Name <input name="name" required maxlength="64" value="${opts.name ?? ""}" placeholder="e.g. Living room"></label>
  <button>Link device</button>
</form>`,
    { signedIn: true },
  );
}

export type DevicePageData = {
  admin: boolean;
  releases: FirmwareRow[];
  /** A message to show in the firmware section (e.g. why an update can't start). */
  notice?: string | undefined;
  status: { status: DeviceStatus; updatedAt: Date } | undefined;
  commands: CommandRow[];
  screenIds: string[];
};

const COMMAND_LABELS: Record<string, string> = {
  reboot: "Reboot",
  test_pattern: "Test pattern",
  show_screen: "Show screen",
  setup_mode: "Wi-Fi setup mode",
};

function mib(bytes: number | undefined): string {
  return bytes === undefined ? "?" : `${Math.round(bytes / 1024)} KB`;
}

/** Recent commands and their state (007 R6.3); polls itself while any is still pending. */
export function commandList(deviceId: string, commands: CommandRow[], now: number): SafeHtml {
  const pending = commands.some((c) => c.state === "queued" || c.state === "sent");
  const poll = pending ? html` hx-get="/d/${deviceId}/partials/commands" hx-trigger="every 2s" hx-swap="outerHTML"` : "";
  return html`<ul id="commands" class="commands"${poll}>${
    commands.length === 0
      ? html`<li class="muted">No commands sent yet.</li>`
      : commands.map((c) => {
          const args = typeof c.args === "string" ? (JSON.parse(c.args) as Record<string, unknown>) : (c.args as Record<string, unknown>);
          const what = c.name === "show_screen" ? `${COMMAND_LABELS[c.name]}: ${String(args.screen ?? "")}` : (COMMAND_LABELS[c.name] ?? c.name);
          return html`<li><span class="state ${c.state}">${c.state}</span> ${what} <span class="muted">· ${c.created_by} · ${ago(c.created_at, now)}${c.result ? ` · ${c.result}` : ""}</span></li>`;
        })
  }</ul>`;
}

export function previewImage(deviceId: string, now: number): SafeHtml {
  return html`<img id="preview" class="preview" src="/d/${deviceId}/preview.png?t=${now}" alt="What the panel shows now" width="512" height="256">`;
}

export function devicePage(d: DeviceCard, now: number, opts: DevicePageData): SafeHtml {
  const st = opts.status?.status;
  return layout(
    d.name,
    html`${opts.admin ? html`<p><a href="/">← Devices</a></p>` : ""}
<div class="row"><h1>${d.name}</h1><a class="button" href="/d/${d.id}/settings">Settings</a></div>

<section class="card stack">
  <div class="row"><h2>On the panel now</h2>
    <form method="post" action="/d/${d.id}/preview" hx-post="/d/${d.id}/preview" hx-target="#preview" hx-swap="outerHTML">
      <button class="secondary"${d.online ? "" : html` disabled`}>Refresh</button></form></div>
  ${previewImage(d.id, now)}
</section>

<dl class="card facts">
  <dt>Status</dt><dd><span class="dot ${d.online ? "on" : "off"}"></span> ${d.online ? "online" : "offline"}</dd>
  <dt>Last seen</dt><dd>${ago(d.last_seen, now)}</dd>
  <dt>Firmware</dt><dd>${d.fw_current ?? "?"}</dd>
  ${
    st
      ? html`<dt>Wi-Fi</dt><dd>${st.ssid ?? "?"}${st.rssi !== undefined ? ` (${st.rssi} dBm)` : ""}</dd>
  <dt>Uptime</dt><dd>${duration(st.uptime_s * 1000)}</dd>
  <dt>Free memory</dt><dd>${mib(st.heap_free)} RAM · ${mib(st.psram_free)} PSRAM</dd>
  <dt>Last restart</dt><dd>${st.reset_reason ?? "?"}</dd>
  <dt>Showing</dt><dd>${st.screen ?? "status screen"}</dd>
  <dt>Reported</dt><dd>${ago(opts.status!.updatedAt, now)}</dd>`
      : html`<dt>Health</dt><dd class="muted">No status report yet.</dd>`
  }
  <dt>Hardware id</dt><dd><code>${d.hw_id}</code></dd>
</dl>

<section class="card stack" id="actions">
  <h2>Actions</h2>
  <div class="controls">
    ${["reboot", "test_pattern"].map(
      (name) => html`<form method="post" action="/d/${d.id}/commands" hx-post="/d/${d.id}/commands" hx-target="#commands" hx-swap="outerHTML">
      <input type="hidden" name="name" value="${name}"><button class="secondary">${COMMAND_LABELS[name]}</button></form>`,
    )}
    <a class="button secondary" href="/d/${d.id}/setup-mode">Wi-Fi setup mode…</a>
  </div>
  ${
    opts.screenIds.length
      ? html`<form method="post" action="/d/${d.id}/commands" hx-post="/d/${d.id}/commands" hx-target="#commands" hx-swap="outerHTML" class="row">
    <input type="hidden" name="name" value="show_screen">
    <select name="screen" aria-label="Screen to show">${opts.screenIds.map((id) => html`<option>${id}</option>`)}</select>
    <button class="secondary">Show now</button></form>`
      : ""
  }
  ${commandList(d.id, opts.commands, now)}
</section>

${firmwareSection(d, opts.releases, opts.notice)}

<p><a href="/d/${d.id}/logs">Device logs</a> · <a href="/d/${d.id}/history">Settings history</a></p>
${
  opts.admin
    ? html`<section class="card stack">
  <h2>Access for the household</h2>
  <p class="muted">${
    d.secret_hash
      ? "A device secret exists. Making a new one signs out everyone who used the old one."
      : "Create a secret to give to the people who live with this device. It lets them change its settings."
  }</p>
  <form method="post" action="/d/${d.id}/secret"><button>${d.secret_hash ? "Make a new secret" : "Create secret"}</button></form>
</section>
<section class="card stack">
  <h2>Unlink</h2>
  <p class="muted">Signs the panel out of the service: it shows a pairing code until you add it again. Its settings and history are kept.</p>
  <form method="post" action="/d/${d.id}/unlink" class="stack">
    <label><input type="checkbox" name="confirm" required> I want to unlink ${d.name}</label>
    <button class="secondary">Unlink device</button>
  </form>
</section>`
    : ""
}`,
    { signedIn: true },
  );
}

const FW_STATE: Record<string, string> = {
  pending: "waiting for the device",
  downloading: "downloading",
  restarting: "verified and installed, restarting…",
  installed: "installed",
  failed: "failed",
  rolled_back: "rolled back",
};

/** Current firmware, the update in progress, and picking a version (008 R1.2, R1.5, R1.6, R2.3). */
function firmwareSection(d: DeviceCard, releases: FirmwareRow[], notice?: string): SafeHtml {
  const state = d.fw_state;
  const line = d.fw_target && state
    ? html`<p class="${state === "failed" || state === "rolled_back" ? "banner warn" : "muted"}" role="status">${
        state === "installed"
          ? `Running ${d.fw_target}.`
          : `Update to ${d.fw_target}: ${FW_STATE[state] ?? state}${state === "downloading" && d.fw_progress !== null ? ` ${d.fw_progress}%` : ""}.`
      }${d.fw_message ? ` ${d.fw_message}` : ""}</p>`
    : "";
  const busy = state === "pending" || state === "downloading" || state === "restarting";
  return html`<section class="card stack" id="firmware"${busy ? html` hx-get="/d/${d.id}" hx-select="#firmware" hx-target="this" hx-swap="outerHTML" hx-trigger="every 2s"` : ""}>
  <h2>Firmware</h2>
  <p>This device runs <strong>${d.fw_current ?? "?"}</strong>.</p>
  ${notice ? html`<p class="error" role="alert">${notice}</p>` : ""}
  ${line}
  ${
    releases.length
      ? html`<form method="post" action="/d/${d.id}/firmware" class="stack">
    <label>Version <select name="version">${releases.map(
      (r) => html`<option value="${r.version}"${r.version === d.fw_target ? html` selected` : ""}>${r.version}${r.notes ? ` — ${r.notes.slice(0, 40)}` : ""}</option>`,
    )}</select></label>
    <label class="check"><input type="checkbox" name="urgent" value="true"> Install now (otherwise during the night window from the settings)</label>
    <button>Update</button>
  </form>`
      : html`<p class="muted">No firmware uploaded yet.</p>`
  }
</section>`;
}

/** Confirmation before cutting the device off its network (007 R6.2). */
export function setupModePage(d: DeviceRow): SafeHtml {
  return layout(
    "Wi-Fi setup mode",
    html`<p><a href="/d/${d.id}">← ${d.name}</a></p>
<h1>Wi-Fi setup mode</h1>
<div class="card stack">
  <p><strong>${d.name} will go offline</strong> and open its own Wi-Fi network for setup. It stays offline until someone next to it scans the code on the panel with a phone and picks a network.</p>
  <p class="muted">If nobody does, it goes back to its saved networks after 10 minutes.</p>
  <form method="post" action="/d/${d.id}/commands"><input type="hidden" name="name" value="setup_mode"><button>Put it in setup mode</button></form>
</div>`,
    { signedIn: true },
  );
}

export function logsPage(d: DeviceRow, logs: LogRow[], level: string | undefined): SafeHtml {
  const levels: [string, string][] = [["", "All"], ["d", "Debug+"], ["i", "Info+"], ["w", "Warnings+"], ["e", "Errors"]];
  return layout(
    `${d.name} logs`,
    html`<p><a href="/d/${d.id}">← ${d.name}</a></p>
<h1>Device logs</h1>
<nav class="controls" aria-label="Level">${levels.map(
      ([v, label]) => html`<a class="button ${(level ?? "") === v ? "" : "secondary"}" href="/d/${d.id}/logs${v ? `?level=${v}` : ""}">${label}</a>`,
    )}</nav>
${
  logs.length === 0
    ? html`<p class="muted">No log messages.</p>`
    : html`<ol class="logs card">${logs.map(
        (l) => html`<li class="lvl-${l.level}"><time datetime="${l.t.toISOString()}">${l.t.toISOString().slice(5, 19).replace("T", " ")}</time> <b>${l.level.toUpperCase()}</b> ${l.msg}</li>`,
      )}</ol>`
}
<p class="muted">Kept for 7 days. Times are UTC.</p>`,
    { signedIn: true },
  );
}

export function secretPage(d: DeviceRow, secret: string, publicUrl: string): SafeHtml {
  return layout(
    "Device secret",
    html`<p><a href="/d/${d.id}">← ${d.name}</a></p>
<h1>Device secret</h1>
<div class="card stack">
  <p>Give this to the people who live with <strong>${d.name}</strong>. It's shown <strong>only now</strong> — copy it before leaving this page.</p>
  <p class="secret"><code>${secret}</code></p>
  <p class="muted">They sign in at <a href="${publicUrl}/signin">${publicUrl}/signin</a> with this secret and their name.</p>
</div>`,
    { signedIn: true },
  );
}

export function settingsPage(
  d: DeviceRow,
  form: SafeHtml,
  version: number,
  state: {
    saved?: "online" | "offline" | undefined;
    invalid?: boolean;
    conflict?: { by: string; changes: Change[] };
    notFound?: string[];
  },
): SafeHtml {
  const notFound = state.notFound?.length
    ? html`<p class="banner warn" role="status">Not found yet: <strong>${state.notFound.join(", ")}</strong>. It's saved — flight data often appears only close to departure, so radar keeps looking.</p>`
    : "";
  const banner = state.conflict
    ? html`<div class="banner warn stack" role="alert"><p>${state.conflict.by} saved changes while you were editing. Yours are <strong>not saved yet</strong> — check them below and press Save again to keep them.</p><p>Their changes:</p>${changeList(state.conflict.changes)}</div>`
    : state.invalid
      ? html`<p class="banner warn" role="alert">Some values need fixing — nothing was saved.</p>`
      : state.saved === "online"
        ? html`<p class="banner ok" role="status">Saved and sent to the device.</p>`
        : state.saved === "offline"
          ? html`<p class="banner ok" role="status">Saved. The device is offline and will get it when it reconnects.</p>`
          : "";
  return layout(
    `${d.name} settings`,
    html`<p><a href="/d/${d.id}">← ${d.name}</a></p>
<div class="row"><h1>Settings</h1><a href="/d/${d.id}/history">History</a></div>
${banner}${notFound}
<form method="post" action="/d/${d.id}/settings" class="stack settings" novalidate>
  <input type="hidden" name="base_version" value="${version}">
  ${form}
  <div class="savebar"><button>Save</button></div>
</form>`,
    {
      signedIn: true,
      head: html`<link rel="stylesheet" href="${assetUrl("leaflet.css")}">
<script src="${assetUrl("leaflet.js")}" defer></script>
<script type="module" src="/static/web/web-client/map.js"></script>
<script type="module" src="/static/web/web-client/lists.js"></script>`,
    },
  );
}

function bytes(n: number): string {
  return n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(2)} MB` : `${Math.round(n / 1024)} KB`;
}

export function firmwarePage(
  releases: FirmwareRow[],
  state: { error?: string | undefined; uploaded?: string | undefined; keyError?: string | undefined },
): SafeHtml {
  const list = releases.length
    ? html`${releases.map(
        (r) => html`<div class="card stack">
  <div class="row"><strong>${r.version}</strong><span class="muted">${bytes(r.size)} · ${r.uploaded_by}</span></div>
  ${r.notes ? html`<p>${r.notes}</p>` : ""}
  <small><code>sha256 ${r.sha256.slice(0, 16)}…</code></small>
</div>`,
      )}`
    : html`<p class="muted">No firmware uploaded yet.</p>`;
  return layout(
    "Firmware",
    html`<p><a href="/">← Devices</a></p>
<h1>Firmware</h1>
${state.uploaded ? html`<p class="banner ok" role="status">Uploaded ${state.uploaded}.</p>` : ""}
${state.keyError ? html`<p class="banner warn" role="alert">${state.keyError}</p>` : ""}
<form method="post" action="/firmware" enctype="multipart/form-data" class="card stack">
  <h2>Upload a release</h2>
  ${state.error ? html`<p class="error" role="alert">${state.error}</p>` : ""}
  <label>Version <input name="version" required placeholder="e.g. 0.2.0" autocomplete="off"></label>
  <label>Firmware image (.bin) <input name="image" type="file" accept=".bin" required></label>
  <label>Signature (.sig) <input name="signature_file" type="file" accept=".sig"></label>
  <label>…or paste the signature <input name="signature" autocomplete="off" placeholder="base64 from the .sig file"></label>
  <small>Sign on your own machine: <code>npx tsx tools/sign-firmware.ts sign firmware.bin radar-firmware.key</code></small>
  <label>Release notes <textarea name="notes" rows="3"></textarea></label>
  <button${state.keyError ? html` disabled` : ""}>Upload</button>
</form>
<h2>Releases</h2>
<div class="stack">${list}</div>`,
    { signedIn: true },
  );
}

/** Virtual panel in the browser (009). The script does the rest. */
export function emulatorPage(): SafeHtml {
  return layout(
    "Emulator",
    html`<h1>Emulator</h1>
<div id="emulator" class="emulator" data-font="${assetUrl("font-5x7.json")}" data-fw="emulator-${SERVICE_VERSION}">
  <div class="panel-wrap"><canvas id="panel" width="768" height="384" aria-label="Virtual LED panel"></canvas></div>
  <div class="controls">
    <button id="b-next" type="button">Next screen</button>
    <button id="b-pause" type="button">Pause</button>
    <button id="b-offline" type="button">Go offline</button>
    <button id="b-speed" type="button">Speed ×10</button>
    <button id="b-boot" type="button" title="Press and hold, like the board's BOOT button">Hold BOOT</button>
    <button id="b-forget" type="button" class="secondary">Forget pairing</button>
  </div>
  <dl class="card facts">
    <dt>Connection</dt><dd id="i-conn">…</dd>
    <dt>Device</dt><dd id="i-device">…</dd>
    <dt>Hardware id</dt><dd><code id="i-hw">…</code></dd>
    <dt>Showing</dt><dd id="i-screen">…</dd>
    <dt>Config</dt><dd id="i-config">…</dd>
    <dt>Clock</dt><dd id="i-speed">…</dd>
    <dt>Playlist</dt><dd><ol id="i-playlist" class="playlist"></ol></dd>
  </dl>
  <details class="card"><summary>Log</summary><pre id="i-log"></pre></details>
  <p class="muted">This tab is a device: link its pairing code under <a href="/devices/add">Add device</a>.</p>
</div>
<script type="importmap">{"imports":{"uqr":"${assetUrl("uqr.mjs")}"}}</script>
<script type="module" src="/static/web/emulator/main.js"></script>`,
    { signedIn: true, bare: true }, // opens in its own tab (009)
  );
}

export function changeList(changes: Change[]): SafeHtml {
  if (changes.length === 0) return html`<p class="muted">No changes.</p>`;
  return html`<ul class="changes">${changes.map(
    (c) => html`<li><code>${c.path}</code>: <del>${c.before}</del> → <ins>${c.after}</ins></li>`,
  )}</ul>`;
}

export type HistoryEntry = { version: number; author: string; createdAt: Date; changes: Change[]; current: boolean };

/** Who changed what, when; any older version can be restored (007 R4.6). */
export function historyPage(d: DeviceRow, entries: HistoryEntry[], restored?: number): SafeHtml {
  return layout(
    `${d.name} history`,
    html`<p><a href="/d/${d.id}/settings">← Settings</a></p>
<h1>Settings history</h1>
${restored ? html`<p class="banner ok" role="status">Restored version ${restored} as a new version.</p>` : ""}
${
  entries.length === 0
    ? html`<p class="muted">Nothing saved yet — the device runs on default settings.</p>`
    : entries.map(
        (e) => html`<section class="card stack">
  <div class="row"><strong>Version ${e.version}${e.current ? " (current)" : ""}</strong>
    <span class="muted">${e.author} · <time datetime="${e.createdAt.toISOString()}">${e.createdAt.toISOString().slice(0, 16).replace("T", " ")} UTC</time></span></div>
  ${changeList(e.changes)}
  ${
    e.current
      ? ""
      : html`<form method="post" action="/d/${d.id}/history/${e.version}/restore"><button class="secondary">Restore this version</button></form>`
  }
</section>`,
      )
}`,
    { signedIn: true },
  );
}

const KIND_LABELS: Record<string, string> = { airline_logo: "Airline logo", coin_logo: "Coin logo", icon: "Icon" };

/** Logos used on screens: see, upload, replace (008 R5). */
export function assetsPage(assets: AssetRow[], state: { uploaded?: string | undefined; error?: string }): SafeHtml {
  return layout(
    "Logos",
    html`<p><a href="/">← Devices</a></p>
<h1>Logos and icons</h1>
${state.uploaded ? html`<p class="banner ok" role="status">Uploaded ${state.uploaded}. Screens use it from their next refresh.</p>` : ""}
<form method="post" action="/assets" enctype="multipart/form-data" class="card stack">
  <h2>Upload or replace</h2>
  ${state.error ? html`<p class="error" role="alert">${state.error}</p>` : ""}
  <label>Kind <select name="kind">${Object.entries(KIND_LABELS).map(([v, l]) => html`<option value="${v}">${l}</option>`)}</select></label>
  <label>Key <input name="key" required placeholder="airline ICAO (BEL) or coin id (bitcoin)" autocomplete="off"></label>
  <label>Image <input name="image" type="file" accept="image/*" required></label>
  <small>An uploaded logo is never replaced by an automatic download.</small>
  <button>Upload</button>
</form>
<h2>In use</h2>
${
  assets.length === 0
    ? html`<p class="muted">No logos yet — they're downloaded the first time a screen needs one.</p>`
    : html`<div class="asset-grid">${assets.map(
        (a) => html`<div class="card asset">
  ${a.file ? html`<img src="/assets/${a.kind}/${a.asset_key}.png" alt="" width="48" height="48">` : html`<div class="asset-missing">none</div>`}
  <div><strong>${a.asset_key}</strong><br><small>${KIND_LABELS[a.kind] ?? a.kind} · ${a.source}</small></div>
</div>`,
      )}</div>`
}`,
    { signedIn: true },
  );
}

export function notFoundPage(): SafeHtml {
  return layout("Not found", html`<h1>Not found</h1><p><a href="/">Back to devices</a></p>`);
}
