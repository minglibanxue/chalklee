import { describe, expect, it, vi } from "vitest";
import {
  allowedGitHubUpdateUrl,
  AppUpdateService,
  compareVersions,
  isNewerVersion,
  parseLatestReleasePayload,
  parseReleaseFromRedirectLocation,
  RELEASES_API_URL,
  RELEASES_LATEST_URL,
  selectPlatformAsset
} from "./updates";

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });
}

function memoryPreferences(initial: { dismissedUpdateVersion?: string } = {}) {
  let state = { ...(initial.dismissedUpdateVersion ? { dismissedUpdateVersion: initial.dismissedUpdateVersion } : {}) };
  return {
    read: vi.fn(async () => ({ ...state })),
    update: vi.fn(async (patch: { dismissedUpdateVersion?: string }) => {
      state = { ...state, ...patch };
      return { ...state };
    })
  };
}

describe("software updates", () => {
  it("compares semantic versions and ignores prereleases as update targets", () => {
    expect(compareVersions("0.2.0", "0.10.0")).toBe(-1);
    expect(compareVersions("v0.3.0", "0.3.0-beta.1")).toBe(1);
    expect(isNewerVersion("v0.3.0", "0.2.0")).toBe(true);
    expect(isNewerVersion("0.2.0", "0.2.0")).toBe(false);
    expect(isNewerVersion("0.1.9", "0.2.0")).toBe(false);
    expect(isNewerVersion("0.3.0-beta.1", "0.2.0")).toBe(false);
  });

  it("matches the current platform and architecture installer while rejecting unsafe URLs and metadata assets", () => {
    const assets = [
      { name: "ChalkLee-0.3.0-mac-arm64.dmg.blockmap", browser_download_url: "https://github.com/seven0x16/chalklee/releases/download/v0.3.0/ChalkLee-0.3.0-mac-arm64.dmg.blockmap", size: 1200 },
      { name: "ChalkLee-0.3.0-mac-arm64.dmg", browser_download_url: "https://github.com/seven0x16/chalklee/releases/download/v0.3.0/ChalkLee-0.3.0-mac-arm64.dmg", size: 142_000_000 },
      { name: "ChalkLee-0.3.0-mac-x64.dmg", browser_download_url: "https://github.com/seven0x16/chalklee/releases/download/v0.3.0/ChalkLee-0.3.0-mac-x64.dmg", size: 149_000_000 },
      { name: "ChalkLee-0.3.0-win-x64.exe", browser_download_url: "https://github.com/seven0x16/chalklee/releases/download/v0.3.0/ChalkLee-0.3.0-win-x64.exe", size: 130_000_000 },
      { name: "ChalkLee-0.3.0-win-x64.exe", browser_download_url: "https://evil.example/ChalkLee.exe", size: 100 }
    ];
    expect(selectPlatformAsset(assets, "darwin", "arm64")).toEqual({
      downloadUrl: "https://github.com/seven0x16/chalklee/releases/download/v0.3.0/ChalkLee-0.3.0-mac-arm64.dmg",
      assetName: "ChalkLee-0.3.0-mac-arm64.dmg",
      assetSize: 142_000_000
    });
    expect(selectPlatformAsset(assets, "darwin", "x64")?.assetName).toBe("ChalkLee-0.3.0-mac-x64.dmg");
    expect(selectPlatformAsset(assets, "win32", "x64")?.assetName).toBe("ChalkLee-0.3.0-win-x64.exe");
    expect(allowedGitHubUpdateUrl("https://github.com/seven0x16/chalklee/releases/tag/v0.3.0")).toBe(true);
    expect(allowedGitHubUpdateUrl("https://github.com/other/repo/releases/tag/v0.3.0")).toBe(false);
    expect(allowedGitHubUpdateUrl("javascript:alert(1)")).toBe(false);
  });

  it("ignores draft and prerelease payloads and parses redirect fallback tags", () => {
    expect(parseLatestReleasePayload({ tag_name: "v0.3.0", prerelease: true }, "darwin", "arm64")).toBeNull();
    expect(parseLatestReleasePayload({ tag_name: "v0.3.0", draft: true }, "darwin", "arm64")).toBeNull();
    expect(parseReleaseFromRedirectLocation("https://github.com/seven0x16/chalklee/releases/tag/v0.3.1")).toEqual({
      version: "0.3.1",
      tagName: "v0.3.1",
      releaseUrl: "https://github.com/seven0x16/chalklee/releases/tag/v0.3.1"
    });
  });

  it("detects a newer release, caches ETag for 304 responses, dismisses notices, and opens verified URLs", async () => {
    const request = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({
        tag_name: "v0.3.0",
        name: "ChalkLee 0.3.0",
        published_at: "2026-11-29T08:00:00Z",
        body: "### 新功能\n- 支持检查软件更新",
        html_url: "https://github.com/seven0x16/chalklee/releases/tag/v0.3.0",
        assets: [{
          name: "ChalkLee-0.3.0-mac-arm64.dmg",
          browser_download_url: "https://github.com/seven0x16/chalklee/releases/download/v0.3.0/ChalkLee-0.3.0-mac-arm64.dmg",
          size: 142_000_000
        }]
      }, 200, { etag: '"v030"' }))
      .mockResolvedValueOnce(new Response(null, { status: 304 }));
    const openExternal = vi.fn(async () => undefined);
    const preferences = memoryPreferences();
    const changes: string[] = [];

    const service = new AppUpdateService({
      currentVersion: "0.2.0",
      platform: "darwin",
      arch: "arm64",
      request,
      preferences,
      openExternal,
      onChange: state => changes.push(state.status)
    });

    const found = await service.check();
    expect(found.status).toBe("available");
    expect(found.release?.version).toBe("0.3.0");
    expect(found.release?.assetName).toBe("ChalkLee-0.3.0-mac-arm64.dmg");
    expect(changes).toEqual(["checking", "available"]);

    // Second check sends If-None-Match and reuses cached release on 304.
    const cached = await service.check();
    expect(request).toHaveBeenNthCalledWith(2, RELEASES_API_URL, expect.objectContaining({
      headers: expect.objectContaining({ "If-None-Match": '"v030"' })
    }));
    expect(cached.status).toBe("available");
    expect(cached.release?.version).toBe("0.3.0");

    await service.openDownload("installer");
    expect(openExternal).toHaveBeenLastCalledWith("https://github.com/seven0x16/chalklee/releases/download/v0.3.0/ChalkLee-0.3.0-mac-arm64.dmg");
    await service.openDownload("release");
    expect(openExternal).toHaveBeenLastCalledWith("https://github.com/seven0x16/chalklee/releases/tag/v0.3.0");

    const dismissed = await service.dismissUpdate("0.3.0");
    expect(dismissed.dismissedVersion).toBe("0.3.0");
  });

  it("falls back to the web redirect when GitHub API returns a rate limit error", async () => {
    const request = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response("rate limited", { status: 403 }))
      .mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: "https://github.com/seven0x16/chalklee/releases/tag/v0.3.0" } }));
    const openExternal = vi.fn(async () => undefined);
    const service = new AppUpdateService({
      currentVersion: "0.2.0",
      platform: "win32",
      arch: "x64",
      request,
      preferences: memoryPreferences(),
      openExternal
    });

    const state = await service.check();
    expect(request).toHaveBeenNthCalledWith(2, RELEASES_LATEST_URL, expect.objectContaining({ redirect: "manual" }));
    expect(state.status).toBe("available");
    expect(state.release?.version).toBe("0.3.0");
    expect(state.release?.downloadUrl).toBeUndefined();

    await service.openDownload("installer");
    expect(openExternal).toHaveBeenCalledWith("https://github.com/seven0x16/chalklee/releases/tag/v0.3.0");
  });

  it("keeps startup silent checks quiet when offline, while reporting manual errors", async () => {
    const request = vi.fn<typeof fetch>().mockRejectedValue(new Error("offline"));
    const service = new AppUpdateService({
      currentVersion: "0.2.0",
      request,
      preferences: memoryPreferences(),
      openExternal: async () => undefined
    });
    const silentFailed = await service.check({ silent: true });
    expect(silentFailed.status).toBe("idle");
    expect(silentFailed.error).toBeUndefined();

    const manualFailed = await service.check({ silent: false });
    expect(manualFailed.status).toBe("error");
    expect(manualFailed.error).toContain("无法连接到 GitHub");
  });
});
