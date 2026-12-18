import { describe, expect, it } from "vitest";
import { parseDeviceMessage } from "../src/protocol/messages.js";

// arch §6
describe("parseDeviceMessage", () => {
  it("accepts a hello and defaults caps", () => {
    const r = parseDeviceMessage(JSON.stringify({ type: "hello", hw_id: "a1b2c3d4e5f6", fw: "0.1.0" }));
    expect(r).toEqual({ ok: true, msg: { type: "hello", hw_id: "a1b2c3d4e5f6", fw: "0.1.0", caps: [] } });
  });

  it("rejects bad JSON, unknown types and bad fields", () => {
    expect(parseDeviceMessage("{").ok).toBe(false);
    expect(parseDeviceMessage(JSON.stringify({ type: "nope" })).ok).toBe(false);
    expect(parseDeviceMessage(JSON.stringify({ type: "hello", hw_id: "XYZ", fw: "1" })).ok).toBe(false);
  });

  it("accepts live log batches with a dropped count (011 R2.2, R2.7)", () => {
    const live = { type: "log", live: true, dropped: 7, entries: [{ t: 1766073600000, lvl: "w", msg: "service: connection lost" }] };
    expect(parseDeviceMessage(JSON.stringify(live))).toEqual({ ok: true, msg: live });
    expect(parseDeviceMessage(JSON.stringify({ ...live, dropped: -1 })).ok).toBe(false);
    expect(parseDeviceMessage(JSON.stringify({ ...live, entries: [{ t: 1, lvl: "x", msg: "" }] })).ok).toBe(false);
  });
});
