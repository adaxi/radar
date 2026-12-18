import type { AccountSummary } from "../accounts/accounts.js";
import type { DeviceEvent } from "../accounts/events.js";
import type { ShareInfo } from "../accounts/shares.js";
import type { Change } from "../settings/diff.js";
import type { DeviceStatus } from "../status/health.js";
import type { AccountRow, AssetRow, CommandRow, DeviceRow, FirmwareRow, LogRow } from "../store/schema.js";
import { assetUrl, SERVICE_VERSION } from "./assets.js";
import { html, raw, type SafeHtml } from "./html.js";
import { BUILD, shortCommit } from "../version.js";

/** The "Wave" mark, drawn with the palette's colours (007 design "Look and feel"). */
const MARK = html`<svg width="28" height="28" viewBox="0 0 32 32" aria-hidden="true"><path d="M3 16A8 8 0 0 1 19 16Z" style="fill:var(--primary)"/><path d="M13 16A8 8 0 0 0 29 16Z" style="fill:var(--spark)"/></svg>`;

type Section = "devices" | "accounts" | "logos" | "firmware" | "account";
const NAV: [Section, string, string][] = [
  ["devices", "/", "Devices"],
  ["accounts", "/admin/accounts", "Accounts"],
  ["logos", "/assets", "Logos"],
  ["firmware", "/firmware", "Firmware"],
];

/** Which build is running (007 R1.7): version, commit (linked) and build time. */
function buildFooter(): SafeHtml {
  const short = shortCommit(BUILD.commit);
  const commit = short === BUILD.commit ? html`${short}` : html`<a href="https://github.com/adaxi/radar/commit/${BUILD.commit}">${short}</a>`;
  const at = BUILD.builtAt ? new Date(BUILD.builtAt) : undefined;
  const built = at && !Number.isNaN(at.getTime()) ? html` · built ${at.toISOString().slice(0, 16).replace("T", " ")} UTC` : "";
  return html`<footer class="build">radar ${BUILD.version} · ${commit}${built}</footer>`;
}

export function layout(
  title: string,
  body: SafeHtml,
  opts: {
    signedIn?: boolean;
    /** Signed in as the admin: the header shows the admin sections. */
    admin?: boolean;
    /** Highlighted in the navigation. */
    section?: Section;
    head?: SafeHtml | undefined;
    /** No site header. */
    bare?: boolean;
  } = {},
): SafeHtml {
  return html`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · radar</title>
<link rel="icon" href="${assetUrl("mark.svg")}" type="image/svg+xml">
<link rel="preload" href="${assetUrl("nunito-latin.woff2")}" as="font" type="font/woff2" crossorigin>
<style>
@font-face{font-family:"Nunito";font-style:normal;font-display:swap;font-weight:200 1000;src:url("${raw(assetUrl("nunito-latin.woff2"))}") format("woff2");unicode-range:U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD}
@font-face{font-family:"Nunito";font-style:normal;font-display:swap;font-weight:200 1000;src:url("${raw(assetUrl("nunito-latin-ext.woff2"))}") format("woff2");unicode-range:U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF}
</style>
<link rel="stylesheet" href="${assetUrl("app.css")}">
<script src="${assetUrl("htmx.min.js")}" defer></script>
${opts.head ?? ""}
</head>
<body>
${
  opts.bare
    ? ""
    : html`<header class="top">
  <a class="brand" href="/">${MARK}<span>radar</span></a>
  ${
    opts.signedIn && opts.admin
      ? html`<nav class="nav" aria-label="Sections">${NAV.map(
          ([id, href, label]) => html`<a href="${href}"${opts.section === id ? html` aria-current="page"` : ""}>${label}</a>`,
        )}<a href="/emulator" target="_blank" rel="noopener">Emulator ↗</a></nav>`
      : ""
  }
  ${
    opts.signedIn
      ? html`<div class="me"><a href="/account"${opts.section === "account" ? html` aria-current="page"` : ""}>Account</a><form method="post" action="/signout"><button class="link">Sign out</button></form></div>`
      : ""
  }
</header>`
}
<main>${body}</main>
${opts.signedIn && !opts.bare ? buildFooter() : ""}
</body>
</html>`;
}

// ---- Sign-in by email (010 R1, R2.2, R10.3) ---------------------------------------

export const TURNSTILE_SCRIPT = "https://challenges.cloudflare.com/turnstile/v0/api.js";

export type SignInForm = {
  email?: string | undefined;
  next?: string | undefined;
  error?: string | undefined;
  /** Turnstile site key; no widget when the check is off (development). */
  siteKey?: string | undefined;
};

/** The email form; with a site key, the Turnstile widget enables the button once passed (R1.12). */
function emailForm(f: SignInForm, button = "Email me a sign-in link"): SafeHtml {
  return html`<form method="post" action="/signin" class="card stack">
  ${f.error ? html`<p class="error" role="alert">${f.error}</p>` : ""}
  <label>Email address <input name="email" type="email" required autofocus autocomplete="email" maxlength="254" value="${f.email ?? ""}"></label>
  <input type="hidden" name="next" value="${f.next ?? "/"}">
  ${
    f.siteKey
      ? html`<div class="cf-turnstile" data-sitekey="${f.siteKey}" data-action="signin" data-theme="auto" data-callback="radarHumanOk" data-expired-callback="radarHumanExpired"></div>
  <noscript><p class="error">Checking that you're human needs JavaScript. Please turn it on to sign in.</p></noscript>
  <button id="signin-button" disabled>${button}</button>`
      : html`<button id="signin-button">${button}</button>`
  }
</form>`;
}

function turnstileHead(siteKey: string | undefined): SafeHtml | undefined {
  if (!siteKey) return undefined;
  return html`<script src="${TURNSTILE_SCRIPT}" async defer></script>
<script>
function radarHumanOk(){document.getElementById("signin-button").disabled=false}
function radarHumanExpired(){document.getElementById("signin-button").disabled=true}
</script>`;
}

/** Asks only for an email address (R1.1). */
export function signInPage(f: SignInForm): SafeHtml {
  return layout(
    "Sign in",
    html`<h1>Sign in</h1>
<p class="muted">We'll email you a link. There's no password.</p>
${emailForm(f)}`,
    { head: turnstileHead(f.siteKey) },
  );
}

/** Shown after a request, whether or not an account exists for the address (R1.2, R1.3). */
export function checkEmailPage(email: string): SafeHtml {
  return layout(
    "Check your email",
    html`<h1>Check your email</h1>
<div class="card stack">
  <p>If <strong>${email}</strong> can be used, a sign-in link is on its way. It works once, for 15 minutes.</p>
  <p class="muted">Nothing arrived? Check your spam folder, or <a href="/signin">ask for a new link</a>.</p>
</div>`,
  );
}

/** "1 January": the first day of the next UTC month, when sending resumes (R10.3). */
export function resumeDate(now: number): string {
  const d = new Date(now);
  const first = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1));
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", timeZone: "UTC" }).format(first);
}

/** The monthly email budget is used up (R10.3): no form and no Turnstile widget. */
export function signInPausedPage(now: number): SafeHtml {
  return layout(
    "Sign in",
    html`<h1>Sign in</h1>
<p class="banner warn" role="status">Signing in by email is paused until ${resumeDate(now)} (UTC). If you're already signed in, nothing changes.</p>`,
  );
}

/** Opening a link only shows this; the button signs in (NFR3). */
export function signInLinkPage(email: string, token: string): SafeHtml {
  return layout(
    "Sign in",
    html`<h1>Sign in to radar</h1>
<form method="post" action="/signin/link" class="card stack">
  <p>Signing in as <strong>${email}</strong>.</p>
  <input type="hidden" name="t" value="${token}">
  <button>Sign in</button>
</form>`,
  );
}

/** Unknown, used or expired link (R1.6): offers a new one. */
export function signInLinkExpiredPage(f: SignInForm): SafeHtml {
  return layout(
    "Sign in",
    html`<h1>Sign in</h1>
<p class="banner warn" role="status">This sign-in link has expired or was already used. Ask for a new one below.</p>
${emailForm(f, "Email me a new link")}`,
    { head: turnstileHead(f.siteKey) },
  );
}

/** Asked once, after the account is created (R2.2). */
export function welcomePage(opts: { next: string; name?: string; error?: string }): SafeHtml {
  return layout(
    "Welcome",
    html`<h1>Welcome to radar</h1>
<form method="post" action="/welcome" class="card stack">
  ${opts.error ? html`<p class="error" role="alert">${opts.error}</p>` : ""}
  <label>Your name <input name="name" maxlength="64" required autofocus autocomplete="nickname" value="${opts.name ?? ""}">
    <small>Shown next to the changes you make. You can change it later.</small></label>
  <input type="hidden" name="next" value="${opts.next}">
  <button>Continue</button>
</form>`,
    { signedIn: true },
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

/** `linked`: has a device credential; false after unlinking, until it pairs again (007 R3.6). */
export type DeviceCard = DeviceRow & { online: boolean; linked: boolean };

function duration(ms: number): string {
  const m = Math.floor(ms / 60_000);
  if (m < 60) return `${m} min`;
  if (m < 48 * 60) return `${Math.floor(m / 60)} h`;
  return `${Math.floor(m / 1440)} d`;
}

/** Offline for longer than the alert threshold (007 R5.4). */
function overdue(d: DeviceCard, now: number, alertMs: number): boolean {
  return d.linked && !d.online && (!d.last_seen || now - d.last_seen.getTime() > alertMs);
}

export function deviceCards(devices: DeviceCard[], now: number, alertMs: number): SafeHtml {
  if (devices.length === 0) return html`<p class="muted">No devices yet.</p>`;
  return html`${devices.map((d) => {
    const late = overdue(d, now, alertMs);
    const state = d.online
      ? "online"
      : !d.linked
        ? "unlinked · waiting for its pairing code"
        : late
        ? `offline for ${d.last_seen ? duration(now - d.last_seen.getTime()) : "ever"}`
        : `offline · seen ${ago(d.last_seen, now)}`;
    // Long offline (007 R5.4): red dot and red text; a plain offline device stays calm.
    return html`<a class="card device${late ? " alert" : ""}" href="/d/${d.id}">
  <span class="dot ${d.online ? "on" : late ? "bad" : "off"}" title="${d.online ? "online" : "offline"}"></span>
  <span class="name">${d.name}</span>
  <span class="meta">${state} · firmware ${d.fw_current ?? "?"}</span>
  <span class="chev" aria-hidden="true">›</span>
</a>`;
  })}`;
}

/** The devices an account sees on its dashboard (010 R4.3, design "Access to devices"). */
export type DeviceSections = { mine: DeviceCard[]; shared: DeviceCard[] };

/** "My devices", and "Shared with me" when anything is (010 R9). Refreshed as one partial. */
export function deviceSections(s: DeviceSections, now: number, alertMs: number): SafeHtml {
  return html`<section class="stack" aria-labelledby="mine-h"><h2 id="mine-h">My devices</h2>
${deviceCards(s.mine, now, alertMs)}
</section>
${
  s.shared.length
    ? html`<section class="stack" aria-labelledby="shared-h"><h2 id="shared-h">Shared with me</h2>
${deviceCards(s.shared, now, alertMs)}
</section>`
    : ""
}`;
}

/** `notice`: what just happened ("Removed Kitchen.", "You left Kitchen."). */
export function dashboardPage(devices: DeviceSections, now: number, alertMs: number, notice?: string, admin = false): SafeHtml {
  return layout(
    "Devices",
    html`<div class="row"><h1>Devices</h1><a class="button" href="/devices/add">Add device</a></div>
${notice ? html`<p class="banner ok" role="status">${notice}</p>` : ""}
${admin ? html`<p class="muted">Other accounts' devices are under <a href="/admin/devices">Accounts › Devices</a>.</p>` : ""}
<div id="devices" class="stack" hx-get="/partials/devices" hx-trigger="every 10s" hx-swap="innerHTML">
${deviceSections(devices, now, alertMs)}
</div>`,
    { signedIn: true, admin, section: "devices" },
  );
}

export function addDevicePage(opts: { error?: string; code?: string; name?: string }, admin = false): SafeHtml {
  return layout(
    "Add device",
    html`<h1>Add device</h1>
<form method="post" action="/devices/add" class="card stack">
  ${opts.error ? html`<p class="error" role="alert">${opts.error}</p>` : ""}
  <label>Pairing code <input name="code" required autocomplete="off" autocapitalize="characters"
    inputmode="text" maxlength="12" value="${opts.code ?? ""}" placeholder="K7MQ3X">
    <small>Shown on the panel of a device that isn't linked yet.</small></label>
  <label>Name <input name="name" required maxlength="64" value="${opts.name ?? ""}" placeholder="Living room"></label>
  <button>Link device</button>
</form>`,
    { signedIn: true, admin, section: "devices" },
  );
}

export type DevicePageData = {
  admin: boolean;
  /** Owner or admin: may unlink and remove (010 R4.3, R6.5). */
  canManage: boolean;
  releases: FirmwareRow[];
  /** A message to show in the firmware section (e.g. why an update can't start). */
  notice?: string | undefined;
  status: { status: DeviceStatus; updatedAt: Date } | undefined;
  commands: CommandRow[];
  screenIds: string[];
  /** "crypto:0" → "Crypto prices": screen names people read. */
  screenName: (id: string) => string;
  sharing?: Sharing | undefined;
  /** Admins only: who owns it and the Move form (010 R7.2). */
  ownership?: Ownership | undefined;
};

/** The Owner section (010 design "Admin pages"): every account, the current owner selected. */
export type Ownership = {
  ownerId: string | null;
  accounts: { id: string; name: string | null; email: string }[];
  /** Name of the account it was just moved to, or why it wasn't. */
  moved?: string | undefined;
  error?: string | undefined;
};

function ownerSection(d: DeviceCard, o: Ownership): SafeHtml {
  const owner = o.accounts.find((a) => a.id === o.ownerId);
  return html`<section class="card stack" id="owner">
  <h2>Owner</h2>
  ${o.moved ? html`<p class="banner ok" role="status">Moved to ${o.moved}. Its settings, history and connection stay as they are.</p>` : ""}
  <p>${owner ? html`Owned by <strong>${owner.name ?? "No name yet"}</strong> <span class="muted">${owner.email}</span>` : html`<span class="muted">No owner.</span>`}</p>
  <form method="post" action="/d/${d.id}/owner" class="stack">
    ${o.error ? html`<p class="error" role="alert">${o.error}</p>` : ""}
    <label>Move to <select name="owner">${o.accounts.map(
      (a) => html`<option value="${a.id}"${a.id === o.ownerId ? html` selected` : ""}>${a.name ?? "No name yet"} (${a.email})</option>`,
    )}</select></label>
    <small>The new owner can unlink, remove and share it. If they were a member, they stop being one; the other members keep access.</small>
    <button class="secondary">Move</button>
  </form>
</section>`;
}

/** What the share form just did: the address shared with, or why nothing changed (010 R9.3, R9.7). */
export type SharingForm = { shared?: string | undefined; error?: string | undefined; typed?: string | undefined };

/**
 * The Sharing section (010 design "Sharing"): the owner and admins manage members and
 * pending shares; a member sees who shared it and can leave, but no other member (NFR4).
 */
export type Sharing = ({ kind: "manage"; shares: ShareInfo[] } & SharingForm) | { kind: "member"; ownerName: string };

function sharingSection(d: DeviceCard, s: Sharing): SafeHtml {
  if (s.kind === "member") {
    return html`<section class="card stack" id="sharing">
  <h2>Sharing</h2>
  <p>Shared with you by <strong>${s.ownerName}</strong>.</p>
  <form method="post" action="/d/${d.id}/leave" class="stack">
    <p class="muted">Leaving takes ${d.name} off your devices. ${s.ownerName} can share it with you again.</p>
    <label class="check"><input type="checkbox" name="confirm" required> I want to leave ${d.name}</label>
    <button class="danger">Leave this device</button>
  </form>
</section>`;
  }
  const stop = (email: string) => html`<form method="post" action="/d/${d.id}/shares/remove">
      <input type="hidden" name="email" value="${email}"><button class="secondary">Stop sharing</button></form>`;
  return html`<section class="card stack" id="sharing">
  <h2>Sharing</h2>
  ${s.shared ? html`<p class="banner ok" role="status">Shared with ${s.shared}. They'll see it once they sign in with ${s.shared}.</p>` : ""}
  ${
    s.shares.length === 0
      ? html`<p class="muted">Only the owner can see ${d.name}. Share it with the people you live with so they can change it too.</p>`
      : html`<ul class="shares">${s.shares.map((m) =>
          m.member
            ? html`<li><span><strong>${m.name ?? "No name yet"}</strong> <span class="muted">${m.email}</span></span>${stop(m.email)}</li>`
            : html`<li><span>${m.email} <span class="muted">· hasn't signed in yet</span></span>${stop(m.email)}</li>`,
        )}</ul>`
  }
  <form method="post" action="/d/${d.id}/shares" class="stack">
    ${s.error ? html`<p class="error" role="alert">${s.error}</p>` : ""}
    <label>Share with <input type="email" name="email" required autocomplete="off" placeholder="name@example.com" value="${s.error ? (s.typed ?? "") : ""}"></label>
    <small>They can change its settings and send commands, but not unlink, remove or share it. No email is sent: tell them to sign in with that address.</small>
    <button>Share</button>
  </form>
</section>`;
}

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
export function commandList(deviceId: string, commands: CommandRow[], now: number, screenName: (id: string) => string = (id) => id): SafeHtml {
  const pending = commands.some((c) => c.state === "queued" || c.state === "sent");
  const poll = pending ? html` hx-get="/d/${deviceId}/partials/commands" hx-trigger="every 2s" hx-swap="outerHTML"` : "";
  return html`<ul id="commands" class="commands"${poll}>${
    commands.length === 0
      ? html`<li class="muted">No commands sent yet.</li>`
      : commands.map((c) => {
          const args = typeof c.args === "string" ? (JSON.parse(c.args) as Record<string, unknown>) : (c.args as Record<string, unknown>);
          const what = c.name === "show_screen" ? `${COMMAND_LABELS[c.name]}: ${screenName(String(args.screen ?? ""))}` : (COMMAND_LABELS[c.name] ?? c.name);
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
    html`<div class="row"><h1>${d.name}</h1><a class="button secondary" href="/d/${d.id}/settings">Settings</a></div>
${
  d.linked
    ? ""
    : html`<p class="banner warn" role="status"><strong>${d.name} is unlinked.</strong> Its panel shows a pairing code once it's on its network; enter it under <a href="/devices/add">Add device</a> to link it again. Its settings and history are kept.</p>`
}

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
      ? html`<dt>Wi-Fi</dt><dd>${st.ssid ?? "?"}${st.rssi !== undefined ? ` (${signal(st.rssi)})` : ""}</dd>
  <dt>Showing</dt><dd>${st.screen ? opts.screenName(st.screen) : "status screen"}</dd>`
      : html`<dt>Health</dt><dd class="muted">No status report yet.</dd>`
  }
</dl>

<details class="card">
  <summary>Technical details</summary>
  <dl class="facts">
  ${
    st
      ? html`<dt>Signal</dt><dd>${st.rssi !== undefined ? `${st.rssi} dBm` : "?"}</dd>
  <dt>Uptime</dt><dd>${duration(st.uptime_s * 1000)}</dd>
  <dt>Free memory</dt><dd>${mib(st.heap_free)} RAM · ${mib(st.psram_free)} PSRAM</dd>
  <dt>Last restart</dt><dd>${st.reset_reason ?? "?"}</dd>
  <dt>Reported</dt><dd>${ago(opts.status!.updatedAt, now)}</dd>`
      : ""
  }
  <dt>Hardware id</dt><dd><code>${d.hw_id}</code></dd>
  </dl>
</details>

<section class="card stack" id="actions">
  <h2>Actions</h2>
  <div class="controls">
    ${["reboot", "test_pattern"].map(
      (name) => html`<form method="post" action="/d/${d.id}/commands" hx-post="/d/${d.id}/commands" hx-target="#commands" hx-swap="outerHTML">
      <input type="hidden" name="name" value="${name}"><button class="secondary">${COMMAND_LABELS[name]}</button></form>`,
    )}
    <a class="button secondary" href="/d/${d.id}/setup-mode">Wi-Fi setup mode…</a>
    ${opts.admin ? html`<a class="button secondary" href="/d/${d.id}/log/live">Live log</a>` : "" /* 011 R2.1, R2.8 */}
  </div>
  ${
    opts.screenIds.length
      ? html`<form method="post" action="/d/${d.id}/commands" hx-post="/d/${d.id}/commands" hx-target="#commands" hx-swap="outerHTML" class="row">
    <input type="hidden" name="name" value="show_screen">
    <select name="screen" aria-label="Screen to show">${opts.screenIds.map((id) => html`<option value="${id}">${opts.screenName(id)}</option>`)}</select>
    <button class="secondary">Show now</button></form>`
      : ""
  }
  ${commandList(d.id, opts.commands, now, opts.screenName)}
</section>

${firmwareSection(d, opts.releases, opts.notice)}

${opts.sharing ? sharingSection(d, opts.sharing) : ""}

${opts.ownership ? ownerSection(d, opts.ownership) : ""}

<p class="links"><a href="/d/${d.id}/logs">Device logs</a><a href="/d/${d.id}/history">History</a></p>
${
  opts.canManage
    ? html`${
  d.linked
    ? html`<section class="card stack danger-zone">
  <h2>Unlink device</h2>
  <p class="muted">Signs the panel out of the service: it shows a pairing code until you add it again. Its settings and history are kept.</p>
  <form method="post" action="/d/${d.id}/unlink" class="stack">
    <label class="check"><input type="checkbox" name="confirm" required> I want to unlink ${d.name}</label>
    <button class="danger">Unlink device</button>
  </form>
</section>`
    : ""
}
<section class="card stack danger-zone">
  <h2>Remove device</h2>
  <p class="muted">Deletes ${d.name} from the service with its settings, history and logs, and everyone loses access to it. If the panel is still plugged in, it shows a pairing code; linking it again creates a new device.</p>
  <form method="post" action="/d/${d.id}/remove" class="stack">
    <label class="check"><input type="checkbox" name="confirm" required> I want to remove ${d.name} and its history</label>
    <button class="danger">Remove device</button>
  </form>
</section>`
    : ""
}`,
    { signedIn: true, admin: opts.admin, section: "devices" },
  );
}

/** Signal strength in words, with the number in the technical details. */
function signal(rssi: number): string {
  return rssi >= -60 ? "strong signal" : rssi >= -70 ? "good signal" : rssi >= -80 ? "weak signal" : "very weak signal";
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
  const line = d.fw_target && state && state !== "installed"
    ? html`<p class="${state === "failed" || state === "rolled_back" ? "banner warn" : "muted"}" role="status">${
        `Update to ${d.fw_target}: ${FW_STATE[state] ?? state}${state === "downloading" && d.fw_progress !== null ? ` ${d.fw_progress}%` : ""}.`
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
    <label class="check"><input type="checkbox" name="urgent" value="true"> Install now (otherwise in the update window from the settings)</label>
    <button class="secondary">Update</button>
  </form>`
      : html`<p class="muted">No firmware uploaded yet.</p>`
  }
</section>`;
}

/** Confirmation before cutting the device off its network (007 R6.2). */
export function setupModePage(d: DeviceRow, admin: boolean): SafeHtml {
  return layout(
    "Wi-Fi setup mode",
    html`<p><a href="/d/${d.id}">← ${d.name}</a></p>
<h1>Wi-Fi setup mode</h1>
<div class="card stack">
  <p><strong>${d.name} will go offline</strong> and open its own Wi-Fi network for setup. It stays offline until someone next to it scans the code on the panel with a phone and picks a network.</p>
  <p class="muted">If nobody does, it goes back to its saved networks after 10 minutes.</p>
  <form method="post" action="/d/${d.id}/commands" class="controls"><input type="hidden" name="name" value="setup_mode"><button>Put it in setup mode</button><a class="button secondary" href="/d/${d.id}">Cancel</a></form>
</div>`,
    { signedIn: true, admin, section: "devices" },
  );
}

/** "12-10 20:44:38" in the device's time zone (007 design "Look and feel"). */
export function localTime(t: Date, timeZone: string, withSeconds = true): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
    ...(withSeconds ? { second: "2-digit" } : {}), hourCycle: "h23",
  }).formatToParts(t);
  const v = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${v("year")}-${v("month")}-${v("day")} ${v("hour")}:${v("minute")}${withSeconds ? `:${v("second")}` : ""}`;
}

export function logsPage(d: DeviceRow, logs: LogRow[], level: string | undefined, timeZone: string, admin: boolean): SafeHtml {
  const levels: [string, string][] = [["", "All"], ["d", "Debug+"], ["i", "Info+"], ["w", "Warnings+"], ["e", "Errors"]];
  return layout(
    `${d.name} logs`,
    html`<p><a href="/d/${d.id}">← ${d.name}</a></p>
<h1>Device logs</h1>
<nav class="seg" aria-label="Level">${levels.map(
      ([v, label]) => html`<a href="/d/${d.id}/logs${v ? `?level=${v}` : ""}"${(level ?? "") === v ? html` aria-current="true"` : ""}>${label}</a>`,
    )}</nav>
${
  logs.length === 0
    ? html`<p class="muted">No log messages.</p>`
    : html`<ol class="logs card">${logs.map(
        (l) => html`<li class="lvl-${l.level}"><time datetime="${l.t.toISOString()}">${localTime(l.t, timeZone)}</time> <b>${l.level.toUpperCase()}</b> ${l.msg}</li>`,
      )}</ol>`
}
<p class="muted">Kept for 7 days. Times are in the device's time zone (${timeZone}).</p>`,
    { signedIn: true, admin, section: "devices" },
  );
}

/** The device's log as it happens (011 R2); /static/web/web-client/livelog.js does the rest. */
export function liveLogPage(d: DeviceRow, timeZone: string): SafeHtml {
  return layout(
    `${d.name} live log`,
    html`<p><a href="/d/${d.id}">← ${d.name}</a></p>
<div class="row"><h1>Live log</h1><span class="live-state" id="live-state" role="status" data-state="connecting">Connecting…</span></div>
<div class="controls">
  <button type="button" class="secondary" id="live-pause">Pause</button>
  <button type="button" class="secondary" id="live-clear">Clear</button>
  <span class="muted" id="live-held" hidden></span>
</div>
<p class="banner warn" id="live-dropped" role="status" hidden></p>
<ol class="logs card live-lines" id="live-lines" aria-live="off" data-stream="/d/${d.id}/log/live/stream" data-tz="${timeZone}"></ol>
<p class="muted">The latest 1,000 lines, as the device writes them. Nothing here is stored: closing the page discards it (the <a href="/d/${d.id}/logs">device logs</a> are kept as before). Times are the device's, in its time zone (${timeZone}); "+12.345 s" means seconds since it started, before its clock was set.</p>
<script type="module" src="/static/web/web-client/livelog.js"></script>`,
    { signedIn: true, admin: true, section: "devices" },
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
  admin = false,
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
<div class="row"><h1>Settings</h1><a class="button secondary" href="/d/${d.id}/history">History</a></div>
${banner}${notFound}
${sectionMenu(form)}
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
      admin,
      section: "devices",
    },
  );
}

/** Jump links to the form's sections, so the long settings page is easy to move around. */
function sectionMenu(form: SafeHtml): SafeHtml {
  const unescape = (t: string) => t.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'");
  const sections = [...form.value.matchAll(/<section class="card stack" id="(f-[\w-]+)"><h2>([^<]+)<\/h2>/g)];
  if (sections.length < 2) return html``;
  return html`<nav class="sections" aria-label="Settings sections">${sections.map(([, id, title]) => html`<a href="#${id!}">${unescape(title!)}</a>`)}</nav>`;
}

function bytes(n: number): string {
  return n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(2)} MB` : `${Math.round(n / 1024)} KB`;
}

export function firmwarePage(
  releases: FirmwareRow[],
  state: { error?: string | undefined; uploaded?: string | undefined; keyError?: string | undefined },
  /** Version → names of the devices running it. */
  running: Record<string, string[]> = {},
): SafeHtml {
  const list = releases.length
    ? html`${releases.map(
        (r) => html`<div class="card stack release${running[r.version]?.length ? " current" : ""}">
  <div class="row"><strong>${r.version}</strong>${
    running[r.version]?.length ? html`<span class="tag">Running on ${running[r.version]!.join(", ")}</span>` : ""
  }<span class="muted">${bytes(r.size)} · ${r.uploaded_by}</span></div>
  ${r.notes ? html`<p>${r.notes}</p>` : ""}
  <small><code>sha256 ${r.sha256.slice(0, 16)}…</code></small>
</div>`,
      )}`
    : html`<p class="muted">No firmware uploaded yet.</p>`;
  return layout(
    "Firmware",
    html`<h1>Firmware</h1>
${state.uploaded ? html`<p class="banner ok" role="status">Uploaded ${state.uploaded}.</p>` : ""}
${state.keyError ? html`<p class="banner warn" role="alert">${state.keyError}</p>` : ""}
<form method="post" action="/firmware" enctype="multipart/form-data" class="card stack">
  <h2>Upload a release</h2>
  ${state.error ? html`<p class="error" role="alert">${state.error}</p>` : ""}
  <label>Version <input name="version" required placeholder="0.2.0" autocomplete="off"></label>
  <label>Firmware image (.bin) <input name="image" type="file" accept=".bin" required></label>
  <label>Signature (.sig) <input name="signature_file" type="file" accept=".sig"></label>
  <label>…or paste the signature <input name="signature" autocomplete="off" placeholder="base64 from the .sig file"></label>
  <small>Sign on your own machine: <code>npx tsx tools/sign-firmware.ts sign firmware.bin radar-firmware.key</code></small>
  <label>Release notes <textarea name="notes" rows="3"></textarea></label>
  <button${state.keyError ? html` disabled` : ""}>Upload</button>
</form>
<h2>Releases</h2>
<div class="stack">${list}</div>`,
    { signedIn: true, admin: true, section: "firmware" },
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
    <button class="secondary" id="b-next" type="button">Next screen</button>
    <button class="secondary" id="b-pause" type="button">Pause</button>
    <button class="secondary" id="b-offline" type="button">Go offline</button>
    <button class="secondary" id="b-speed" type="button">Speed ×10</button>
    <button id="b-boot" class="secondary" type="button" title="Press and hold, like the board's BOOT button">Hold BOOT</button>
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
    { signedIn: true, bare: true }, // stands alone in its own tab (009 design, owner request)
  );
}

export function changeList(changes: (Change & { label?: string })[]): SafeHtml {
  if (changes.length === 0) return html`<p class="muted">No changes.</p>`;
  return html`<ul class="changes">${changes.map(
    (c) => html`<li><span class="what" title="${c.path}">${c.label ?? c.path}</span>: <del>${c.before}</del> → <ins>${c.after}</ins></li>`,
  )}</ul>`;
}

export type HistoryEntry = { version: number; author: string; createdAt: Date; changes: (Change & { label?: string })[]; current: boolean };
/** A device event as one line (010 R9.8, R7.4). */
export type HistoryEvent = { t: Date; text: string };

/**
 * One line for a device event (010 design "Device events"). The owner and admins see the
 * address shared with; anyone else sees the account's name, never another's address (NFR4).
 * `nameOf`: the display name an address's account has now, if any.
 */
export function describeEvent(e: DeviceEvent, viewer: { canManage: boolean; email: string }, nameOf: (email: string) => string | null): string {
  if (e.kind === "moved") return `${e.actorName} moved this device from ${e.detail.from} to ${e.detail.to}`;
  if (e.kind === "left") return `${e.actorName} left this device`;
  const { email } = e.detail;
  const name = nameOf(email) ?? e.detail.name;
  const whom =
    email === viewer.email ? "you" : viewer.canManage ? (name ? `${name} (${email})` : email) : (name ?? "someone who hasn't signed in yet");
  return e.kind === "shared" ? `${e.actorName} shared this device with ${whom}` : `${e.actorName} stopped sharing this device with ${whom}`;
}

/**
 * Who changed what, when, with sharing and ownership events in between, newest first;
 * any older version can be restored (007 R4.6, 010 R9.8).
 */
export function historyPage(
  d: DeviceRow,
  entries: HistoryEntry[],
  events: HistoryEvent[],
  restored: number | undefined,
  timeZone: string,
  admin: boolean,
): SafeHtml {
  const when = (t: Date) => html`<time datetime="${t.toISOString()}">${localTime(t, timeZone, false)}</time>`;
  const items: ({ t: Date; version: HistoryEntry } | { t: Date; event: HistoryEvent })[] = [
    ...entries.map((e) => ({ t: e.createdAt, version: e })),
    ...events.map((e) => ({ t: e.t, event: e })),
  ].sort((a, b) => b.t.getTime() - a.t.getTime());
  return layout(
    `${d.name} history`,
    html`<p><a href="/d/${d.id}">← ${d.name}</a> · <a href="/d/${d.id}/settings">Settings</a></p>
<h1>History</h1>
${restored ? html`<p class="banner ok" role="status">Restored version ${restored} as a new version.</p>` : ""}
${entries.length === 0 ? html`<p class="muted">No settings saved yet — the device runs on default settings.</p>` : ""}
${items.map((item) => {
  if ("event" in item) return html`<p class="card event">${item.event.text} <span class="muted">· ${when(item.t)}</span></p>`;
  const e = item.version;
  return html`<section class="card stack">
  <div class="row"><strong>Version ${e.version}${e.current ? " (current)" : ""}</strong>
    <span class="muted">${e.author} · ${when(e.createdAt)}</span></div>
  ${changeList(e.changes)}
  ${
    e.current
      ? ""
      : html`<form method="post" action="/d/${d.id}/history/${e.version}/restore"><button class="secondary">Restore this version</button></form>`
  }
</section>`;
})}`,
    { signedIn: true, admin, section: "devices" },
  );
}

const KIND_LABELS: Record<string, string> = { airline_logo: "Airline logo", coin_logo: "Coin logo", icon: "Icon" };

/** Logos used on screens: see, upload, replace (008 R5). */
export function assetsPage(assets: AssetRow[], state: { uploaded?: string | undefined; error?: string }): SafeHtml {
  return layout(
    "Logos",
    html`<h1>Logos and icons</h1>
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
<div class="row"><h2>In use</h2>${
  assets.length ? html`<input type="search" id="asset-filter" placeholder="Filter: BEL, bitcoin…" aria-label="Filter logos" style="max-width:16rem">` : ""
}</div>
${
  assets.length === 0
    ? html`<p class="muted">No logos yet — they're downloaded the first time a screen needs one.</p>`
    : html`<p class="muted">${assets.filter((a) => !a.file).length} missing · ${assets.length} in total. Missing ones are listed first.</p>
<div class="asset-grid">${[...assets].sort((a, b) => Number(!!a.file) - Number(!!b.file)).map(
        (a) => html`<div class="card asset${a.file ? "" : " missing"}" data-key="${a.asset_key.toLowerCase()}">
  ${a.file ? html`<img src="/assets/${a.kind}/${a.asset_key}.png" alt="" width="48" height="48" loading="lazy">` : html`<div class="asset-missing">missing</div>`}
  <div><strong>${a.asset_key}</strong><br><small>${KIND_LABELS[a.kind] ?? a.kind} · ${a.source}</small></div>
</div>`,
      )}</div>
<script>
document.getElementById("asset-filter")?.addEventListener("input", (e) => {
  const q = e.target.value.trim().toLowerCase();
  document.querySelectorAll(".asset[data-key]").forEach((el) => (el.hidden = q !== "" && !el.dataset.key.includes(q)));
});
</script>`
}`,
    { signedIn: true, admin: true, section: "logos" },
  );
}

// ---- Account page and removal (010 R2.2, R5, design "Account page and removal") -----

/** Shown to an admin instead of the Remove button, and when an admin asks anyway (R5.4). */
export const ADMIN_CANT_REMOVE = "Admins can't remove their own account. Ask another admin to make you a user first.";

export type AccountPageData = {
  email: string;
  name: string;
  admin: boolean;
  saved?: boolean | undefined;
  error?: string | undefined;
};

export function accountPage(a: AccountPageData): SafeHtml {
  return layout(
    "Account",
    html`<h1>Account</h1>
${a.saved ? html`<p class="banner ok" role="status">Name saved.</p>` : ""}
<section class="card stack">
  <h2>You</h2>
  <p>Signed in as <strong>${a.email}</strong>${a.admin ? html` <span class="muted">· admin</span>` : ""}</p>
  <form method="post" action="/account/name" class="stack">
    ${a.error ? html`<p class="error" role="alert">${a.error}</p>` : ""}
    <label>Your name <input name="name" maxlength="64" required autocomplete="nickname" value="${a.name}">
      <small>Shown next to the changes you make from now on. Earlier changes keep the name they were made with.</small></label>
    <button>Save name</button>
  </form>
  <form method="post" action="/signout"><button class="secondary">Sign out</button></form>
</section>
<section class="card stack danger-zone">
  <h2>Remove my account</h2>
  ${
    a.admin
      ? html`<p class="muted">${ADMIN_CANT_REMOVE}</p>`
      : html`<p class="muted">Removes your account, the devices you own with their settings and history, and your access to devices shared with you. You'll see what goes before anything is removed.</p>
  <p><a class="button danger" href="/account/remove">Remove my account…</a></p>`
  }
</section>`,
    { signedIn: true, admin: a.admin, section: "account" },
  );
}

/** An owned device and the people who lose access with it (R5.1). */
export type RemovedDevice = { id: string; name: string; shares: ShareInfo[] };

/** A member or pending share who loses access (R5.1). */
const shareItem = (s: ShareInfo) =>
  s.member ? html`<li><strong>${s.name ?? "No name yet"}</strong> <span class="muted">${s.email}</span></li>` : html`<li>${s.email} <span class="muted">· hasn't signed in yet</span></li>`;

/** The confirmation before removing an account (R5.1). */
export function removeAccountPage(owned: RemovedDevice[], sharedWithMe: number): SafeHtml {
  const n = owned.length;
  return layout(
    "Remove my account",
    html`<h1>Remove my account</h1>
<section class="card stack danger-zone">
  ${
    n === 0
      ? html`<p>You don't own any devices, so none will be removed.</p>`
      : html`<p><strong>${n} device${n === 1 ? "" : "s"}</strong> will be removed with your account, with ${n === 1 ? "its" : "their"} settings, history and logs. If a panel is still plugged in, it shows a pairing code.</p>
  <ul class="removal">${owned.map(
    (d) => html`<li><strong>${d.name}</strong>${
      d.shares.length
        ? html`<div class="muted">These people lose access to it:</div><ul>${d.shares.map(shareItem)}</ul>`
        : html` <span class="muted">· not shared</span>`
    }</li>`,
  )}</ul>`
  }
  ${sharedWithMe ? html`<p>You'll also stop seeing the ${sharedWithMe === 1 ? "device" : `${sharedWithMe} devices`} shared with you; ${sharedWithMe === 1 ? "it stays" : "they stay"} with ${sharedWithMe === 1 ? "its owner" : "their owners"}.</p>` : ""}
  <p class="muted">Changes you made on other people's devices stay in their history under your name. You're signed out everywhere. This can't be undone.</p>
  <form method="post" action="/account/remove" class="stack">
    <label class="check"><input type="checkbox" name="confirm" required> I want to remove my account${n ? html` and ${n === 1 ? "its device" : `its ${n} devices`}` : ""}</label>
    <button class="danger">Remove my account</button>
  </form>
  <p><a href="/account">Keep my account</a></p>
</section>`,
    { signedIn: true, section: "account" },
  );
}

/** An admin asked to remove their own account (R5.4). */
export function adminCantRemovePage(): SafeHtml {
  return layout(
    "Remove my account",
    html`<h1>Remove my account</h1><p class="banner warn" role="alert">${ADMIN_CANT_REMOVE}</p><p><a href="/account">Back to your account</a></p>`,
    { signedIn: true, admin: true, section: "account" },
  );
}

/** After removal: signed out, nothing left. */
export function accountRemovedPage(): SafeHtml {
  return layout(
    "Account removed",
    html`<h1>Your account was removed</h1>
<div class="card stack"><p>Your account and your devices are gone, and you're signed out. Thanks for using radar.</p>
<p class="muted">You can create a new account any time by <a href="/signin">signing in</a> with your email address.</p></div>`,
  );
}

/** A member tried what only the owner may do (010 R4.3, R9.4). */
export function ownerOnlyPage(d: DeviceRow, admin: boolean): SafeHtml {
  return layout(
    "Owner only",
    html`<h1>Only the owner can do that</h1><p>Unlinking, removing and sharing ${d.name} is up to its owner.</p><p><a href="/d/${d.id}">Back to ${d.name}</a></p>`,
    { signedIn: true, admin, section: "devices" },
  );
}

// ---- Admin pages (010 R6, R7, R10.6, design "Admin pages") ------------------------------

/** "2026-12-12" (UTC). */
function day(t: Date): string {
  return t.toISOString().slice(0, 10);
}

function adminTabs(current: "accounts" | "devices"): SafeHtml {
  const tab = (id: string, href: string, label: string) => html`<a href="${href}"${current === id ? html` aria-current="true"` : ""}>${label}</a>`;
  return html`<nav class="seg" aria-label="Admin">${tab("accounts", "/admin/accounts", "Accounts")}${tab("devices", "/admin/devices", "Devices")}</nav>`;
}

/** Every account (R6.1) and this month's sign-in emails (R10.6). */
export function adminAccountsPage(accounts: AccountSummary[], emails: { sent: number; cap: number }, now: number, notice?: string): SafeHtml {
  return layout(
    "Accounts",
    html`<h1>Accounts</h1>
${adminTabs("accounts")}
${notice ? html`<p class="banner ok" role="status">${notice}</p>` : ""}
<p class="card" id="emails">Sign-in emails this month: <strong>${emails.sent} of ${emails.cap}</strong></p>
<div class="card table-wrap"><table class="accounts">
  <thead><tr><th scope="col">Email</th><th scope="col">Name</th><th scope="col">Role</th><th scope="col">Owns</th><th scope="col">Shared with them</th><th scope="col">Created</th><th scope="col">Last sign-in</th></tr></thead>
  <tbody>${accounts.map(
    (a) => html`<tr><td><a href="/admin/accounts/${a.id}">${a.email}</a></td><td>${a.display_name ?? html`<span class="muted">No name yet</span>`}</td><td>${a.role}</td><td>${a.owned}</td><td>${a.shared}</td><td>${day(a.created_at)}</td><td>${ago(a.last_sign_in_at, now)}</td></tr>`,
  )}</tbody>
</table></div>`,
    { signedIn: true, admin: true, section: "accounts" },
  );
}

export type AdminAccountData = {
  account: AccountRow;
  owned: DeviceCard[];
  shared: DeviceCard[];
  /** The signed-in admin's own account: no Remove (R5.4). */
  self: boolean;
  notice?: string | undefined;
  error?: string | undefined;
};

/** One account: its devices (R6.2), role switch (R6.3) and removal (R6.4). */
export function adminAccountPage(p: AdminAccountData, now: number, alertMs: number): SafeHtml {
  const a = p.account;
  const other = a.role === "admin" ? "user" : "admin";
  return layout(
    a.display_name ?? a.email,
    html`<p><a href="/admin/accounts">← Accounts</a></p>
<h1>${a.display_name ?? a.email}</h1>
${p.notice ? html`<p class="banner ok" role="status">${p.notice}</p>` : ""}
${p.error ? html`<p class="banner warn" role="alert">${p.error}</p>` : ""}
<dl class="card facts">
  <dt>Email</dt><dd>${a.email}</dd>
  <dt>Name</dt><dd>${a.display_name ?? html`<span class="muted">No name yet</span>`}</dd>
  <dt>Role</dt><dd>${a.role}</dd>
  <dt>Created</dt><dd>${day(a.created_at)}</dd>
  <dt>Last sign-in</dt><dd>${ago(a.last_sign_in_at, now)}</dd>
</dl>
<section class="stack" aria-labelledby="owned-h"><h2 id="owned-h">Owns</h2>
${deviceCards(p.owned, now, alertMs)}
</section>
<section class="stack" aria-labelledby="member-h"><h2 id="member-h">Member of</h2>
${p.shared.length ? deviceCards(p.shared, now, alertMs) : html`<p class="muted">No devices shared with them.</p>`}
</section>
<section class="card stack" id="role">
  <h2>Role</h2>
  <p>${p.self ? "You are" : html`${a.display_name ?? a.email} is`} ${a.role === "admin" ? "an admin" : "a user"}.</p>
  <form method="post" action="/admin/accounts/${a.id}/role" class="stack">
    <input type="hidden" name="role" value="${other}">
    ${p.self && other === "user" ? html`<small>You'll lose the admin pages straight away.</small>` : ""}
    <button class="secondary">${other === "admin" ? "Make admin" : "Make user"}</button>
  </form>
</section>
<section class="card stack danger-zone">
  <h2>Remove account</h2>
  ${
    p.self
      ? html`<p class="muted">${ADMIN_CANT_REMOVE}</p>`
      : html`<p class="muted">Removes the account, the devices it owns with their settings and history, and its access to devices shared with it. You'll see what goes first.</p>
  <p><a class="button danger" href="/admin/accounts/${a.id}/remove">Remove account…</a></p>`
  }
</section>`,
    { signedIn: true, admin: true, section: "accounts" },
  );
}

/** The confirmation before an admin removes another account (R6.4, as R5.1). */
export function adminRemoveAccountPage(a: AccountRow, owned: RemovedDevice[], sharedWithThem: number): SafeHtml {
  const n = owned.length;
  const name = a.display_name ?? a.email;
  return layout(
    "Remove account",
    html`<p><a href="/admin/accounts/${a.id}">← ${name}</a></p>
<h1>Remove ${name}'s account</h1>
<section class="card stack danger-zone">
  <p>${a.email}</p>
  ${
    n === 0
      ? html`<p>They don't own any devices, so none will be removed.</p>`
      : html`<p><strong>${n} device${n === 1 ? "" : "s"}</strong> will be removed with the account, with ${n === 1 ? "its" : "their"} settings, history and logs. If a panel is still plugged in, it shows a pairing code.</p>
  <ul class="removal">${owned.map(
    (d) => html`<li><strong>${d.name}</strong>${
      d.shares.length ? html`<div class="muted">These people lose access to it:</div><ul>${d.shares.map(shareItem)}</ul>` : html` <span class="muted">· not shared</span>`
    }</li>`,
  )}</ul>`
  }
  ${sharedWithThem ? html`<p>They'll also lose access to ${sharedWithThem === 1 ? "the device" : `the ${sharedWithThem} devices`} shared with them.</p>` : ""}
  <p class="muted">Their changes on other people's devices stay in that history under their name. They're signed out everywhere. This can't be undone.</p>
  <form method="post" action="/admin/accounts/${a.id}/remove" class="stack">
    <label class="check"><input type="checkbox" name="confirm" required> I want to remove ${name}'s account${n ? html` and ${n === 1 ? "its device" : `its ${n} devices`}` : ""}</label>
    <button class="danger">Remove account</button>
  </form>
  <p><a href="/admin/accounts/${a.id}">Keep the account</a></p>
</section>`,
    { signedIn: true, admin: true, section: "accounts" },
  );
}

/** One row of the admin's device list (R7.1). */
export type AdminDeviceRow = { device: DeviceCard; owner: { id: string; name: string | null; email: string } | undefined; shares: ShareInfo[] };

/** Every device with its owner, members and state (R7.1). */
export function adminDevicesPage(rows: AdminDeviceRow[], now: number, alertMs: number): SafeHtml {
  return layout(
    "All devices",
    html`<h1>All devices</h1>
${adminTabs("devices")}
${
  rows.length === 0
    ? html`<p class="muted">No devices yet.</p>`
    : html`<div class="stack">${rows.map(
        (r) => html`<div class="stack admin-device">
  ${deviceCards([r.device], now, alertMs)}
  <p class="muted">Owner: ${
    r.owner ? html`<a href="/admin/accounts/${r.owner.id}">${r.owner.name ?? "No name yet"}</a> ${r.owner.email}` : "none"
  } · ${r.shares.length ? html`Members: ${r.shares.map((m, i) => html`${i ? ", " : ""}${m.member ? html`${m.name ?? "No name yet"} (${m.email})` : html`${m.email} (hasn't signed in yet)`}`)}` : "not shared"}</p>
</div>`,
      )}</div>`
}`,
    { signedIn: true, admin: true, section: "accounts" },
  );
}

export function notFoundPage(): SafeHtml {
  return layout("Not found", html`<h1>Not found</h1><p><a href="/">Back to devices</a></p>`);
}
