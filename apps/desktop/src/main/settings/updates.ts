import type { AppUpdateRelease, AppUpdateState } from "../../shared/settings/app";

import { UPDATE_REPOSITORY, verifyFeed, type UpdateChannel, type VerifiedUpdate } from "./updateChannel";
import { readFeed, retireOldDownloads, UpdateDownload } from "./updateDownload";

export { UPDATE_REPOSITORY };
export const RELEASES_API_URL = `https://api.github.com/repos/${UPDATE_REPOSITORY}/releases/latest`;
export const RELEASES_LATEST_URL = `https://github.com/${UPDATE_REPOSITORY}/releases/latest`;
const DEFAULT_TIMEOUT_MS = 12_000;
const MAX_RELEASE_NOTES_LENGTH = 6_000;
const INVALID_INSTALLER = "无法验证安装包，请重新下载。";

async function countVerifiedDownload(request: typeof fetch, version: string, platform: string) {
  try {
    await request("https://chalklee.com/api/downloads", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ source: "update", version, platform }),
      credentials: "omit", redirect: "error", signal: AbortSignal.timeout(3000)
    });
  } catch {
    // A missing count must never delay or invalidate a verified update.
  }
}

export interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
  prerelease: string[];
}

export interface GitHubReleaseAssetPayload {
  name?: unknown;
  browser_download_url?: unknown;
  size?: unknown;
}

export interface GitHubReleasePayload {
  tag_name?: unknown;
  name?: unknown;
  body?: unknown;
  html_url?: unknown;
  published_at?: unknown;
  draft?: unknown;
  prerelease?: unknown;
  assets?: unknown;
}

export interface UpdatePreferencesStore {
  read(): Promise<{ dismissedUpdateVersion?: string }>;
  update(patch: { dismissedUpdateVersion?: string }): Promise<{ dismissedUpdateVersion?: string }>;
}

export interface AppUpdateServiceOptions {
  currentVersion: string;
  platform?: NodeJS.Platform;
  arch?: string;
  request?: typeof fetch;
  preferences: UpdatePreferencesStore;
  openExternal(url: string): Promise<void>;
  onChange?(state: AppUpdateState): void;
  timeoutMs?: number;
  signed?: {
    channel: UpdateChannel;
    directory: string;
    request: typeof fetch;
    restart: boolean;
    canRestart?(): Promise<boolean>;
    install(download: UpdateDownload, restart: boolean): Promise<void>;
    reveal(download: UpdateDownload): void;
  };
}

export function parseSemver(input: string): ParsedSemver | null {
  const match = input.trim().match(/^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/i);
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ? match[4].split(".").filter(Boolean) : []
  };
}

export function compareVersions(left: string, right: string): number {
  const a = parseSemver(left);
  const b = parseSemver(right);
  if (!a || !b) return 0;
  if (a.major !== b.major) return a.major < b.major ? -1 : 1;
  if (a.minor !== b.minor) return a.minor < b.minor ? -1 : 1;
  if (a.patch !== b.patch) return a.patch < b.patch ? -1 : 1;
  if (!a.prerelease.length && !b.prerelease.length) return 0;
  if (!a.prerelease.length) return 1;
  if (!b.prerelease.length) return -1;
  const count = Math.max(a.prerelease.length, b.prerelease.length);
  for (let index = 0; index < count; index += 1) {
    const partA = a.prerelease[index];
    const partB = b.prerelease[index];
    if (partA === undefined) return -1;
    if (partB === undefined) return 1;
    if (partA === partB) continue;
    const numericA = /^\d+$/.test(partA);
    const numericB = /^\d+$/.test(partB);
    if (numericA && numericB) return Number(partA) < Number(partB) ? -1 : 1;
    if (numericA !== numericB) return numericA ? -1 : 1;
    return partA < partB ? -1 : 1;
  }
  return 0;
}

export function isNewerVersion(candidate: string, current: string): boolean {
  const parsedCandidate = parseSemver(candidate);
  const parsedCurrent = parseSemver(current);
  if (!parsedCandidate || !parsedCurrent || parsedCandidate.prerelease.length > 0) return false;
  return compareVersions(candidate, current) > 0;
}

/** Only open release pages and installer assets belonging to this repository on GitHub. */
export function allowedGitHubUpdateUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:"
      && parsed.hostname === "github.com"
      && parsed.pathname.startsWith(`/${UPDATE_REPOSITORY}/releases/`);
  } catch {
    return false;
  }
}

export function selectPlatformAsset(
  assets: readonly GitHubReleaseAssetPayload[],
  platform: NodeJS.Platform,
  arch: string
): { downloadUrl: string; assetName: string; assetSize?: number } | undefined {
  const valid = assets
    .filter((asset): asset is { name: string; browser_download_url: string; size?: number } =>
      typeof asset?.name === "string"
      && asset.name.trim().length > 0
      && typeof asset.browser_download_url === "string"
      && allowedGitHubUpdateUrl(asset.browser_download_url)
      && !/\.(?:blockmap|sha256|sha512|yml|yaml|sig|asc)$/i.test(asset.name)
    )
    .map(asset => ({
      name: asset.name.trim(),
      url: asset.browser_download_url,
      size: typeof asset.size === "number" && Number.isFinite(asset.size) && asset.size > 0 ? asset.size : undefined
    }));

  const patterns: RegExp[] = platform === "darwin"
    ? (arch === "arm64"
      ? [/mac-arm64\.dmg$/i, /arm64\.dmg$/i]
      : arch === "x64"
        ? [/mac-x64\.dmg$/i, /x64\.dmg$/i, /intel\.dmg$/i]
        : [])
    : platform === "win32"
      ? [/win-x64\.exe$/i, /x64\.exe$/i, /\.exe$/i]
      : [];

  for (const pattern of patterns) {
    const match = valid.find(item => pattern.test(item.name));
    if (match) return { downloadUrl: match.url, assetName: match.name, ...(match.size ? { assetSize: match.size } : {}) };
  }
  return undefined;
}

function normalizeVersion(tagName: string): string | null {
  const parsed = parseSemver(tagName);
  if (!parsed || parsed.prerelease.length > 0) return null;
  return `${parsed.major}.${parsed.minor}.${parsed.patch}`;
}

function cleanReleaseNotes(body: unknown): string | undefined {
  if (typeof body !== "string") return undefined;
  const text = body.replace(/\r\n?/g, "\n").trim();
  if (!text) return undefined;
  if (text.length <= MAX_RELEASE_NOTES_LENGTH) return text;
  return `${text.slice(0, MAX_RELEASE_NOTES_LENGTH).trimEnd()}…`;
}

export function parseLatestReleasePayload(
  payload: unknown,
  platform: NodeJS.Platform,
  arch: string
): AppUpdateRelease | null {
  if (!payload || typeof payload !== "object") return null;
  const record = payload as GitHubReleasePayload;
  if (record.draft === true || record.prerelease === true) return null;
  if (typeof record.tag_name !== "string" || !record.tag_name.trim()) return null;
  const tagName = record.tag_name.trim();
  const version = normalizeVersion(tagName);
  if (!version) return null;
  const fallbackUrl = `https://github.com/${UPDATE_REPOSITORY}/releases/tag/${encodeURIComponent(tagName)}`;
  const releaseUrl = typeof record.html_url === "string" && allowedGitHubUpdateUrl(record.html_url) ? record.html_url : fallbackUrl;
  const title = typeof record.name === "string" && record.name.trim() ? record.name.trim() : undefined;
  const publishedAt = typeof record.published_at === "string" && !Number.isNaN(Date.parse(record.published_at)) ? record.published_at : undefined;
  const notes = cleanReleaseNotes(record.body);
  const assets = Array.isArray(record.assets) ? (record.assets as GitHubReleaseAssetPayload[]) : [];
  const asset = selectPlatformAsset(assets, platform, arch);
  return {
    version,
    tagName,
    ...(title ? { title } : {}),
    ...(publishedAt ? { publishedAt } : {}),
    ...(notes ? { notes } : {}),
    releaseUrl,
    ...(asset ?? {})
  };
}

export function parseReleaseFromRedirectLocation(location: string | null | undefined): AppUpdateRelease | null {
  if (!location) return null;
  try {
    const resolved = new URL(location, "https://github.com");
    if (!allowedGitHubUpdateUrl(resolved.href)) return null;
    const match = resolved.pathname.match(new RegExp(`^/${UPDATE_REPOSITORY}/releases/tag/([^/?#]+)$`));
    if (!match) return null;
    const tagName = decodeURIComponent(match[1]);
    const version = normalizeVersion(tagName);
    if (!version) return null;
    return { version, tagName, releaseUrl: resolved.href };
  } catch {
    return null;
  }
}

class UpdateHttpError extends Error {
  constructor(readonly status: number) {
    super(`HTTP ${status}`);
  }
}

function updateErrorMessage(error: unknown): string {
  if (error instanceof UpdateHttpError) {
    if (error.status === 403 || error.status === 429) return "请求过于频繁，请稍后重试。";
    return "检查更新失败，请稍后重试。";
  }
  if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) {
    return "连接 GitHub 超时，请检查网络或代理设置后重试。";
  }
  return "无法连接到 GitHub，请检查网络或代理设置后重试。";
}

export class AppUpdateService {
  private readonly platform: NodeJS.Platform;
  private readonly arch: string;
  private readonly request: typeof fetch;
  private readonly timeoutMs: number;
  private state: AppUpdateState;
  private preferencesLoaded = false;
  private etag?: string;
  private cachedRelease: AppUpdateRelease | null = null;
  private inFlight?: Promise<AppUpdateState>;
  private download?: UpdateDownload;
  private operation?: AbortController;

  constructor(private readonly options: AppUpdateServiceOptions) {
    this.platform = options.platform ?? process.platform;
    this.arch = options.arch ?? process.arch;
    this.request = options.request ?? ((input, init) => fetch(input, init));
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.state = {
      currentVersion: options.currentVersion,
      status: "idle"
    };
  }

  private async ensurePreferences(): Promise<void> {
    if (this.preferencesLoaded) return;
    const preferences = await this.options.preferences.read();
    this.state = {
      ...this.state,
      ...(preferences.dismissedUpdateVersion ? { dismissedVersion: preferences.dismissedUpdateVersion } : {})
    };
    this.preferencesLoaded = true;
  }

  private setState(next: AppUpdateState): AppUpdateState {
    this.state = next;
    this.options.onChange?.(this.snapshot());
    return this.snapshot();
  }

  private snapshot(): AppUpdateState {
    return { ...this.state, ...(this.state.release ? { release: { ...this.state.release } } : {}) };
  }

  async getState(): Promise<AppUpdateState> {
    await this.ensurePreferences();
    return this.snapshot();
  }

  reportInstallFailure(installError: string): void {
    const { transfer } = this.state;
    this.setState({
      ...this.state, installError,
      transfer: transfer?.phase === "ready" && transfer.restart && this.platform === "win32"
        ? { ...transfer, fallback: "manual" } : transfer
    });
  }

  private async canRestart(): Promise<boolean> {
    const signed = this.options.signed;
    return !!signed?.restart && (!signed.canRestart || await signed.canRestart().catch(() => false));
  }

  async dismissUpdate(version: string): Promise<AppUpdateState> {
    await this.ensurePreferences();
    const normalized = normalizeVersion(version) ?? version.trim();
    if (!normalized) return this.snapshot();
    const preferences = await this.options.preferences.update({ dismissedUpdateVersion: normalized });
    return this.setState({
      ...this.state,
      dismissedVersion: preferences.dismissedUpdateVersion
    });
  }

  async check(options: { silent?: boolean } = {}): Promise<AppUpdateState> {
    const silent = options.silent === true;
    await this.ensurePreferences();
    if (this.operation) return this.snapshot();
    if (this.inFlight) return this.inFlight;

    const previousState = this.state;
    if (!silent) {
      this.setState({ ...this.state, status: "checking", error: undefined, installError: undefined });
    }

    const task = this.runCheck(silent, previousState).finally(() => {
      this.inFlight = undefined;
    });
    this.inFlight = task;
    return task;
  }

  private async runCheck(silent: boolean, previousState: AppUpdateState): Promise<AppUpdateState> {
    try {
      const signed = this.options.signed;
      const found = signed ? await this.fetchSigned(signed) : undefined;
      const release = found ? found.release : await this.fetchLatestRelease();
      if (signed && found?.installer) {
        await retireOldDownloads(signed.directory, isNewerVersion(found.release.version, this.state.currentVersion)
          ? found.installer.sha256 : undefined).catch(() => {});
      }
      const checkedAt = new Date().toISOString();
      if (release && isNewerVersion(release.version, this.state.currentVersion)) {
        const download = signed && found?.installer ? new UpdateDownload(signed.directory, found.installer) : undefined;
        const ready = await download?.ready().catch(() => false);
        const restart = ready ? await this.canRestart() : !!signed?.restart;
        // A rollback can arrive before the first check. Subsequent checks must
        // never carry recovery actions over to a different installer.
        const previous = download && download.file === this.download?.file ? previousState.transfer : undefined;
        const installError = !this.download || previous ? this.state.installError ?? previousState.installError : undefined;
        const retry = this.platform === "win32" && (installError || (previous?.restart && previous.fallback));
        const invalid = !ready && (retry || previous?.phase === "invalid");
        this.download = download;
        return this.setState({
          ...this.state,
          status: "available",
          installError,
          transfer: download ? {
            phase: ready ? "ready" : invalid ? "invalid" : "available", received: ready ? download.installer.size : 0, restart,
            fallback: ready && restart && retry ? "manual" : undefined,
            error: invalid ? INVALID_INSTALLER : undefined
          } : undefined,
          checkedAt,
          release,
          error: undefined
        });
      }
      this.download = undefined;
      return this.setState({
        ...this.state,
        status: "up-to-date",
        transfer: undefined,
        checkedAt,
        release: undefined,
        error: undefined
      });
    } catch (error) {
      if (silent) {
        return previousState;
      }
      return this.setState({
        ...this.state,
        status: "error",
        error: this.options.signed ? "无法获取或验证更新，请稍后重试。" : updateErrorMessage(error)
      });
    }
  }

  private async fetchSigned(signed: NonNullable<AppUpdateServiceOptions["signed"]>): Promise<VerifiedUpdate> {
    for (const url of signed.channel.feeds) {
      try {
        return verifyFeed(await readFeed(signed.request, url, this.timeoutMs), signed.channel, this.platform, this.arch);
      } catch {
        // A failed mirror must never downgrade the client to unsigned metadata.
      }
    }
    throw new Error("无法验证更新。");
  }

  async manage(action: unknown, version: unknown): Promise<void> {
    const { transfer, release } = this.state;
    const signed = this.options.signed;
    const download = this.download;
    if (!signed || !download || !transfer || !release || version !== release.version || this.state.status !== "available") return;
    if (action === "cancel" && transfer.phase === "downloading") {
      this.operation?.abort();
      return;
    }
    if (this.operation || this.inFlight) return;
    const controller = new AbortController();
    const report = (phase: typeof transfer.phase, received = 0, error?: string, restart = transfer.restart) => {
      this.setState({ ...this.state, installError: undefined, transfer: { phase, received, error, restart } });
    };
    this.operation = controller;
    try {
      if (action === "download" && transfer.phase !== "ready") {
        report("downloading", transfer.received);
        const downloaded = await download.run(signed.request, controller.signal, bytes => report("downloading", bytes));
        if (downloaded && signed.channel.feeds[0] === "https://chalklee.com/updates/latest.json") {
          const target = this.platform === "darwin" ? `mac-${this.arch}` : `win-${this.arch}`;
          void countVerifiedDownload(signed.request, download.installer.version, target);
        }
        const restart = await this.canRestart();
        controller.signal.throwIfAborted();
        report("ready", download.installer.size, undefined, restart);
      } else if (transfer.phase === "ready" && (action === "install"
        || (this.platform === "win32" && transfer.fallback && action === transfer.fallback))) {
        const restart = action === "install" && transfer.restart;
        report("preparing", transfer.received);
        if (restart && !await this.canRestart()) {
          report("ready", transfer.received, "无法确认安装位置，请打开安装包手动更新。", false);
          return;
        }
        if (!await download.ready().catch(() => false)) {
          report(this.platform === "win32" ? "invalid" : "failed", 0, INVALID_INSTALLER);
          return;
        }
        const restore = (error?: string, fallback = transfer.fallback) => {
          this.setState({ ...this.state, transfer: { ...transfer, error, fallback } });
        };
        try {
          if (action === "reveal") {
            signed.reveal(download);
            restore(transfer.error);
          } else {
            await signed.install(download, restart);
            if (transfer.restart) restore();
            else report("ready", transfer.received);
          }
        } catch (error) {
          if (action === "reveal") restore("无法打开所在文件夹，请重试。");
          else if (!restart && this.platform === "win32") restore("无法打开安装包。请打开所在文件夹，双击选中的安装包。", "reveal");
          else restore(error instanceof Error ? error.message : "无法打开安装包。");
        }
      }
    } catch (error) {
      if (controller.signal.aborted) report("paused", this.state.transfer?.received);
      else report("failed", 0, (error as NodeJS.ErrnoException).code === "ENOSPC"
        ? "磁盘空间不足，请清理后重试。" : "更新未能下载或校验，请重试。");
    } finally {
      this.operation = undefined;
    }
  }

  private async fetchLatestRelease(): Promise<AppUpdateRelease | null> {
    const headers: Record<string, string> = {
      Accept: "application/vnd.github+json",
      "User-Agent": `ChalkLee/${this.state.currentVersion}`
    };
    if (this.etag) headers["If-None-Match"] = this.etag;

    const response = await this.request(RELEASES_API_URL, {
      method: "GET",
      headers,
      signal: AbortSignal.timeout(this.timeoutMs)
    });

    if (response.status === 304) {
      return this.cachedRelease;
    }
    if (response.status === 404) {
      this.cachedRelease = null;
      return null;
    }
    if (response.status === 403 || response.status === 429) {
      const fallback = await this.fetchLatestReleaseViaRedirect();
      if (fallback) {
        this.cachedRelease = fallback;
        return fallback;
      }
      throw new UpdateHttpError(response.status);
    }
    if (!response.ok) {
      throw new UpdateHttpError(response.status);
    }

    const etag = response.headers.get("etag");
    if (etag) this.etag = etag;
    const payload = await response.json();
    const release = parseLatestReleasePayload(payload, this.platform, this.arch);
    this.cachedRelease = release;
    return release;
  }

  /** Falls back to the web redirect when GitHub's anonymous API quota is exhausted on a shared network. */
  private async fetchLatestReleaseViaRedirect(): Promise<AppUpdateRelease | null> {
    try {
      const response = await this.request(RELEASES_LATEST_URL, {
        method: "GET",
        redirect: "manual",
        headers: { "User-Agent": `ChalkLee/${this.state.currentVersion}` },
        signal: AbortSignal.timeout(this.timeoutMs)
      });
      const location = response.headers.get("location") ?? response.url;
      return parseReleaseFromRedirectLocation(location);
    } catch {
      return null;
    }
  }

  async openDownload(target: "installer" | "release" = "installer"): Promise<void> {
    await this.ensurePreferences();
    const preferred = target === "installer" && this.state.release?.downloadUrl
      ? this.state.release.downloadUrl
      : (this.state.release?.releaseUrl ?? RELEASES_LATEST_URL);
    const url = allowedGitHubUpdateUrl(preferred) ? preferred : RELEASES_LATEST_URL;
    await this.options.openExternal(url);
  }
}
