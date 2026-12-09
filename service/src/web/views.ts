import type { DeviceRow } from "../store/schema.js";
import { html, type SafeHtml } from "./html.js";

export function layout(title: string, body: SafeHtml, opts: { signedIn?: boolean } = {}): SafeHtml {
  return html`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · radar</title>
<link rel="stylesheet" href="/static/app.css">
<script src="/static/htmx.min.js" defer></script>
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

export function devicePage(d: DeviceCard, now: number): SafeHtml {
  return layout(
    d.name,
    html`<p><a href="/">← Devices</a></p>
<h1>${d.name}</h1>
<dl class="card facts">
  <dt>Status</dt><dd><span class="dot ${d.online ? "on" : "off"}"></span> ${d.online ? "online" : "offline"}</dd>
  <dt>Last seen</dt><dd>${ago(d.last_seen, now)}</dd>
  <dt>Firmware</dt><dd>${d.fw_current ?? "?"}</dd>
  <dt>Hardware id</dt><dd><code>${d.hw_id}</code></dd>
</dl>`,
    { signedIn: true },
  );
}

export function notFoundPage(): SafeHtml {
  return layout("Not found", html`<h1>Not found</h1><p><a href="/">Back to devices</a></p>`);
}
