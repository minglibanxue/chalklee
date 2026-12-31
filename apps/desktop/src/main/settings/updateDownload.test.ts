import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseUpdateChannel } from "./updateChannel";
import { retireOldDownloads } from "./updateDownload";
import { AppUpdateService } from "./updates";

const { privateKey, publicKey } = generateKeyPairSync("ed25519");
const channel = parseUpdateChannel({
  publicKey: publicKey.export({ type: "spki", format: "der" }).toString("base64"),
  feeds: ["https://updates.example.org/latest.json", "https://backup.example.org/latest.json"],
  mirrors: ["https://downloads.example.org/"]
});
const version = "1.2.3";
const body = "sample-package";
const sha256 = createHash("sha256").update(body).digest("hex");
const name = `ChalkLee-${version}-win-x64.exe`;
function feed(changes = {}, damaged = false) {
  const payload = JSON.stringify({
    product: "com.chalklee.desktop", version, publishedAt: "2026-01-01", notes: "说明",
    files: [{ name, sha256, size: body.length }], ...changes
  });
  const signature = sign(null, Buffer.from(payload), privateKey).toString("base64");
  return new Response(JSON.stringify({ payload: damaged ? payload + " " : payload, signature }));
}

let directory: string;
beforeEach(async () => { directory = await mkdtemp(join(tmpdir(), "app-update-")); });
afterEach(async () => { await rm(directory, { recursive: true, force: true }); });

const official = { ...channel, feeds: ["https://chalklee.com/updates/latest.json"] };

function client(updateChannel = channel, canRestart?: () => Promise<boolean>) {
  const request = vi.fn<typeof fetch>();
  const install = vi.fn(async () => {});
  const reveal = vi.fn();
  const legacy = vi.fn<typeof fetch>();
  const service = new AppUpdateService({
    currentVersion: "1.2.2", platform: "win32", arch: "x64",
    preferences: { read: async () => ({}), update: async () => ({}) },
    openExternal: async () => {}, request: legacy, signed: { channel: updateChannel, directory, request, restart: true, canRestart, install, reveal }
  });
  return { service, request, install, reveal, legacy };
}

describe("signed updates", () => {
  it("counts one verified official transfer after a retry, even when reporting fails", async () => {
    const { service, request, install } = client(official);
    request.mockResolvedValueOnce(feed()).mockResolvedValueOnce(new Response("x".repeat(body.length)))
      .mockResolvedValueOnce(new Response(body)).mockRejectedValueOnce(new Error("offline"));
    await service.check();
    expect(request).toHaveBeenCalledTimes(1);
    await service.manage("download", version);
    expect((await service.getState()).transfer?.phase).toBe("ready");
    await service.manage("install", version);
    expect(install).toHaveBeenCalledOnce();
    expect(request).toHaveBeenCalledTimes(4);
    const [url, info] = request.mock.calls[3];
    expect(url).toBe("https://chalklee.com/api/downloads");
    expect(info).toMatchObject({ method: "POST", credentials: "omit", redirect: "error" });
    expect(JSON.parse(String(info?.body))).toEqual({ source: "update", version, platform: "win-x64" });
    const cached = client(official);
    cached.request.mockResolvedValueOnce(feed());
    expect((await cached.service.check()).transfer?.phase).toBe("ready");
    await cached.service.manage("download", version);
    expect(cached.request).toHaveBeenCalledTimes(1);
  });

  it("keeps the rollback notice through an offline check and reuses the verified installer on retry", async () => {
    await writeFile(join(directory, sha256 + ".exe"), body);
    const { request, service, install } = client(channel, async () => true);
    service.reportInstallFailure("更新未完成，已保留原版本。");
    request.mockRejectedValueOnce(new Error("offline")).mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(feed());
    expect((await service.check({ silent: true })).installError).toContain("已保留原版本");
    expect(await service.check({ silent: true })).toMatchObject({
      installError: expect.stringContaining("已保留原版本"), transfer: { phase: "ready", restart: true, fallback: "manual" }
    });
    expect(install).not.toHaveBeenCalled();
    await service.manage("install", version);
    expect(install).toHaveBeenCalledWith(expect.anything(), true);
    expect((await service.getState()).installError).toBeUndefined();
    expect(request).toHaveBeenCalledTimes(3);
  });

  it("opens the verified installer without restarting after rollback and reveals it only if opening fails", async () => {
    const file = join(directory, sha256 + ".exe");
    await writeFile(file, body);
    const { request, service, install, reveal } = client();
    request.mockResolvedValueOnce(feed());
    await service.check();
    await service.manage("manual", version);
    service.reportInstallFailure("已保留原版本。");
    await service.manage("manual", "1.2.4");
    await service.manage("reveal", version);
    expect(install).not.toHaveBeenCalled();
    expect(reveal).not.toHaveBeenCalled();

    await service.manage("manual", version);
    expect(install).toHaveBeenCalledWith(expect.objectContaining({ file }), false);
    expect((await service.getState()).transfer?.fallback).toBe("manual");
    install.mockRejectedValueOnce(new Error("blocked"));
    await service.manage("manual", version);
    expect((await service.getState()).transfer).toMatchObject({ phase: "ready", restart: true, fallback: "reveal" });
    expect(reveal).not.toHaveBeenCalled();
    await service.manage("reveal", version);
    expect(reveal).toHaveBeenCalledWith(expect.objectContaining({ file }));
    expect(install).toHaveBeenCalledTimes(2);
    expect(request).toHaveBeenCalledOnce();
  });

  it.each(["manual", "reveal"])("blocks %s if the verified file changes and allows a fresh download", async action => {
    const file = join(directory, sha256 + ".exe");
    await writeFile(file, body);
    const { request, service, install, reveal } = client();
    service.reportInstallFailure("已保留原版本。");
    request.mockResolvedValueOnce(feed()).mockResolvedValueOnce(new Response(body));
    await service.check({ silent: true });
    if (action === "reveal") {
      install.mockRejectedValueOnce(new Error("blocked"));
      await service.manage("manual", version);
      install.mockClear();
    }
    await writeFile(file, "x".repeat(body.length));
    await service.manage(action, version);
    expect((await service.getState()).transfer?.phase).toBe("invalid");
    expect(reveal).not.toHaveBeenCalled();
    expect(install).not.toHaveBeenCalled();
    await service.manage("download", version);
    expect(await readFile(file, "utf8")).toBe(body);
    expect((await service.getState()).transfer?.phase).toBe("ready");
  });

  it("offers the folder for a failed direct open and hides it after a successful open", async () => {
    await writeFile(join(directory, sha256 + ".exe"), body);
    const { request, service, install } = client(channel, async () => false);
    request.mockResolvedValueOnce(feed());
    await service.check();
    install.mockRejectedValueOnce(new Error("blocked"));
    await service.manage("install", version);
    expect((await service.getState()).transfer).toMatchObject({ restart: false, fallback: "reveal" });
    await service.manage("install", version);
    expect((await service.getState()).transfer?.fallback).toBeUndefined();
  });

  it("keeps recovery actions only for the original verified package across checks", async () => {
    const file = join(directory, sha256 + ".exe");
    await writeFile(file, body);
    const { request, service, install } = client();
    const replacement = "different-package";
    const digest = createHash("sha256").update(replacement).digest("hex");
    request.mockResolvedValueOnce(feed()).mockResolvedValueOnce(feed()).mockResolvedValueOnce(feed({
      files: [{ name, sha256: digest, size: replacement.length }]
    }));
    service.reportInstallFailure("已保留原版本。");
    expect((await service.check({ silent: true })).transfer?.fallback).toBe("manual");
    await rm(file);
    expect((await service.check()).transfer?.phase).toBe("invalid");
    await writeFile(join(directory, digest + ".exe"), replacement);
    const changed = await service.check();
    expect(changed.transfer?.phase).toBe("ready");
    expect(changed.transfer?.fallback).toBeUndefined();
    expect(changed.installError).toBeUndefined();
    await service.manage("manual", version);
    expect(install).not.toHaveBeenCalled();
  });

  it("requires a separate click to open the installer if registration changes before restart", async () => {
    const eligibility = vi.fn().mockResolvedValueOnce(true).mockResolvedValue(false);
    const { request, service, install } = client(channel, eligibility);
    request.mockResolvedValueOnce(feed()).mockResolvedValueOnce(new Response(body));
    await service.check();
    await service.manage("download", version);
    expect((await service.getState()).transfer?.restart).toBe(true);
    await service.manage("install", version);
    expect(install).not.toHaveBeenCalled();
    expect((await service.getState()).transfer).toMatchObject({ phase: "ready", restart: false });
    await service.manage("install", version);
    expect(install).toHaveBeenCalledWith(expect.anything(), false);

    const next = client(channel, async () => { throw new Error("unavailable"); });
    next.request.mockResolvedValueOnce(feed());
    expect((await next.service.check()).transfer).toMatchObject({ phase: "ready", restart: false });
  });

  it("uses a verified backup feed and falls back after a rate limit, rechecking the cache before install", async () => {
    const { service, request, install } = client();
    request.mockResolvedValueOnce(feed({}, true)).mockResolvedValueOnce(feed())
      .mockResolvedValueOnce(new Response(null, { status: 429 })).mockResolvedValueOnce(new Response(body));
    expect((await service.check()).release?.assetName).toBe(name);
    await service.manage("download", version);
    expect((await service.getState()).transfer?.phase).toBe("ready");
    expect(request.mock.calls[2][0]).toBe(channel.mirrors[0] + "v" + version + "/" + name);
    expect(request).toHaveBeenCalledTimes(4);
    await service.manage("install", "1.2.4");
    expect(install).not.toHaveBeenCalled();
    await service.manage("install", version);
    expect(install).toHaveBeenCalledOnce();
    const next = client();
    next.request.mockResolvedValueOnce(feed());
    expect((await next.service.check()).transfer?.phase).toBe("ready");
    await writeFile(join(directory, sha256 + ".exe"), "x".repeat(body.length));
    await next.service.manage("install", version);
    expect(next.install).not.toHaveBeenCalled();
    expect((await next.service.getState()).transfer?.phase).toBe("invalid");
  });

  it("rejects tampering, mismatched targets and prereleases without ever falling back to unsigned data", async () => {
    for (const invalid of [() => feed({}, true), () => feed({ product: "other" }),
      () => feed({ version: "1.3.0-beta.1" }), () => feed({ files: [] })]) {
      const { request, service, legacy, install } = client();
      request.mockImplementation(async () => invalid());
      expect((await service.check({ silent: true })).status).toBe("idle");
      expect((await service.check()).status).toBe("error");
      await service.manage("install", version);
      expect(install).not.toHaveBeenCalled();
      expect(legacy).not.toHaveBeenCalled();
    }
  });

  it("resumes across mirrors and ignores another download while one is in progress", async () => {
    const { service, request } = client();
    request.mockResolvedValueOnce(feed()).mockResolvedValueOnce(new Response(body.slice(0, 4)))
      .mockResolvedValueOnce(new Response(body.slice(4), { status: 206, headers: {
        "Content-Range": `bytes 4-${body.length - 1}/${body.length}`
      } }));
    await service.check();
    await Promise.all([service.manage("download", version), service.manage("download", version)]);
    expect(request.mock.calls[2][1]?.headers).toMatchObject({ Range: "bytes=4-" });
    expect(await readFile(join(directory, sha256 + ".exe"), "utf8")).toBe(body);
  });

  it("keeps a cancelled prefix and restarts cleanly when the mirror ignores Range", async () => {
    const { service, request } = client(official);
    request.mockResolvedValueOnce(feed()).mockImplementationOnce(async (_url, init) => new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(Buffer.from("sam"));
        init?.signal?.addEventListener("abort", () => controller.error(new Error("cancelled")));
      }
    }))).mockResolvedValueOnce(new Response(body)).mockResolvedValueOnce(new Response(null, { status: 204 }));
    await service.check();
    const running = service.manage("download", version);
    await vi.waitFor(async () => expect((await service.getState()).transfer?.received).toBe(3));
    await service.manage("cancel", version);
    await running;
    expect((await service.getState()).transfer?.phase).toBe("paused");
    expect(request).toHaveBeenCalledTimes(2);
    await service.manage("download", version);
    expect(request.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1);
    expect(request.mock.calls[2][1]?.headers).toMatchObject({ Range: "bytes=3-" });
    expect(await readFile(join(directory, sha256 + ".exe"), "utf8")).toBe(body);
  });

  it("retires only obsolete update packages, keeping the current prefix and unrelated files", async () => {
    const files = [sha256 + ".exe.part", "a".repeat(64) + ".dmg", "lesson.exe", "readme.txt"];
    for (const file of files) await writeFile(join(directory, file), body);
    await retireOldDownloads(directory, sha256);
    expect((await readdir(directory)).sort()).toEqual([files[0], files[2], files[3]].sort());
  });

  it("rejects misdirected or corrupt downloads and does not leave an executable", async () => {
    const { service, request, install } = client(official);
    request.mockResolvedValueOnce(feed()).mockResolvedValueOnce(new Response(null, {
      status: 302, headers: { location: "http://other.invalid/installer" }
    })).mockResolvedValueOnce(new Response("x".repeat(body.length)));
    await service.check();
    await service.manage("download", version);
    expect((await service.getState()).transfer?.phase).toBe("failed");
    expect(await readdir(directory)).toEqual([]);
    expect(request).toHaveBeenCalledTimes(3);
    await service.manage("install", version);
    expect(install).not.toHaveBeenCalled();
  });
});
