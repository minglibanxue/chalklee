import { createHash, randomBytes, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { BlockList, isIP } from "node:net";
import { networkInterfaces, type NetworkInterfaceInfo } from "node:os";
import path from "node:path";

/** The port other devices open. Fixed, so a paired device's bookmark keeps working. */
export const REMOTE_ACCESS_PORT = 5275;
/** How long a pairing code shown in settings can be used. */
export const PAIRING_CODE_LIFETIME_MS = 10 * 60 * 1000;
/** Wrong codes before the code shown is replaced; with six digits this leaves guessing no real chance. */
export const PAIRING_CODE_ATTEMPTS = 5;

export interface RemoteDevice {
  id: string;
  name: string;
  /** SHA-256 of the device's credential; the credential itself is kept only by the device. */
  tokenHash: string;
  pairedAt: number;
  lastSeenAt?: number;
}

interface RemoteAccessFile {
  enabled: boolean;
  shared?: string[];
  devices: RemoteDevice[];
}

export interface RemoteAddress {
  kind: "lan" | "tailscale";
  url: string;
}

const hash = (token: string) => createHash("sha256").update(token).digest("hex");
const sameText = (left: string, right: string) => {
  const a = Buffer.from(left), b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
};

/**
 * Whether remote access is on and which devices may use it, kept in the app's data folder: a device belongs to
 * this computer, never to a workspace that may be copied or shared.
 */
export class RemoteDeviceStore {
  private state: RemoteAccessFile = { enabled: false, devices: [] };
  private loaded?: Promise<void>;
  private writing: Promise<void> = Promise.resolve();
  private seenTimer?: ReturnType<typeof setTimeout>;
  constructor(private readonly file: string, private readonly now = () => Date.now()) {}

  load() {
    return this.loaded ??= readFile(this.file, "utf8").then(text => {
      const value = JSON.parse(text) as Partial<RemoteAccessFile>;
      const devices = Array.isArray(value.devices) ? value.devices.filter((device): device is RemoteDevice =>
        typeof device?.id === "string" && typeof device.name === "string" && /^[\da-f]{64}$/.test(String(device.tokenHash)) && typeof device.pairedAt === "number") : [];
      const shared = Array.isArray(value.shared) ? value.shared.filter((root): root is string => typeof root === "string" && path.isAbsolute(root)) : [];
      this.state = { enabled: value.enabled === true, devices, shared };
    }, () => undefined);
  }
  get enabled() { return this.state.enabled; }
  get devices(): readonly RemoteDevice[] { return this.state.devices; }

  get shared(): readonly string[] { return this.state.shared ?? []; }
  async setShared(roots: string[]) {
    await this.load();
    const previous = this.state.shared;
    this.state = { ...this.state, shared: roots };
    try { await this.save(); }
    catch (error) {
      if (this.state.shared === roots) this.state = { ...this.state, shared: previous };
      throw error;
    }
  }

  async setEnabled(enabled: boolean) {
    await this.load();
    this.state = { ...this.state, enabled };
    await this.save();
  }
  /** Adds a device and returns the credential it keeps; only its hash is stored here. */
  async add(name: string) {
    await this.load();
    const token = randomBytes(32).toString("hex");
    const device: RemoteDevice = { id: randomUUID(), name, tokenHash: hash(token), pairedAt: this.now() };
    this.state = { ...this.state, devices: [...this.state.devices, device] };
    await this.save();
    return { device, token };
  }
  async remove(id: string) {
    await this.load();
    const devices = this.state.devices.filter(device => device.id !== id);
    if (devices.length === this.state.devices.length) return false;
    this.state = { ...this.state, devices };
    await this.save();
    return true;
  }
  /** The device a credential belongs to; its last visit is saved at most once a minute. */
  authenticate(token: string) {
    if (!/^[\da-f]{64}$/.test(token)) return undefined;
    const tokenHash = hash(token);
    const device = this.state.devices.find(item => sameText(item.tokenHash, tokenHash));
    if (!device) return undefined;
    device.lastSeenAt = this.now();
    this.seenTimer ??= setTimeout(() => { this.seenTimer = undefined; void this.save().catch(() => undefined); }, 60_000);
    this.seenTimer.unref?.();
    return device;
  }
  async flush() {
    if (this.seenTimer) { clearTimeout(this.seenTimer); this.seenTimer = undefined; await this.save(); }
    await this.writing;
  }
  private save() {
    const text = JSON.stringify(this.state);
    const next = this.writing.catch(() => undefined).then(async () => {
      await mkdir(path.dirname(this.file), { recursive: true });
      const temporary = `${this.file}.${randomUUID()}.next`;
      await writeFile(temporary, text, { mode: 0o600 });
      await rename(temporary, this.file);
    });
    this.writing = next;
    return next;
  }
}

/**
 * The six-digit code a new device types. It exists only after settings has shown it, lasts ten minutes, is used
 * once, and is replaced after a few wrong tries.
 */
export class PairingCode {
  private value?: { code: string; expiresAt: number; failures: number };
  constructor(private readonly changed: () => void = () => {}, private readonly now = () => Date.now()) {}
  current() {
    if (!this.value || this.value.expiresAt <= this.now()) this.value = { code: String(randomInt(0, 1_000_000)).padStart(6, "0"), expiresAt: this.now() + PAIRING_CODE_LIFETIME_MS, failures: 0 };
    return { code: this.value.code, expiresAt: this.value.expiresAt };
  }
  /** Whether the code is right; any use of it, right or after too many wrong tries, ends it. */
  attempt(code: string) {
    const value = this.value;
    if (!value || value.expiresAt <= this.now()) return false;
    if (sameText(code, value.code)) { this.value = undefined; this.changed(); return true; }
    if (++value.failures >= PAIRING_CODE_ATTEMPTS) { this.value = undefined; this.changed(); }
    return false;
  }
  clear() { this.value = undefined; }
}

/** Slows down a source address that keeps sending wrong codes or credentials. */
export class FailureThrottle {
  private failures = new Map<string, { count: number; since: number; blockedUntil?: number }>();
  constructor(private readonly limit = 10, private readonly windowMs = 10 * 60 * 1000, private readonly now = () => Date.now()) {}
  blocked(address: string) {
    const entry = this.failures.get(address);
    if (!entry?.blockedUntil) return false;
    if (entry.blockedUntil > this.now()) return true;
    this.failures.delete(address);
    return false;
  }
  fail(address: string) {
    const now = this.now();
    const entry = this.failures.get(address);
    const current = entry && now - entry.since < this.windowMs ? entry : { count: 0, since: now };
    current.count++;
    if (current.count >= this.limit) current.blockedUntil = now + this.windowMs;
    this.failures.set(address, current);
    // Bound memory however many addresses try.
    if (this.failures.size > 4096) this.failures.delete(this.failures.keys().next().value!);
  }
}

const allowedSources = new BlockList();
// Loopback (and a local proxy such as `tailscale serve`), private and link-local networks, and Tailscale's
// 100.64.0.0/10 and fd7a:115c:a1e0::/48 (inside fc00::/7).
for (const [network, prefix] of [["127.0.0.0", 8], ["10.0.0.0", 8], ["172.16.0.0", 12], ["192.168.0.0", 16], ["169.254.0.0", 16], ["100.64.0.0", 10]] as const) allowedSources.addSubnet(network, prefix, "ipv4");
for (const [network, prefix] of [["::1", 128], ["fc00::", 7], ["fe80::", 10]] as const) allowedSources.addSubnet(network, prefix, "ipv6");
const tailscaleSources = new BlockList();
tailscaleSources.addSubnet("100.64.0.0", 10, "ipv4");
tailscaleSources.addSubnet("fd7a:115c:a1e0::", 48, "ipv6");

/** The address without its IPv4-in-IPv6 form or zone. */
export function plainAddress(address: string | undefined) {
  const value = (address ?? "").replace(/%.*$/, "");
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(value);
  return mapped ? mapped[1] : value;
}

/** Remote access reaches only devices on this computer's own networks: its LAN and its Tailscale network. */
export function remoteSourceAllowed(address: string | undefined) {
  const value = plainAddress(address), family = isIP(value);
  return family !== 0 && allowedSources.check(value, family === 4 ? "ipv4" : "ipv6");
}

/**
 * The names a page may be opened under: an address typed or scanned, or a Tailscale name (`tailscale serve`).
 * Any other name could be a site pointing its own domain at this computer.
 */
export function remoteHostAllowed(host: string | undefined) {
  if (!host) return false;
  let name: string;
  try { name = new URL(`http://${host}`).hostname; } catch { return false; }
  const bare = name.replace(/^\[|\]$/g, "");
  return isIP(bare) !== 0 || name === "localhost" || /^[a-z\d-]+(\.[a-z\d-]+)*\.ts\.net$/i.test(name);
}

/** What a device calls itself in the list, from the page; only shown to the teacher. */
export function remoteDeviceName(value: unknown) {
  const name = typeof value === "string" ? value.replace(/[\p{Cc}\p{Cf}]/gu, "").replace(/\s+/g, " ").trim().slice(0, 40) : "";
  return name || "其他设备";
}

const VIRTUAL_INTERFACE = /^(bridge|vmnet|vboxnet|docker|br-|veth|virbr|awdl|llw|anpi|ap\d|vEthernet|VMware|VirtualBox)/i;

/** Addresses other devices can open, LAN first, from the computer's own network interfaces. */
export function remoteAddresses(port: number, interfaces: NodeJS.Dict<NetworkInterfaceInfo[]> = networkInterfaces()): RemoteAddress[] {
  const lan: RemoteAddress[] = [], tailscale: RemoteAddress[] = [];
  for (const [name, entries] of Object.entries(interfaces)) {
    for (const entry of entries ?? []) {
      if (entry.internal || entry.family !== "IPv4") continue;
      if (tailscaleSources.check(entry.address, "ipv4")) tailscale.push({ kind: "tailscale", url: `http://${entry.address}:${port}` });
      else if (!VIRTUAL_INTERFACE.test(name) && remoteSourceAllowed(entry.address) && !entry.address.startsWith("169.254.")) lan.push({ kind: "lan", url: `http://${entry.address}:${port}` });
    }
  }
  return [...lan, ...tailscale];
}
