import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FakeDevice } from "../../src/devtools/fake-device.js";
import { createRegistry } from "../../src/screens/registry.js";
import { helloOn } from "../context.js";
import { signInAs, startDb, startServer, stopDb, type Running, type SignedIn, type TestDb } from "../helpers.js";

type Sse = { event: string; data: unknown };

/** An open Server-Sent Events stream, read as the events arrive. */
class Stream {
  readonly events: Sse[] = [];
  private readonly controller = new AbortController();
  private buffer = "";
  status = 0;
  contentType = "";

  async open(url: string, cookie: string): Promise<this> {
    const res = await fetch(url, { headers: { cookie, accept: "text/event-stream" }, signal: this.controller.signal });
    this.status = res.status;
    this.contentType = res.headers.get("content-type") ?? "";
    if (res.status !== 200 || !res.body) return this;
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    void (async () => {
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) return;
          this.buffer += value;
          let i: number;
          while ((i = this.buffer.indexOf("\n\n")) >= 0) {
            const block = this.buffer.slice(0, i);
            this.buffer = this.buffer.slice(i + 2);
            const event = /^event: (.+)$/m.exec(block)?.[1];
            const data = /^data: (.+)$/m.exec(block)?.[1];
            if (event && data) this.events.push({ event, data: JSON.parse(data) });
          }
        }
      } catch {
        // aborted
      }
    })();
    return this;
  }

  close(): void {
    this.controller.abort();
  }

  of(event: string): unknown[] {
    return this.events.filter((e) => e.event === event).map((e) => e.data);
  }
}

// 011 T3: live log page and stream (R2.1, R2.2, R2.4, R2.6, R2.8).
describe("live log (011 R2)", () => {
  let t: TestDb;
  let s: Running;
  let admin: SignedIn;
  let ana: SignedIn; // owner, not an admin
  let bob: SignedIn; // member
  const origin = "http://localhost:80";
  const streams: Stream[] = [];

  const get = (url: string, who?: SignedIn) => s.app.inject({ url, headers: who ? { cookie: who.cookie } : {} });
  const post = (url: string, data: Record<string, string>, who: SignedIn) =>
    s.app.inject({
      method: "POST",
      url,
      payload: new URLSearchParams(data).toString(),
      headers: { "content-type": "application/x-www-form-urlencoded", origin, cookie: who.cookie },
    });
  const stream = async (id: string, who: SignedIn) => {
    const st = await new Stream().open(`${s.baseUrl}/d/${id}/log/live/stream`, who.cookie);
    streams.push(st);
    return st;
  };
  let hw = 0;
  const pair = async () => {
    const d = new FakeDevice(s.wsUrl, `a12000000${String(++hw).padStart(3, "0")}`);
    await d.connect();
    d.hello();
    const { code } = await d.waitFor("pair.code");
    const res = await post("/devices/add", { code, name: `Bench ${hw}` }, ana);
    const id = (res.headers.location as string).split("/").pop()!;
    await d.waitFor("playlist");
    return { d, id };
  };
  const live = (d: FakeDevice, msgs: string[], dropped = 0) =>
    d.sendRaw(JSON.stringify({ type: "log", live: true, dropped, entries: msgs.map((msg, i) => ({ t: Date.now() + i, lvl: "i", msg })) }));

  beforeAll(async () => {
    t = await startDb();
    s = await startServer(t.db, { registry: createRegistry([helloOn]), liveLog: { renewMs: 300 } });
    admin = await signInAs(t.db);
    ana = await signInAs(t.db, { name: "Ana", role: "user" });
    bob = await signInAs(t.db, { name: "Bob", role: "user" });
  });
  afterAll(async () => {
    for (const st of streams) st.close();
    await s?.app.close();
    await stopDb(t);
  });

  it("offers admins a Live log button and page (R2.1)", async () => {
    const { d, id } = await pair();
    const device = await get(`/d/${id}`, admin);
    expect(device.body).toContain(`<a class="button secondary" href="/d/${id}/log/live">Live log</a>`);
    const page = await get(`/d/${id}/log/live`, admin);
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain("<h1>Live log</h1>");
    expect(page.body).toContain(`data-stream="/d/${id}/log/live/stream"`);
    expect(page.body).toContain('id="live-pause"');
    expect(page.body).toContain('id="live-clear"');
    expect(page.body).toContain("/static/web/web-client/livelog.js");
    d.close();
  });

  it("asks the device to stream while the page is open and passes its lines on within 2 s, storing none (R2.2, R2.4)", async () => {
    const { d, id } = await pair();
    const st = await stream(id, admin);
    expect(st.status).toBe(200);
    expect(st.contentType).toMatch(/^text\/event-stream/);
    await expect.poll(() => st.of("state")).toEqual([{ online: true }]);
    expect(await d.waitFor("log.live")).toEqual({ type: "log.live", for_s: 30 });

    const sentAt = Date.now();
    live(d, ["playlist: 3 screens", "screen hello received (812 bytes)"], 2);
    await expect.poll(() => st.of("lines"), { timeout: 2000, interval: 20 }).toHaveLength(1);
    expect(Date.now() - sentAt).toBeLessThan(2000);
    expect(st.of("lines")[0]).toMatchObject({
      dropped: 2,
      entries: [
        { lvl: "i", msg: "playlist: 3 screens" },
        { lvl: "i", msg: "screen hello received (812 bytes)" },
      ],
    });
    // Live lines aren't stored; ordinary log batches still are (007 R5.2).
    d.sendRaw(JSON.stringify({ type: "log", entries: [{ t: Date.now(), lvl: "w", msg: "config reverted after repeated crashes" }] }));
    await expect.poll(async () => (await s.health.logs(id)).map((l) => l.msg)).toEqual(["config reverted after repeated crashes"]);
    expect(st.of("lines")).toHaveLength(1);

    // Renewed while open (every 300 ms in this test, 10 s in production).
    const renewals = () => d.messages.filter((m) => m.type === "log.live").length;
    await expect.poll(renewals, { timeout: 3000 }).toBeGreaterThanOrEqual(3);
    // Closing the page stops the renewals (the device stops 30 s after the last, R2.3).
    st.close();
    await expect.poll(() => s.liveLog.viewers(id)).toBe(0);
    const after = renewals();
    await new Promise((r) => setTimeout(r, 900));
    expect(renewals()).toBe(after);
    d.close();
  });

  it("says when the device is offline and carries on when it reconnects (R2.6)", async () => {
    const { d, id } = await pair();
    const token = d.token;
    d.close();
    await expect.poll(() => s.gateway.isOnline(id)).toBe(false);
    const st = await stream(id, admin);
    await expect.poll(() => st.of("state")).toEqual([{ online: false }]);

    const back = new FakeDevice(s.wsUrl, d.hwId);
    await back.connect(token);
    back.hello();
    await expect.poll(() => st.of("state")).toEqual([{ online: false }, { online: true }]);
    await back.waitFor("log.live"); // asked again as soon as it's back
    live(back, ["service: connected"]);
    await expect.poll(() => st.of("lines")).toHaveLength(1);
    back.close();
    await expect.poll(() => st.of("state")).toEqual([{ online: false }, { online: true }, { online: false }]);
    st.close();
  });

  it("is not there for the owner, a member or someone signed out (R2.8)", async () => {
    const { d, id } = await pair();
    expect((await post(`/d/${id}/shares`, { email: "bob@example.com" }, ana)).statusCode).toBe(200);
    for (const who of [ana, bob]) {
      expect((await get(`/d/${id}`, who)).body).not.toContain("Live log");
      expect((await get(`/d/${id}/log/live`, who)).statusCode).toBe(404);
      const st = await stream(id, who);
      expect(st.status).toBe(404);
    }
    expect((await get(`/d/${id}/log/live`)).statusCode).toBe(302); // to sign-in, like every page
    expect(s.liveLog.viewers(id)).toBe(0);
    expect(d.messages.some((m) => m.type === "log.live")).toBe(false);
    d.close();
  });
});
