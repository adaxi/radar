import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CapturingMailer,
  createMailer,
  LogMailer,
  MailError,
  parseSender,
  ScalewayMailer,
  signInEmail,
  type MailMessage,
} from "../../src/mail/mailer.js";

type Seen = { method: string | undefined; url: string | undefined; headers: IncomingMessage["headers"]; body: unknown };

let server: Server;
let baseUrl: string;
let seen: Seen[] = [];
let respond: (res: ServerResponse) => void = (res) => res.writeHead(200).end("{}");

beforeAll(async () => {
  server = createServer((req, res) => {
    let raw = "";
    req.on("data", (c: Buffer) => (raw += c.toString()));
    req.on("end", () => {
      seen.push({ method: req.method, url: req.url, headers: req.headers, body: raw ? JSON.parse(raw) : undefined });
      respond(res);
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
});

beforeEach(() => {
  seen = [];
  respond = (res) => res.writeHead(200, { "content-type": "application/json" }).end("{}");
});

const msg: MailMessage = { to: "ana@example.org", subject: "Sign in to radar", text: "hello", html: "<p>hello</p>" };

function mailer(timeoutMs = 2_000): ScalewayMailer {
  return new ScalewayMailer({
    secretKey: "scw-secret",
    projectId: "11111111-2222-3333-4444-555555555555",
    region: "nl-ams",
    from: "radar <radar@example.com>",
    baseUrl,
    timeoutMs,
  });
}

describe("ScalewayMailer", () => {
  it("R1.10/D10: POSTs to the region's emails endpoint with X-Auth-Token and the JSON body", async () => {
    await mailer().send(msg);
    expect(seen).toHaveLength(1);
    const req = seen[0]!;
    expect(req.method).toBe("POST");
    expect(req.url).toBe("/transactional-email/v1alpha1/regions/nl-ams/emails");
    expect(req.headers["x-auth-token"]).toBe("scw-secret");
    expect(req.headers["content-type"]).toMatch(/application\/json/);
    expect(req.body).toEqual({
      from: { email: "radar@example.com", name: "radar" },
      to: [{ email: "ana@example.org" }],
      subject: "Sign in to radar",
      text: "hello",
      html: "<p>hello</p>",
      project_id: "11111111-2222-3333-4444-555555555555",
    });
  });

  it("R1.10: a 4xx answer is a failure", async () => {
    respond = (res) => res.writeHead(403, { "content-type": "application/json" }).end('{"message":"denied"}');
    const err = await mailer().send(msg).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(MailError);
    expect((err as MailError).status).toBe(403);
    expect((err as MailError).message).toMatch(/403.*denied/);
  });

  it("R1.10: a 5xx answer is a failure", async () => {
    respond = (res) => res.writeHead(503).end("busy");
    await expect(mailer().send(msg)).rejects.toMatchObject({ status: 503 });
  });

  it("R1.10: no answer within the timeout is a failure", async () => {
    respond = () => {}; // never answers
    await expect(mailer(100).send(msg)).rejects.toThrow(/timed out/);
  });

  it("R1.10: an unreachable API is a failure, and errors never carry the key or the link", async () => {
    const link = "https://radar.example.com/signin/link?t=secret-token";
    const m = new ScalewayMailer(
      { secretKey: "scw-secret", projectId: "p", region: "fr-par", from: "radar@example.com", baseUrl: "http://127.0.0.1:1" },
    );
    const err = (await m.send({ ...msg, text: link }).catch((e: unknown) => e)) as Error;
    expect(err).toBeInstanceOf(MailError);
    expect(err.message).not.toContain("scw-secret");
    expect(err.message).not.toContain("secret-token");
  });

  it("D10: uses the injected fetch and the real Scaleway URL by default", async () => {
    const f = vi.fn(async () => new Response("{}", { status: 200 }));
    const m = createMailer(
      { kind: "scaleway", secretKey: "k", projectId: "p", region: "fr-par", from: "radar <radar@example.com>" },
      { warn: vi.fn() },
      f as unknown as typeof fetch,
    );
    await m.send(msg);
    expect(f).toHaveBeenCalledOnce();
    expect((f.mock.calls[0] as unknown[])[0]).toBe(
      "https://api.scaleway.com/transactional-email/v1alpha1/regions/fr-par/emails",
    );
  });
});

describe("parseSender", () => {
  it("NFR5: reads a name and address, or a bare address", () => {
    expect(parseSender("radar <radar@example.com>")).toEqual({ name: "radar", email: "radar@example.com" });
    expect(parseSender('"Radar Bot" <bot@example.com>')).toEqual({ name: "Radar Bot", email: "bot@example.com" });
    expect(parseSender("radar@example.com")).toEqual({ name: "radar", email: "radar@example.com" });
  });
});

describe("LogMailer and CapturingMailer", () => {
  it("R1.10: createMailer picks LogMailer for RADAR_MAIL=log, which logs the link at warn", async () => {
    const warn = vi.fn();
    const m = createMailer({ kind: "log" }, { warn });
    expect(m).toBeInstanceOf(LogMailer);
    await m.send({ ...msg, text: "https://radar.example.com/signin/link?t=abc" });
    expect(warn).toHaveBeenCalledOnce();
    expect(JSON.stringify(warn.mock.calls[0])).toContain("signin/link?t=abc");
  });

  it("R1.10: CapturingMailer keeps messages and can be told to fail", async () => {
    const m = new CapturingMailer();
    await m.send(msg);
    expect(m.sent).toEqual([msg]);
    expect(m.last()).toEqual(msg);
    m.failWith = new MailError("down");
    await expect(m.send(msg)).rejects.toThrow("down");
    expect(m.sent).toHaveLength(1);
  });
});

describe("signInEmail", () => {
  const link = "https://radar.example.com/signin/link?t=abc&x=1";
  const mail = signInEmail(link, "https://radar.example.com");

  it("NFR5: text and HTML carry the link and say it expires in 15 minutes", () => {
    expect(mail.subject).toBe("Sign in to radar");
    expect(mail.text).toContain(link);
    expect(mail.text).toContain("15 minutes");
    expect(mail.text).toContain("works once");
    expect(mail.text).toContain("radar.example.com");
    expect(mail.text).toMatch(/didn't ask for it, ignore this email/);
    expect(mail.html).toContain('href="https://radar.example.com/signin/link?t=abc&amp;x=1"');
    expect(mail.html).toContain("15 minutes");
    expect(mail.html).toMatch(/ignore this email/);
  });

  it("NFR5: stays short", () => {
    expect(mail.text.length).toBeLessThan(400);
  });
});
