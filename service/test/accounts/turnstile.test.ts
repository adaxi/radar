import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  createHumanCheck,
  FakeHumanCheck,
  NoHumanCheck,
  TurnstileVerifier,
} from "../../src/accounts/turnstile.js";

type Handler = (body: string, res: ServerResponse) => void;

const json = (status: number, value: unknown) => (_: string, res: ServerResponse) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(value));
};
const ok = { success: true, action: "signin", hostname: "radar.example.com" };

let server: Server;
let url: string;
let handler: Handler;
let bodies: string[];

beforeAll(async () => {
  server = createServer((req: IncomingMessage, res: ServerResponse) => {
    let body = "";
    req.on("data", (c: Buffer) => (body += c.toString()));
    req.on("end", () => {
      bodies.push(body);
      handler(body, res);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/siteverify`;
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(() => {
  bodies = [];
  handler = json(200, ok);
});

const verifier = (timeoutMs = 2000) =>
  new TurnstileVerifier({ secret: "s3cret", hostname: "radar.example.com", url, timeoutMs });

describe("TurnstileVerifier", () => {
  it("R1.12: passes when success, action signin and the hostname match", async () => {
    expect(await verifier().verify("tok", "203.0.113.7")).toBe("pass");
  });

  it("R1.12: sends secret, response and remoteip form-encoded", async () => {
    await verifier().verify("tok-123", "203.0.113.7");
    expect(bodies).toHaveLength(1);
    const p = new URLSearchParams(bodies[0]);
    expect(p.get("secret")).toBe("s3cret");
    expect(p.get("response")).toBe("tok-123");
    expect(p.get("remoteip")).toBe("203.0.113.7");
  });

  it("R1.12: fails on success:false", async () => {
    handler = json(200, { success: false, "error-codes": ["invalid-input-response"] });
    expect(await verifier().verify("tok", "203.0.113.7")).toBe("fail");
  });

  it("R1.12: fails on a token issued for another action", async () => {
    handler = json(200, { ...ok, action: "other" });
    expect(await verifier().verify("tok", "203.0.113.7")).toBe("fail");
  });

  it("R1.12: fails on a token issued on another hostname", async () => {
    handler = json(200, { ...ok, hostname: "evil.example.com" });
    expect(await verifier().verify("tok", "203.0.113.7")).toBe("fail");
  });

  it("R1.12: a missing or empty token fails without a request", async () => {
    expect(await verifier().verify("", "203.0.113.7")).toBe("fail");
    expect(await verifier().verify(undefined, "203.0.113.7")).toBe("fail");
    expect(bodies).toHaveLength(0);
  });

  it("R1.13: a 5xx is unreachable", async () => {
    handler = json(503, { error: "down" });
    expect(await verifier().verify("tok", "203.0.113.7")).toBe("unreachable");
  });

  it("R1.13: a timeout is unreachable", async () => {
    handler = () => {}; // never answers
    expect(await verifier(100).verify("tok", "203.0.113.7")).toBe("unreachable");
  });

  it("R1.13: a network error is unreachable", async () => {
    const v = new TurnstileVerifier({ secret: "s", hostname: "radar.example.com", url: "http://127.0.0.1:1/x" });
    expect(await v.verify("tok", "203.0.113.7")).toBe("unreachable");
  });
});

describe("createHumanCheck", () => {
  it("R1.12: RADAR_CAPTCHA=off always passes", async () => {
    const c = createHumanCheck({ kind: "off" }, "https://radar.example.com");
    expect(c).toBeInstanceOf(NoHumanCheck);
    expect(await c.verify(undefined, "203.0.113.7")).toBe("pass");
  });

  it("R1.12: turnstile checks the hostname of the public URL", async () => {
    const c = createHumanCheck(
      { kind: "turnstile", siteKey: "k", secret: "s3cret" },
      "https://radar.example.com/",
      (_input, init) => fetch(url, init),
    );
    expect(c).toBeInstanceOf(TurnstileVerifier);
    expect(await c.verify("tok", "203.0.113.7")).toBe("pass");
    expect(new URLSearchParams(bodies[0]).get("secret")).toBe("s3cret");
  });
});

describe("FakeHumanCheck", () => {
  it("answers what it is told and records calls", async () => {
    const f = new FakeHumanCheck();
    f.result = "unreachable";
    expect(await f.verify("t", "1.2.3.4")).toBe("unreachable");
    expect(f.calls).toEqual([{ token: "t", ip: "1.2.3.4" }]);
  });
});
