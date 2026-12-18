import { z } from "zod";
import { html, type SafeHtml } from "../web/html.js";

// Settings forms generated from the Zod schema via JSON Schema (007 R4.2): a new screen
// type's settings appear without UI changes. Field names are dotted paths
// (`general.night.start`, `wifi.0.ssid`) that `parseForm` turns back into a document.

export type JsonSchema = {
  type?: string;
  title?: string;
  description?: string;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  items?: JsonSchema;
  /** Allowed values; numbers too (`z.literal([8, 10])`), rendered as a select either way. */
  enum?: (string | number)[];
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
  maxItems?: number;
  pattern?: string;
  format?: string;
  writeOnly?: boolean;
  /** Custom UI from `meta({ widget })`: "timezone" (007 R4.8), "map" (007 R4.9), "range" (a slider). */
  widget?: string;
  /** Autocomplete list name, from `meta({ suggest })`; filled by `renderForm`'s suggestions. */
  suggest?: string;
  /** Label of a list's add button, from `meta({ addLabel })` (007 R4.11). */
  addLabel?: string;
  /** Render an object's fields inline, without a box of its own. */
  flatten?: boolean;
  /** A top-level section only admins see and change (011 R1.2), from `meta({ adminOnly })`. */
  adminOnly?: boolean;
};

export type Suggestions = Record<string, { value: string; label: string }[]>;
/** Fields shown disabled with an explanation, by dotted path (e.g. screens gated by firmware, 008 R4.3). */
export type Locked = Record<string, string>;

export type FieldErrors = Record<string, string>;
export type FormBody = Record<string, string | string[] | undefined>;

const TIME_PATTERN = "^([01]\\d|2[0-3]):[0-5]\\d$";

export function toJsonSchema(schema: z.ZodType): JsonSchema {
  return z.toJSONSchema(schema, { io: "input", unrepresentable: "any" }) as JsonSchema;
}

function last(v: string | string[] | undefined): string | undefined {
  return Array.isArray(v) ? v[v.length - 1] : v;
}

const fid = (path: string) => `f-${path.replace(/[^a-zA-Z0-9_-]/g, "-")}`;
const get = (obj: unknown, key: string): unknown =>
  obj && typeof obj === "object" ? (obj as Record<string, unknown>)[key] : undefined;

/** The form for someone who isn't an admin: without the admin-only sections (011 R1.2). */
export function withoutAdminOnly(schema: JsonSchema): JsonSchema {
  const props = Object.entries(schema.properties ?? {}).filter(([, p]) => !p.adminOnly);
  return { ...schema, properties: Object.fromEntries(props), required: (schema.required ?? []).filter((k) => props.some(([p]) => p === k)) };
}

/** Top-level keys of the admin-only sections. */
export function adminOnlyKeys(schema: JsonSchema): string[] {
  return Object.entries(schema.properties ?? {})
    .filter(([, p]) => p.adminOnly)
    .map(([k]) => k);
}

/**
 * A document from someone who isn't an admin, with the admin-only sections taken from
 * `current` whatever was submitted (011 R1.2): their save never changes them.
 */
export function keepAdminOnly<T extends object>(schema: JsonSchema, submitted: T, current: unknown): T {
  const out: Record<string, unknown> = { ...(submitted as Record<string, unknown>) };
  for (const k of adminOnlyKeys(schema)) {
    const v = get(current, k);
    if (v === undefined) delete out[k];
    else out[k] = v;
  }
  return out as T;
}

function label(s: JsonSchema, key: string): string {
  return s.title ?? key.replace(/_/g, " ");
}

function errorFor(path: string, errors: FieldErrors): SafeHtml | string {
  const e = errors[path];
  return e ? html`<span class="error" id="${fid(path)}-err">${e}</span>` : "";
}

// Set for the duration of one synchronous renderForm() call.
let locked: Locked = {};

function leaf(s: JsonSchema, path: string, key: string, value: unknown, errors: FieldErrors, optional: boolean): SafeHtml {
  const id = fid(path);
  const lock = locked[path];
  if (lock && s.type === "boolean") {
    return html`<label class="check"><input type="hidden" name="${path}" value="false"><input type="checkbox" id="${id}" disabled> ${label(s, key)}</label><small class="locked">${lock}</small>`;
  }
  const invalid = errors[path] ? html` aria-invalid="true" aria-describedby="${id}-err"` : "";
  const hint = s.description ? html`<small>${s.description}</small>` : "";

  if (s.type === "boolean") {
    return html`<label class="check"><input type="hidden" name="${path}" value="false"><input type="checkbox" id="${id}" name="${path}" value="true"${value === true ? html` checked` : ""}${invalid}> ${label(s, key)}</label>${hint}${errorFor(path, errors)}`;
  }
  if (s.widget === "timezone") {
    // Every IANA zone, grouped by region; typing jumps to a match (007 R4.8).
    const zones = new Set(Intl.supportedValuesOf("timeZone"));
    zones.add("UTC");
    if (typeof value === "string" && value) zones.add(value);
    const groups = new Map<string, string[]>();
    for (const z of [...zones].sort()) {
      const region = z.includes("/") ? z.slice(0, z.indexOf("/")) : "Other";
      groups.set(region, [...(groups.get(region) ?? []), z]);
    }
    const opts = [...groups].map(
      ([region, list]) =>
        html`<optgroup label="${region}">${list.map((z) => html`<option value="${z}"${z === value ? html` selected` : ""}>${z.replace(/_/g, " ")}</option>`)}</optgroup>`,
    );
    return html`<label for="${id}">${label(s, key)}</label><select id="${id}" name="${path}"${invalid}>${opts}</select>${hint}${errorFor(path, errors)}`;
  }
  if (s.enum) {
    const opts = s.enum.map((o) => html`<option value="${o}"${o === value || String(o) === value ? html` selected` : ""}>${o}</option>`);
    return html`<label for="${id}">${label(s, key)}</label><select id="${id}" name="${path}"${invalid}>${opts}</select>${hint}${errorFor(path, errors)}`;
  }
  if (s.type === "integer" || s.type === "number") {
    const step = s.type === "integer" ? "1" : "any";
    const min = s.minimum !== undefined ? html` min="${s.minimum}"` : "";
    const max = s.maximum !== undefined ? html` max="${s.maximum}"` : "";
    const v = typeof value === "number" || typeof value === "string" ? value : "";
    if (s.widget === "range" && s.minimum !== undefined && s.maximum !== undefined) {
      // A slider with its value beside it; /static/web/web-client/lists.js keeps the number current.
      return html`<label for="${id}">${label(s, key)}</label><div class="range"><input type="range" id="${id}" name="${path}" value="${v}" step="${step}"${min}${max}${invalid}><output for="${id}">${v}</output></div>${hint}${errorFor(path, errors)}`;
    }
    return html`<label for="${id}">${label(s, key)}</label><input type="number" inputmode="decimal" id="${id}" name="${path}" value="${v}" step="${step}"${min}${max}${optional ? "" : html` required`}${invalid}>${hint}${errorFor(path, errors)}`;
  }
  if (s.writeOnly) {
    // Never sent back to the browser (007 NFR4); empty input keeps the saved value.
    const saved = typeof value === "string" && value !== "";
    return html`<label for="${id}">${label(s, key)}</label><input type="password" id="${id}" name="${path}" value="" autocomplete="new-password" placeholder="${saved ? "•••••• (saved — leave empty to keep)" : ""}"${invalid}>${hint}${errorFor(path, errors)}`;
  }
  // Zod `z.iso.date()` comes through as format "date" → a date picker.
  const type = s.pattern === TIME_PATTERN ? "time" : s.format === "date" ? "date" : "text";
  const max = s.maxLength !== undefined ? html` maxlength="${s.maxLength}"` : "";
  const list = s.suggest ? html` list="dl-${s.suggest}" autocomplete="off"` : "";
  const v = typeof value === "string" ? value : "";
  return html`<label for="${id}">${label(s, key)}</label><input type="${type}" id="${id}" name="${path}" value="${v}"${max}${list}${invalid}>${hint}${errorFor(path, errors)}`;
}

function node(s: JsonSchema, path: string, key: string, value: unknown, errors: FieldErrors, optional: boolean, depth: number): SafeHtml {
  if (s.type === "object") {
    const props = Object.entries(s.properties ?? {});
    if (props.length === 0) return html``;
    const inner = props.map(([k, child]) =>
      node(child, path ? `${path}.${k}` : k, k, get(value, k), errors, !(s.required ?? []).includes(k), depth + 1),
    );
    if (s.widget === "screen-order") return screensSection(s, path, value, errors);
    if (depth === 0 || s.flatten) return html`${inner}`;
    if (s.widget === "map") {
      // Progressive enhancement: the inputs work alone; /static/web/web-client/map.js adds the map (007 R4.9, R4.10).
      return html`<fieldset class="stack"><legend>${label(s, key)}</legend><div class="map" data-map-for="${path}" hidden></div><p class="muted map-hint" hidden>Click the map or drag the marker to set the location.</p>${inner}</fieldset>`;
    }
    return depth === 1
      ? html`<section class="card stack" id="${fid(path)}"><h2>${label(s, key)}</h2>${s.description ? html`<p class="muted">${s.description}</p>` : ""}${errorFor(path, errors)}${inner}</section>`
      : html`<fieldset class="stack"><legend>${label(s, key)}</legend>${inner}</fieldset>`;
  }
  if (s.type === "array" && s.items?.type === "object") {
    const items = Array.isArray(value) ? value : [];
    const body = listEditor(s, path, key, items, errors);
    return depth === 1
      ? html`<section class="card stack" id="${fid(path)}"><h2>${label(s, key)}</h2>${body}</section>`
      : html`<div class="list-field"><span class="list-label" id="${fid(path)}-label">${label(s, key)}</span>${body}</div>`;
  }
  return html`<div class="field">${leaf(s, path, key, value, errors, optional)}</div>`;
}

const ROTATION_KEYS = new Set(["enabled", "position"]);

/**
 * Screens (007 R4.13): one "Rotation" section to order every screen type by drag and drop
 * and switch it in or out, then one section per type with only its own options. The
 * order is kept in hidden `screens.<id>.position` inputs that /static/web/web-client/lists.js
 * renumbers; without JavaScript the ↑ ↓ buttons are missing but saving still works.
 */
function screensSection(s: JsonSchema, path: string, value: unknown, errors: FieldErrors): SafeHtml {
  const types = Object.entries(s.properties ?? {})
    .map(([id, t], i) => ({ id, t, v: get(value, id), pos: Number(get(get(value, id), "position")) || i + 1 }))
    .sort((a, b) => a.pos - b.pos);
  const rows = types.map(({ id, t, v }, i) => {
    const p = `${path}.${id}`;
    const lock = locked[`${p}.enabled`];
    const on = get(v, "enabled") === true;
    const box = lock
      ? html`<input type="hidden" name="${p}.enabled" value="false"><input type="checkbox" id="${fid(p)}-enabled" disabled>`
      : html`<input type="hidden" name="${p}.enabled" value="false"><input type="checkbox" id="${fid(p)}-enabled" name="${p}.enabled" value="true"${on ? html` checked` : ""}>`;
    return html`<li class="order-row" data-id="${id}">
<span class="drag-handle" aria-hidden="true" hidden>⠿</span>
<label class="check order-name" for="${fid(p)}-enabled">${box} ${label(t, id)}</label>
<input type="hidden" name="${p}.position" value="${i + 1}" data-position>
<span class="list-tools" hidden><button type="button" class="icon" data-act="up" aria-label="Move ${label(t, id)} up">↑</button><button type="button" class="icon" data-act="down" aria-label="Move ${label(t, id)} down">↓</button></span>
${lock ? html`<small class="locked">${lock}</small>` : ""}${errorFor(`${p}.enabled`, errors)}
</li>`;
  });
  const sections = types.map(({ id, t, v }) => {
    const p = `${path}.${id}`;
    const fields = Object.entries(t.properties ?? {})
      .filter(([k]) => !ROTATION_KEYS.has(k))
      .map(([k, child]) => node(child, `${p}.${k}`, k, get(v, k), errors, !(t.required ?? []).includes(k), 2));
    return html`<section class="card stack" id="${fid(p)}"><h2>${label(t, id)}</h2>${fields}</section>`;
  });
  return html`<section class="card stack" id="${fid(path)}"><h2>Screens</h2>
<p class="muted">Drag to change the order. Switched-off screens are skipped.</p>
<ol class="order" data-order="${path}">${rows}</ol>
</section>${sections}`;
}

/**
 * A list edited in place (007 R4.11): compact rows with move/remove buttons and an add
 * button, driven by /static/web/web-client/lists.js. Without JavaScript there is one blank
 * row to fill in and a Remove checkbox per row, so the form still works.
 */
function listEditor(s: JsonSchema, path: string, key: string, items: unknown[], errors: FieldErrors): SafeHtml {
  const item = s.items!;
  const single = Object.keys(item.properties ?? {}).length === 1;
  const rows = items.map((it, i) => listRow(item, `${path}.${i}`, it, errors, single, false));
  const canAdd = s.maxItems === undefined || items.length < s.maxItems;
  const blank = canAdd ? listRow(item, `${path}.${items.length}`, undefined, errors, single, true) : "";
  const addLabel = s.addLabel ?? `Add ${label(s, key).toLowerCase()}`;
  return html`<div class="list" data-list="${path}" data-max="${s.maxItems ?? ""}">
${s.description ? html`<p class="muted">${s.description}</p>` : ""}${errorFor(path, errors)}
<ol class="list-rows" aria-labelledby="${fid(path)}-label">${rows}${blank}</ol>
<template>${listRow(item, `${path}.__i__`, undefined, {}, single, true)}</template>
<button type="button" class="secondary list-add" hidden>+ ${addLabel}</button>
</div>`;
}

function listRow(s: JsonSchema, path: string, item: unknown, errors: FieldErrors, single: boolean, blank: boolean): SafeHtml {
  const fields = Object.entries(s.properties ?? {}).map(([k, child]) =>
    node(child, `${path}.${k}`, k, get(item, k), errors, true, 3),
  );
  const remove = blank
    ? ""
    : html`<label class="check list-nojs"><input type="checkbox" name="${path}._remove" value="true"> Remove</label>`;
  return html`<li class="list-row${single ? " single" : ""}${blank ? " list-new" : ""}">
<span class="drag-handle" aria-hidden="true" hidden>⠿</span>
<div class="list-fields">${fields}</div>${remove}
<span class="list-tools" hidden><button type="button" class="icon" data-act="up" aria-label="Move up">↑</button><button type="button" class="icon" data-act="down" aria-label="Move down">↓</button><button type="button" class="icon" data-act="remove" aria-label="Remove">✕</button></span>
</li>`;
}

/**
 * A config path as people read it, from the schema's titles: "general.updates.window_end"
 * → "General › Update window › Until" (settings history, 007 design "Look and feel").
 */
export function fieldLabel(schema: JsonSchema, path: string): string {
  const parts: string[] = [];
  let node: JsonSchema | undefined = schema;
  for (const seg of path.split(".")) {
    if (!node) {
      parts.push(seg.replace(/_/g, " "));
      continue;
    }
    if (/^\d+$/.test(seg) && node.items) {
      parts[parts.length - 1] = `${parts[parts.length - 1] ?? ""} #${Number(seg) + 1}`;
      node = node.items;
      continue;
    }
    const child: JsonSchema | undefined = node.properties?.[seg];
    if (child?.title) parts.push(child.title);
    else if (seg !== "settings") parts.push(seg.charAt(0).toUpperCase() + seg.slice(1).replace(/_/g, " "));
    node = child;
  }
  return parts.join(" › ");
}

export function renderForm(
  schema: JsonSchema,
  value: unknown,
  errors: FieldErrors = {},
  suggestions: Suggestions = {},
  lockedFields: Locked = {},
): SafeHtml {
  locked = lockedFields;
  const lists = Object.entries(suggestions).map(
    ([name, items]) => html`<datalist id="dl-${name}">${items.map((i) => html`<option value="${i.value}">${i.label}</option>`)}</datalist>`,
  );
  return html`${node(schema, "", "", value, errors, false, 0)}${lists}`;
}

// ---- Parsing ---------------------------------------------------------------

function coerceLeaf(s: JsonSchema, raw: string | undefined): unknown {
  if (s.type === "boolean") return raw === "true";
  if (s.type === "integer" || s.type === "number") {
    if (raw === undefined || raw.trim() === "") return undefined;
    const n = Number(raw);
    return Number.isFinite(n) ? n : raw; // let validation report it
  }
  return raw?.trim() ?? undefined;
}

function isEmpty(v: unknown): boolean {
  if (v === undefined || v === "" || v === false) return true;
  if (v && typeof v === "object") return Object.values(v).every(isEmpty);
  return false;
}

function parseNode(s: JsonSchema, path: string, body: FormBody, previous: unknown): unknown {
  if (s.type === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, child] of Object.entries(s.properties ?? {})) {
      const v = parseNode(child, path ? `${path}.${k}` : k, body, get(previous, k));
      if (v !== undefined) out[k] = v;
    }
    return out;
  }
  if (s.type === "array" && s.items?.type === "object") {
    const indices = new Set<number>();
    const prefix = `${path}.`;
    for (const key of Object.keys(body)) {
      const m = key.startsWith(prefix) ? /^(\d+)\./.exec(key.slice(prefix.length)) : null;
      if (m) indices.add(Number(m[1]));
    }
    const prevItems = Array.isArray(previous) ? previous : [];
    const out: unknown[] = [];
    for (const i of [...indices].sort((a, b) => a - b)) {
      if (last(body[`${path}.${i}._remove`]) === "true") continue;
      const item = parseNode(s.items, `${path}.${i}`, body, undefined) as Record<string, unknown>;
      if (isEmpty(item)) continue;
      out.push(keepWriteOnly(s.items, item, prevItems));
    }
    return out;
  }
  return coerceLeaf(s, last(body[path]));
}

/** An empty write-only field keeps the value of the saved item that matches on every other field. */
function keepWriteOnly(s: JsonSchema, item: Record<string, unknown>, previous: unknown[]): Record<string, unknown> {
  const props = Object.entries(s.properties ?? {});
  const secret = props.filter(([, p]) => p.writeOnly).map(([k]) => k);
  if (secret.length === 0) return item;
  const match = previous.find((p) =>
    props.every(([k, ps]) => ps.writeOnly || get(p, k) === item[k]),
  ) as Record<string, unknown> | undefined;
  const out = { ...item };
  for (const k of secret) if ((out[k] === undefined || out[k] === "") && match) out[k] = match[k];
  return out;
}

export function parseForm(schema: JsonSchema, body: FormBody, previous: unknown): unknown {
  return parseNode(schema, "", body, previous);
}

/** Zod issues → `{ "dotted.path": message }` for field-level messages (007 R4.3). */
export function fieldErrors(error: z.ZodError): FieldErrors {
  const out: FieldErrors = {};
  for (const issue of error.issues) {
    const path = issue.path.join(".");
    out[path] ??= issue.message;
  }
  return out;
}
