import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const electron = vi.hoisted(() => ({ userData: "", keychain: false }));
vi.mock("electron", () => ({
  app: { getPath: () => electron.userData },
  safeStorage: {
    // Linux without a keyring reports basic_text instead; either way there is no keychain.
    isEncryptionAvailable: () => electron.keychain,
    getSelectedStorageBackend: () => electron.keychain ? "gnome_libsecret" : "basic_text",
    encryptString: (value: string) => Buffer.from(`sealed:${value}`),
    decryptString: (value: Buffer) => value.toString().replace(/^sealed:/, "")
  }
}));

const load = async () => { vi.resetModules(); return import("./secrets"); };

describe("secrets", () => {
  beforeEach(async () => { electron.userData = await mkdtemp(path.join(tmpdir(), "chalklee-secrets-")); electron.keychain = false; });
  afterEach(async () => { await rm(electron.userData, { recursive: true, force: true }); });

  it("refuses to store a key without a keychain on the desktop", async () => {
    const { sealSecret } = await load();
    expect(() => sealSecret("sk-1")).toThrow("系统凭据加密服务不可用");
  });

  it("on a server without a keychain, seals with a key file only this account reads, and reads the key back", async () => {
    const { allowFileKeyWithoutKeychain, openSecret, sealSecret } = await load();
    allowFileKeyWithoutKeychain();
    const sealed = sealSecret("sk-密钥");
    expect(sealed.startsWith("file:v1:")).toBe(true);
    expect(sealed).not.toContain("sk-");
    expect(openSecret(sealed, "无法解密")).toBe("sk-密钥");
    expect((await stat(path.join(electron.userData, "server-secret.key"))).mode & 0o777).toBe(0o600);
    // Started again, the same key file reads it.
    const again = await load();
    expect(again.openSecret(sealed, "无法解密")).toBe("sk-密钥");
  });

  it("cannot read a key once the key file is lost or the sealed text altered, and never replaces a damaged key file", async () => {
    const { allowFileKeyWithoutKeychain, openSecret, sealSecret } = await load();
    allowFileKeyWithoutKeychain();
    const sealed = sealSecret("sk-1");
    expect(() => openSecret(sealed.slice(0, -4) + "AAAA", "无法解密 API Key")).toThrow("无法解密 API Key");
    await writeFile(path.join(electron.userData, "server-secret.key"), "short");
    const next = await load();
    next.allowFileKeyWithoutKeychain();
    expect(() => next.openSecret(sealed, "无法解密 API Key")).toThrow("无法解密 API Key");
    expect(() => next.sealSecret("sk-2")).toThrow("已损坏");
    expect(await readFile(path.join(electron.userData, "server-secret.key"), "utf8")).toBe("short");
  });

  it("uses the keychain when there is one, server or not", async () => {
    electron.keychain = true;
    const { allowFileKeyWithoutKeychain, openSecret, sealSecret } = await load();
    allowFileKeyWithoutKeychain();
    const sealed = sealSecret("sk-1");
    expect(Buffer.from(sealed, "base64").toString()).toBe("sealed:sk-1");
    expect(openSecret(sealed, "无法解密")).toBe("sk-1");
  });
});
