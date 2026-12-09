import type { DeviceRow, FirmwareRow } from "../store/schema.js";
import { assetUrl, SERVICE_VERSION } from "./assets.js";
import { html, type SafeHtml } from "./html.js";

export function layout(title: string, body: SafeHtml, opts: { signedIn?: boolean; head?: SafeHtml } = {}): SafeHtml {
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
<header class="top">
  <a class="brand" href="/">radar</a>
  ${opts.signedIn ? html`<form method="post" action="/signout"><button class="link">Sign out</button></form>` : ""}
</header>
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

export function deviceCards(devices: DeviceCard[], now: number): SafeHtml {
  if (devices.length === 0) return html`<p class="muted">No devices yet.</p>`;
  return html`${devices.map(
    (d) => html`<a class="card device" href="/d/${d.id}">
  <span class="dot ${d.online ? "on" : "off"}" title="${d.online ? "online" : "offline"}"></span>
  <span class="name">${d.name}</span>
  <span class="meta">${d.online ? "online" : `offline · seen ${ago(d.last_seen, now)}`} · fw ${d.fw_current ?? "?"}</span>
</a>`,
  )}`;
}

export function dashboardPage(devices: DeviceCard[], now: number): SafeHtml {
  return layout(
    "Devices",
    html`<div class="row"><h1>Devices</h1><a class="button" href="/devices/add">Add device</a></div>
<p class="muted"><a href="/emulator">Open emulator</a> · <a href="/firmware">Firmware</a></p>
<section id="devices" class="stack" hx-get="/partials/devices" hx-trigger="every 10s" hx-swap="innerHTML">
${deviceCards(devices, now)}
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

export function devicePage(d: DeviceCard, now: number, opts: { admin: boolean }): SafeHtml {
  return layout(
    d.name,
    html`${opts.admin ? html`<p><a href="/">← Devices</a></p>` : ""}
<h1>${d.name}</h1>
<dl class="card facts">
  <dt>Status</dt><dd><span class="dot ${d.online ? "on" : "off"}"></span> ${d.online ? "online" : "offline"}</dd>
  <dt>Last seen</dt><dd>${ago(d.last_seen, now)}</dd>
  <dt>Firmware</dt><dd>${d.fw_current ?? "?"}</dd>
  <dt>Hardware id</dt><dd><code>${d.hw_id}</code></dd>
</dl>
<p><a class="button" href="/d/${d.id}/settings">Settings</a></p>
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
</section>`
    : ""
}`,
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
  state: { saved?: "online" | "offline" | undefined; invalid?: boolean; conflict?: boolean },
): SafeHtml {
  const banner = state.conflict
    ? html`<p class="banner warn" role="alert">Someone else saved changes while you were editing. Yours are <strong>not saved yet</strong> — check them below and press Save again to keep them.</p>`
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
<h1>Settings</h1>
${banner}
<form method="post" action="/d/${d.id}/settings" class="stack settings" novalidate>
  <input type="hidden" name="base_version" value="${version}">
  ${form}
  <div class="savebar"><button>Save</button></div>
</form>`,
    {
      signedIn: true,
      head: html`<link rel="stylesheet" href="${assetUrl("leaflet.css")}">
<script src="${assetUrl("leaflet.js")}" defer></script>
<script type="module" src="/static/web/web-client/map.js"></script>`,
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
    html`<p><a href="/">← Devices</a></p>
<h1>Emulator</h1>
<div id="emulator" class="emulator" data-font="${assetUrl("font-5x7.json")}" data-fw="emulator-${SERVICE_VERSION}">
  <div class="panel-wrap"><canvas id="panel" width="768" height="384" aria-label="Virtual LED panel"></canvas></div>
  <div class="controls">
    <button id="b-next" type="button">Next screen</button>
    <button id="b-pause" type="button">Pause</button>
    <button id="b-offline" type="button">Go offline</button>
    <button id="b-speed" type="button">Speed ×10</button>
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
<script type="module" src="/static/web/emulator/main.js"></script>`,
    { signedIn: true },
  );
}

export function notFoundPage(): SafeHtml {
  return layout("Not found", html`<h1>Not found</h1><p><a href="/">Back to devices</a></p>`);
}
