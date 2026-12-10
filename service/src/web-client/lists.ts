// In-place editing for the settings form: lists of entries (coins, Wi-Fi networks,
// followed flights — 007 R4.11) and the screen rotation order (007 R4.13). Rows move by
// drag and drop (mouse, touch, pen) or with the ↑ ↓ buttons. The server renders a working
// form without JavaScript; this script upgrades it, and keeps slider values visible.

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const idOf = (path: string) => `f-${path.replace(/[^a-zA-Z0-9_-]/g, "-")}`;

/** Drag a row by its handle; it swaps with a neighbour once the pointer passes that neighbour's middle. */
function draggable(container: HTMLElement, rowSelector: string, changed: () => void): void {
  container.querySelectorAll<HTMLElement>(".drag-handle").forEach((h) => (h.hidden = false));
  container.addEventListener("pointerdown", (e) => {
    const handle = (e.target as HTMLElement).closest<HTMLElement>(".drag-handle");
    const row = handle?.closest<HTMLElement>(rowSelector);
    if (!handle || !row || e.button !== 0) return;
    e.preventDefault();
    row.classList.add("dragging");
    const mid = (el: Element) => el.getBoundingClientRect().top + (el as HTMLElement).offsetHeight / 2;
    const move = (ev: PointerEvent) => {
      // A fast drag can pass several rows in one event: keep swapping until settled.
      let moved = false;
      for (let prev = row.previousElementSibling; prev && ev.clientY < mid(prev); prev = row.previousElementSibling) {
        prev.before(row);
        moved = true;
      }
      for (let next = row.nextElementSibling; next && ev.clientY > mid(next); next = row.nextElementSibling) {
        next.after(row);
        moved = true;
      }
      if (moved) changed();
    };
    // Listen on the window, not with pointer capture: moving the row in the DOM would
    // release the capture and end the drag after the first swap.
    const end = (ev: PointerEvent) => {
      if (ev.pointerId !== e.pointerId) return;
      row.classList.remove("dragging");
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
    };
    const onMove = (ev: PointerEvent) => {
      if (ev.pointerId === e.pointerId) move(ev);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  });
}

/** ↑ ↓ (and ✕ for lists) buttons; focus stays where the user is. */
function buttons(container: HTMLElement, rowSelector: string, changed: () => void, onRemove?: (row: HTMLElement) => HTMLElement) {
  container.querySelectorAll<HTMLElement>(".list-tools").forEach((t) => (t.hidden = false));
  container.addEventListener("click", (e) => {
    const button = (e.target as HTMLElement).closest<HTMLButtonElement>("button[data-act]");
    const row = button?.closest<HTMLElement>(rowSelector);
    if (!button || !row) return;
    const act = button.dataset.act;
    if (act === "up" && row.previousElementSibling) row.previousElementSibling.before(row);
    if (act === "down" && row.nextElementSibling) row.nextElementSibling.after(row);
    if (act === "remove" && onRemove) onRemove(row).focus();
    else button.focus();
    changed();
  });
}

function setButtonsState(rows: HTMLElement[]): void {
  rows.forEach((row, i) => {
    const up = row.querySelector<HTMLButtonElement>('[data-act="up"]');
    const down = row.querySelector<HTMLButtonElement>('[data-act="down"]');
    if (up) up.disabled = i === 0;
    if (down) down.disabled = i === rows.length - 1;
  });
}

/** Screen rotation order (007 R4.13): positions follow the order on screen. */
function setupOrder(list: HTMLElement): void {
  const renumber = () => {
    const rows = [...list.children] as HTMLElement[];
    rows.forEach((row, i) => (row.querySelector<HTMLInputElement>("[data-position]")!.value = String(i + 1)));
    setButtonsState(rows);
  };
  draggable(list, ".order-row", renumber);
  buttons(list, ".order-row", renumber);
  renumber();
}

/** A list of entries (007 R4.11): add, move, remove; names follow the order on screen. */
function setupList(list: HTMLElement): void {
  const path = list.dataset.list!;
  const max = Number(list.dataset.max) || Infinity;
  const rows = list.querySelector<HTMLOListElement>(".list-rows")!;
  const template = list.querySelector<HTMLTemplateElement>("template")!;
  const add = list.querySelector<HTMLButtonElement>(".list-add")!;
  const nameRe = new RegExp(`^${escapeRe(path)}\\.(\\d+|__i__)\\.`);
  const idRe = new RegExp(`^${escapeRe(idOf(path))}-(\\d+|__i__)-`);

  // Upgrade the server-rendered fallback: no Remove checkboxes, no blank row.
  list.querySelectorAll(".list-nojs").forEach((el) => el.remove());
  list.querySelectorAll<HTMLElement>(".list-new").forEach((row) => {
    const filled = [...row.querySelectorAll<HTMLInputElement>("input:not([type=hidden])")].some((i) => i.value.trim());
    if (filled) row.classList.remove("list-new");
    else row.remove();
  });
  add.hidden = false;

  const renumber = () => {
    const all = [...rows.children] as HTMLElement[];
    all.forEach((row, i) => {
      row.querySelectorAll<HTMLElement>("[name],[id],[for],[aria-describedby]").forEach((el) => {
        const name = el.getAttribute("name");
        if (name) el.setAttribute("name", name.replace(nameRe, `${path}.${i}.`));
        for (const attr of ["id", "for", "aria-describedby"]) {
          const v = el.getAttribute(attr);
          if (v) el.setAttribute(attr, v.replace(idRe, `${idOf(path)}-${i}-`));
        }
      });
    });
    setButtonsState(all);
    add.disabled = all.length >= max;
  };

  add.addEventListener("click", () => {
    const row = template.content.firstElementChild!.cloneNode(true) as HTMLElement;
    row.classList.remove("list-new");
    row.querySelectorAll<HTMLElement>(".list-tools, .drag-handle").forEach((el) => (el.hidden = false));
    rows.append(row);
    renumber();
    row.querySelector<HTMLInputElement>("input:not([type=hidden])")?.focus();
  });

  draggable(rows, ".list-row", renumber);
  buttons(rows, ".list-row", renumber, (row) => {
    const next = (row.nextElementSibling ?? row.previousElementSibling) as HTMLElement | null;
    row.remove();
    return next?.querySelector<HTMLButtonElement>('[data-act="remove"]') ?? add;
  });
  renumber();
}

document.querySelectorAll<HTMLElement>(".order[data-order]").forEach(setupOrder);
document.querySelectorAll<HTMLElement>(".list[data-list]").forEach(setupList);

// Sliders show their value beside them (brightness).
document.querySelectorAll<HTMLInputElement>('.range input[type="range"]').forEach((input) => {
  const out = input.parentElement?.querySelector("output");
  if (out) input.addEventListener("input", () => (out.value = input.value));
});

export {};
