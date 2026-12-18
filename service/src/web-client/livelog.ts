// The live log page (011 R2): lines from the service's Server-Sent Events stream, the
// latest 1 000 kept, with Pause / Resume / Clear, the device's online state and the
// number of lines it dropped. Lines are set as text, never as HTML.

type Entry = { t: number; lvl: "e" | "w" | "i" | "d"; msg: string };

const MAX_LINES = 1000; // R2.5
/** Device times before this are milliseconds since it started (clock not set yet). */
const PLAUSIBLE_SINCE = Date.UTC(2025, 0, 1);
const LEVELS: Record<Entry["lvl"], string> = { e: "error", w: "warning", i: "info", d: "debug" };

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

function start(): void {
  const list = $<HTMLOListElement>("live-lines");
  const state = $("live-state");
  const pauseButton = $<HTMLButtonElement>("live-pause");
  const held = $("live-held");
  const droppedNote = $("live-dropped");
  const tz = list.dataset.tz ?? "UTC";

  let time: Intl.DateTimeFormat;
  try {
    time = new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", second: "2-digit", fractionalSecondDigits: 3, hourCycle: "h23" });
  } catch {
    time = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit", fractionalSecondDigits: 3, hourCycle: "h23" });
  }
  const when = (t: number) => (t >= PLAUSIBLE_SINCE ? time.format(t) : `+${(t / 1000).toFixed(3)} s`);

  let paused = false;
  let waiting: Entry[] = [];
  let dropped = 0;

  const line = (e: Entry): HTMLLIElement => {
    const li = document.createElement("li");
    li.className = `lvl-${e.lvl}`;
    const tm = document.createElement("time");
    tm.textContent = when(e.t);
    if (e.t >= PLAUSIBLE_SINCE) tm.dateTime = new Date(e.t).toISOString();
    const lvl = document.createElement("b");
    lvl.textContent = LEVELS[e.lvl] ?? e.lvl;
    li.append(tm, " ", lvl, " ", e.msg);
    return li;
  };

  const show = (entries: Entry[]) => {
    if (!entries.length) return;
    // Follow the end of the list unless the reader scrolled up.
    const atEnd = window.innerHeight + window.scrollY >= document.body.scrollHeight - 40;
    list.append(...entries.slice(-MAX_LINES).map(line));
    while (list.children.length > MAX_LINES) list.firstElementChild?.remove();
    if (atEnd) window.scrollTo(0, document.body.scrollHeight);
  };

  const showHeld = () => {
    held.hidden = !paused;
    held.textContent = `Paused · ${waiting.length} new line${waiting.length === 1 ? "" : "s"} waiting`;
  };

  const setState = (s: "connecting" | "live" | "offline" | "lost") => {
    state.dataset.state = s;
    state.textContent = {
      connecting: "Connecting…",
      live: "Live",
      offline: "The device is offline — lines will appear when it reconnects.",
      lost: "Connection to radar lost, reconnecting…",
    }[s];
  };

  pauseButton.onclick = () => {
    paused = !paused;
    pauseButton.textContent = paused ? "Resume" : "Pause";
    if (!paused) {
      show(waiting);
      waiting = [];
    }
    showHeld();
  };
  $("live-clear").onclick = () => {
    list.replaceChildren();
    waiting = [];
    showHeld();
  };

  const onState = (ev: Event) => {
    const { online } = JSON.parse((ev as MessageEvent<string>).data) as { online: boolean };
    setState(online ? "live" : "offline");
  };
  const onLines = (ev: Event) => {
    const { entries, dropped: n } = JSON.parse((ev as MessageEvent<string>).data) as { entries: Entry[]; dropped: number };
    if (n > 0) {
      dropped += n;
      droppedNote.hidden = false;
      droppedNote.textContent = `${dropped} line${dropped === 1 ? "" : "s"} dropped by the device (more than 50 a second).`; // R2.7
    }
    if (paused) {
      waiting.push(...entries);
      if (waiting.length > MAX_LINES) waiting = waiting.slice(-MAX_LINES);
      showHeld();
    } else {
      show(entries);
    }
  };
  // EventSource reconnects by itself after a network error; the stream's first event sets
  // the state again (R2.6). An error answer (a proxy's 502 while radar restarts) closes it
  // for good, so then a new one is opened a little later. No reload either way.
  const connect = () => {
    const source = new EventSource(list.dataset.stream!);
    source.addEventListener("state", onState);
    source.addEventListener("lines", onLines);
    source.onerror = () => {
      setState("lost");
      if (source.readyState === EventSource.CLOSED) setTimeout(connect, 3000);
    };
  };
  connect();
}

start();
