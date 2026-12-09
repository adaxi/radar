// In-place list editing for the settings form (007 R4.11): add, move and remove rows
// without saving; field names are renumbered so the saved order is the order on screen.
// The server renders a working no-JavaScript form; this script upgrades it.

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const idOf = (path: string) => `f-${path.replace(/[^a-zA-Z0-9_-]/g, "-")}`;

function setup(list: HTMLElement): void {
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
  list.querySelectorAll<HTMLElement>(".list-tools").forEach((t) => (t.hidden = false));
  add.hidden = false;

  /** Rewrites names and ids so row n uses index n, and updates the buttons' state. */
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
      row.querySelector<HTMLButtonElement>('[data-act="up"]')!.disabled = i === 0;
      row.querySelector<HTMLButtonElement>('[data-act="down"]')!.disabled = i === all.length - 1;
    });
    add.disabled = all.length >= max;
  };

  add.addEventListener("click", () => {
    const row = template.content.firstElementChild!.cloneNode(true) as HTMLElement;
    row.classList.remove("list-new");
    row.querySelector<HTMLElement>(".list-tools")!.hidden = false;
    rows.append(row);
    renumber();
    row.querySelector<HTMLInputElement>("input:not([type=hidden])")?.focus();
  });

  rows.addEventListener("click", (e) => {
    const button = (e.target as HTMLElement).closest<HTMLButtonElement>("button[data-act]");
    if (!button) return;
    const row = button.closest<HTMLElement>(".list-row")!;
    const act = button.dataset.act;
    if (act === "up" && row.previousElementSibling) row.previousElementSibling.before(row);
    if (act === "down" && row.nextElementSibling) row.nextElementSibling.after(row);
    if (act === "remove") {
      const next = (row.nextElementSibling ?? row.previousElementSibling) as HTMLElement | null;
      row.remove();
      (next?.querySelector<HTMLButtonElement>('[data-act="remove"]') ?? add).focus();
    } else {
      button.focus();
    }
    renumber();
  });

  renumber();
}

document.querySelectorAll<HTMLElement>(".list[data-list]").forEach(setup);

export {};
