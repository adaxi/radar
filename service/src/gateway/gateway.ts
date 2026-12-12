import type { FastifyBaseLogger } from "fastify";
import type { RawData, WebSocket } from "ws";
import { newPairingCode, newToken, normalisePairingCode, sha256 } from "../crypto.js";
import { parseDeviceMessage, type DeviceMessage, type ServiceMessage } from "../protocol/messages.js";
import { access, type Viewer } from "../accounts/access.js";
import type { DeviceRepo } from "../store/devices.js";

export type GatewayOptions = {
  devices: DeviceRepo;
  log: FastifyBaseLogger;
  now?: () => number;
  pairingTtlMs?: number; // 007 R3.5
  helloTimeoutMs?: number;
  pingIntervalMs?: number; // arch §6
  /** Unlinked connections waiting with a pairing code at the same time. */
  maxPairing?: number;
  maxBadMessagesPerMinute?: number;
};

export type ConnectedDevice = {
  deviceId: string;
  hwId: string;
  fw: string;
  caps: string[];
  connectedAt: number;
  /** From `hello`: the firmware the device just rolled back from (008 R2.3). */
  rolledBackFrom: string | undefined;
};

type Session = {
  socket: WebSocket;
  hwId?: string;
  fw?: string;
  caps: string[];
  rolledBackFrom?: string | undefined;
  deviceId?: string;
  pairing?: { code: string; expiresAt: number; timer: NodeJS.Timeout };
  badTimes: number[];
  alive: boolean;
  connectedAt: number;
};

export const DEVICE_PROTOCOL = "radar.v1";

/** The device token from `Authorization: Bearer …` (firmware) or a `token.…` subprotocol (browser emulator). */
export function deviceToken(headers: Record<string, string | string[] | undefined>): string | undefined {
  const auth = headers.authorization;
  const bearer = typeof auth === "string" ? /^Bearer\s+(\S+)$/i.exec(auth)?.[1] : undefined;
  if (bearer) return bearer;
  const protocols = String(headers["sec-websocket-protocol"] ?? "").split(",").map((p) => p.trim());
  return protocols.find((p) => p.startsWith("token."))?.slice("token.".length) || undefined;
}

type DeviceListener = (device: ConnectedDevice) => void;
type MessageListener = (deviceId: string, msg: DeviceMessage) => void;

/** One WebSocket per device, opened by the device (arch D3, 005 R4). */
export class DeviceGateway {
  private readonly online = new Map<string, Session>();
  private readonly pairing = new Map<string, Session>();
  private readonly readyListeners: DeviceListener[] = [];
  private readonly goneListeners: ((deviceId: string) => void)[] = [];
  private readonly messageListeners: MessageListener[] = [];
  private readonly now: () => number;
  private readonly opts: Required<Omit<GatewayOptions, "devices" | "log" | "now">>;

  constructor(private readonly deps: GatewayOptions) {
    this.now = deps.now ?? Date.now;
    this.opts = {
      pairingTtlMs: deps.pairingTtlMs ?? 15 * 60_000,
      helloTimeoutMs: deps.helloTimeoutMs ?? 10_000,
      pingIntervalMs: deps.pingIntervalMs ?? 20_000,
      maxBadMessagesPerMinute: deps.maxBadMessagesPerMinute ?? 10,
      maxPairing: deps.maxPairing ?? 50,
    };
  }

  onDeviceReady(fn: DeviceListener): void {
    this.readyListeners.push(fn);
  }

  onDeviceGone(fn: (deviceId: string) => void): void {
    this.goneListeners.push(fn);
  }

  onMessage(fn: MessageListener): void {
    this.messageListeners.push(fn);
  }

  isOnline(deviceId: string): boolean {
    return this.online.has(deviceId);
  }

  connected(deviceId: string): ConnectedDevice | undefined {
    const s = this.online.get(deviceId);
    return s && this.describe(s);
  }

  /** Sends a control message, optionally followed by one binary frame. False if offline. */
  send(deviceId: string, msg: ServiceMessage, binary?: Buffer): boolean {
    const s = this.online.get(deviceId);
    if (!s) return false;
    s.socket.send(JSON.stringify(msg));
    if (binary) s.socket.send(binary);
    return true;
  }

  handleConnection(socket: WebSocket, token: string | undefined): void {
    const session: Session = { socket, caps: [], badTimes: [], alive: true, connectedAt: this.now() };

    const helloTimer = setTimeout(() => socket.close(4000, "hello timeout"), this.opts.helloTimeoutMs);
    const pingTimer = setInterval(() => {
      if (!session.alive) return socket.terminate();
      session.alive = false;
      socket.ping();
    }, this.opts.pingIntervalMs);

    socket.on("pong", () => (session.alive = true));
    socket.on("message", (data: RawData, isBinary: boolean) => {
      if (isBinary) return this.bad(session, "unexpected binary frame");
      const parsed = parseDeviceMessage(data.toString());
      if (!parsed.ok) return this.bad(session, parsed.error);
      const msg = parsed.msg;
      if (msg.type === "hello") {
        clearTimeout(helloTimer);
        void this.onHello(session, msg, token).catch((err: unknown) => {
          this.deps.log.error({ err }, "hello handling failed");
          socket.close(1011, "internal error");
        });
        return;
      }
      if (!session.deviceId) return this.bad(session, `${msg.type} before pairing`);
      for (const fn of this.messageListeners) fn(session.deviceId, msg);
    });
    socket.on("close", () => {
      clearTimeout(helloTimer);
      clearInterval(pingTimer);
      this.endPairing(session);
      if (session.deviceId && this.online.get(session.deviceId) === session) {
        this.online.delete(session.deviceId);
        for (const fn of this.goneListeners) fn(session.deviceId);
      }
    });
  }

  /**
   * Links the device showing `code` (007 R3.4). Returns its id, or null if no such code.
   * The account entering the code owns a new device (010 R4.2). Hardware that is already
   * a device of someone the claimant can't see (given away or reset without being
   * removed) becomes a new device: the old one is removed first, so its settings, history
   * and members don't pass to the new holder (010 design "Access to devices").
   */
  async claim(code: string, name: string, claimant?: Viewer): Promise<string | null> {
    const session = this.pairing.get(normalisePairingCode(code));
    if (!session?.pairing || !session.hwId || session.pairing.expiresAt <= this.now()) return null;
    if (claimant) {
      const existing = await this.deps.devices.findByHwId(session.hwId);
      if (existing?.owner_id && !access(claimant, existing, await this.deps.devices.sharedWith(existing.id))) {
        await this.deps.devices.remove(existing.id);
      }
    }
    const token = newToken();
    const deviceId = await this.deps.devices.link(session.hwId, name, sha256(token), claimant?.accountId ?? null);
    this.endPairing(session);
    session.socket.send(JSON.stringify({ type: "pair.ok", device_id: deviceId, token } satisfies ServiceMessage));
    await this.becomeOnline(session, deviceId);
    return deviceId;
  }

  /** Clears the credential and disconnects; the device falls back to pairing (007 R3.6). */
  async revoke(deviceId: string): Promise<void> {
    await this.deps.devices.revoke(deviceId);
    this.online.get(deviceId)?.socket.close(4001, "revoked");
  }

  /** Revokes, so a connected device goes back to pairing, then deletes it (007 R3.7). */
  async remove(deviceId: string): Promise<void> {
    await this.revoke(deviceId);
    await this.deps.devices.remove(deviceId);
  }

  pendingCodes(): string[] {
    return [...this.pairing.keys()];
  }

  private async onHello(session: Session, msg: Extract<DeviceMessage, { type: "hello" }>, token?: string) {
    if (session.hwId) return this.bad(session, "duplicate hello");
    session.hwId = msg.hw_id;
    session.fw = msg.fw;
    session.caps = msg.caps;
    session.rolledBackFrom = msg.rolled_back_from;

    if (token) {
      const device = await this.deps.devices.findByTokenHash(sha256(token));
      if (device && device.hw_id === msg.hw_id) return this.becomeOnline(session, device.id);
      session.socket.send(JSON.stringify({ type: "auth.invalid" } satisfies ServiceMessage));
    }
    this.startPairing(session);
  }

  private async becomeOnline(session: Session, deviceId: string): Promise<void> {
    session.deviceId = deviceId;
    // A newer connection from the same device replaces the old one.
    const previous = this.online.get(deviceId);
    if (previous && previous !== session) previous.socket.close(4002, "replaced");
    this.online.set(deviceId, session);
    // hello.ok goes out before any await: once the session is online, pushes (config,
    // screens) can reach it, and they must not overtake hello.ok.
    session.socket.send(
      JSON.stringify({ type: "hello.ok", device_id: deviceId, server_time: this.now() } satisfies ServiceMessage),
    );
    await this.deps.devices.touch(deviceId, session.fw ?? "?", new Date(this.now()));
    const device = this.describe(session);
    for (const fn of this.readyListeners) fn(device);
  }

  private startPairing(session: Session): void {
    this.endPairing(session);
    // Anyone can open the device socket; cap how many unpaired ones wait for a code.
    if (this.pairing.size >= this.opts.maxPairing) {
      session.socket.close(1013, "try again later");
      return;
    }
    let code = newPairingCode();
    while (this.pairing.has(code)) code = newPairingCode();
    const expiresAt = this.now() + this.opts.pairingTtlMs;
    // A fresh code replaces an expired one for as long as the device stays connected.
    const timer = setTimeout(() => this.startPairing(session), this.opts.pairingTtlMs);
    session.pairing = { code, expiresAt, timer };
    this.pairing.set(code, session);
    session.socket.send(JSON.stringify({ type: "pair.code", code, expires_at: expiresAt } satisfies ServiceMessage));
  }

  private endPairing(session: Session): void {
    if (!session.pairing) return;
    clearTimeout(session.pairing.timer);
    this.pairing.delete(session.pairing.code);
    delete session.pairing;
  }

  private bad(session: Session, reason: string): void {
    const now = this.now();
    session.badTimes = session.badTimes.filter((t) => now - t < 60_000);
    session.badTimes.push(now);
    this.deps.log.warn({ deviceId: session.deviceId, hwId: session.hwId, reason }, "bad device message");
    if (session.badTimes.length >= this.opts.maxBadMessagesPerMinute) {
      session.socket.close(1008, "too many bad messages");
    }
  }

  private describe(s: Session): ConnectedDevice {
    return {
      deviceId: s.deviceId ?? "",
      hwId: s.hwId ?? "",
      fw: s.fw ?? "",
      caps: s.caps,
      connectedAt: s.connectedAt,
      rolledBackFrom: s.rolledBackFrom,
    };
  }
}
