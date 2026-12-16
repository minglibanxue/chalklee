import { describe, expect, it } from "vitest";
import { FailureThrottle, PAIRING_CODE_LIFETIME_MS, PairingCode, remoteAddresses, remoteDeviceName, remoteHostAllowed, remoteSourceAllowed } from "./remoteAccess";

describe("remote access rules", () => {
  it("reaches only this computer's LAN and Tailscale", () => {
    for (const address of ["127.0.0.1", "::1", "192.168.1.20", "::ffff:10.0.0.7", "172.20.1.1", "100.101.102.103", "fd7a:115c:a1e0::5", "fe80::1%en0"]) expect(remoteSourceAllowed(address), address).toBe(true);
    for (const address of ["8.8.8.8", "::ffff:203.0.113.9", "2001:db8::1", "240e:1:2::3", "", undefined]) expect(remoteSourceAllowed(address), String(address)).toBe(false);
  });

  it("answers to addresses and Tailscale names but not to another site's domain", () => {
    for (const host of ["192.168.1.36:5275", "[fd7a:115c:a1e0::1]:5275", "localhost:5275", "macbook.tail1234.ts.net"]) expect(remoteHostAllowed(host), host).toBe(true);
    for (const host of ["attacker.example:5275", "ts.net.attacker.example", "evil-ts.net", "", undefined]) expect(remoteHostAllowed(host), String(host)).toBe(false);
  });

  it("lists the LAN before Tailscale and leaves out loopback and virtual machine networks", () => {
    const entry = (address: string, internal = false) => ({ address, family: "IPv4" as const, internal, netmask: "255.255.255.0", mac: "", cidr: null });
    expect(remoteAddresses(5275, {
      lo0: [entry("127.0.0.1", true)],
      utun4: [entry("100.88.1.2")],
      en0: [entry("192.168.1.36")],
      bridge100: [entry("10.211.55.2")],
      en1: [entry("8.8.4.4")]
    })).toEqual([{ kind: "lan", url: "http://192.168.1.36:5275" }, { kind: "tailscale", url: "http://100.88.1.2:5275" }]);
  });

  it("keeps a device's own name short and plain", () => {
    expect(remoteDeviceName("  iPad 上的\u0000 Safari\n")).toBe("iPad 上的 Safari");
    expect(remoteDeviceName("x".repeat(80))).toHaveLength(40);
    expect(remoteDeviceName(42)).toBe("其他设备");
  });

  it("issues a code only when shown, for ten minutes", () => {
    let now = 1_000;
    const code = new PairingCode(() => {}, () => now);
    expect(code.attempt("123456")).toBe(false);
    const shown = code.current();
    expect(shown.code).toMatch(/^\d{6}$/);
    expect(code.current().code).toBe(shown.code);
    now += PAIRING_CODE_LIFETIME_MS;
    expect(code.attempt(shown.code)).toBe(false);
    expect(code.current().code).toMatch(/^\d{6}$/);
  });

  it("blocks an address for a while after repeated failures", () => {
    let now = 0;
    const throttle = new FailureThrottle(3, 1000, () => now);
    throttle.fail("a"); throttle.fail("a");
    expect(throttle.blocked("a")).toBe(false);
    throttle.fail("a");
    expect(throttle.blocked("a")).toBe(true);
    expect(throttle.blocked("b")).toBe(false);
    now = 1001;
    expect(throttle.blocked("a")).toBe(false);
  });
});
