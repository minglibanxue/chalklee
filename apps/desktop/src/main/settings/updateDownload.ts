import { createHash } from "node:crypto";
import { lstat, mkdir, open, readdir, rename, unlink } from "node:fs/promises";
import path from "node:path";
import { MAX_FEED_BYTES, type SignedInstaller } from "./updateChannel";

const STALL_MS = 15_000;
const REDIRECT_HOSTS = new Set(["asset.cnb.cool", "release-assets.githubusercontent.com", "objects.githubusercontent.com"]);

async function requestFile(request: typeof fetch, address: string, signal: AbortSignal, offset = 0) {
  let url = new URL(address);
  for (let redirects = 0; redirects < 4; redirects++) {
    const response = await request(url.href, {
      signal, redirect: "manual", credentials: "omit",
      headers: { "Accept-Encoding": "identity", ...(offset ? { Range: `bytes=${offset}-` } : {}) }
    });
    if (response.status === 200 || response.status === 206) return response;
    await response.body?.cancel();
    const location = response.headers.get("location");
    if (response.status < 300 || response.status >= 400 || !location) throw new Error(`HTTP ${response.status}`);
    const next = new URL(location, url);
    if (next.protocol !== "https:" || next.username || next.password
      || (next.origin !== url.origin && !REDIRECT_HOSTS.has(next.host))) throw new Error("下载地址无效。");
    url = next;
  }
  throw new Error("下载地址跳转次数过多。");
}

export async function readFeed(request: typeof fetch, address: string, timeoutMs: number) {
  const response = await requestFile(request, address, AbortSignal.timeout(timeoutMs));
  if (response.status !== 200 || !response.body) {
    await response.body?.cancel();
    throw new Error("无法读取更新清单。");
  }
  const reader = response.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return Buffer.concat(parts);
      size += value.length;
      if (size > MAX_FEED_BYTES) throw new Error("更新清单过大。");
      parts.push(value);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}

async function regularSize(file: string) {
  const info = await lstat(file).catch(error => {
    if (error.code !== "ENOENT") throw error;
  });
  if (info && (!info.isFile() || info.nlink !== 1)) throw new Error("更新缓存路径无效。");
  return info?.size;
}

async function matches(file: string, installer: SignedInstaller) {
  if (await regularSize(file) !== installer.size) return false;
  const hash = createHash("sha256");
  const handle = await open(file, "r");
  try {
    for await (const chunk of handle.createReadStream()) hash.update(chunk);
    return hash.digest("hex") === installer.sha256;
  } finally {
    await handle.close();
  }
}

// Only files named by this downloader can be retired. Leave links, directories
// and the package for the current release (including a partial prefix) alone.
export async function retireOldDownloads(directory: string, keep?: string) {
  const root = await lstat(directory).catch(() => undefined);
  if (!root?.isDirectory()) return;
  for (const file of await readdir(directory, { withFileTypes: true })) {
    if (!file.isFile() || !/^[a-f0-9]{64}\.(dmg|exe)(\.part)?$/.test(file.name)) continue;
    if (keep && file.name.startsWith(keep + ".")) continue;
    await unlink(path.join(directory, file.name)).catch(() => {});
  }
}

export class UpdateDownload {
  readonly file: string;
  private readonly partial: string;

  constructor(private directory: string, readonly installer: SignedInstaller) {
    this.file = path.join(directory, installer.sha256 + path.extname(installer.name));
    this.partial = this.file + ".part";
  }

  async ready() { return matches(this.file, this.installer); }

  async run(request: typeof fetch, signal: AbortSignal, progress: (bytes: number) => void) {
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    if (!(await lstat(this.directory)).isDirectory()) throw new Error("更新缓存路径无效。");
    if (await this.ready()) return false;
    if (await regularSize(this.file) !== undefined) await unlink(this.file);
    let failure: unknown;
    for (const url of this.installer.urls) {
      signal.throwIfAborted();
      try {
        await this.receive(url, request, signal, progress);
        if (!await matches(this.partial, this.installer)) {
          await unlink(this.partial);
          throw new Error("安装包校验失败。");
        }
        signal.throwIfAborted();
        await rename(this.partial, this.file);
        return true;
      } catch (error) {
        signal.throwIfAborted();
        if ((error as NodeJS.ErrnoException).code === "ENOSPC") throw error;
        failure = error;
      }
    }
    throw failure;
  }

  private async receive(url: string, request: typeof fetch, cancel: AbortSignal, progress: (bytes: number) => void) {
    const total = this.installer.size;
    let offset = await regularSize(this.partial) ?? 0;
    if (offset >= total) {
      if (offset === total && await matches(this.partial, this.installer)) return;
      await unlink(this.partial);
      offset = 0;
    }
    const stall = new AbortController();
    const signal = AbortSignal.any([cancel, stall.signal]);
    const timer = setTimeout(() => stall.abort(), STALL_MS);
    try {
      const response = await requestFile(request, url, signal, offset);
      // A mirror without byte range support returns the whole file. Never append that to a prefix.
      if (response.status === 200) offset = 0;
      else if (response.headers.get("content-range") !== `bytes ${offset}-${total - 1}/${total}`) {
        throw new Error("下载范围无效。");
      }
      const length = response.headers.get("content-length");
      if (length !== null && Number(length) !== total - offset) throw new Error("安装包大小不符。");
      const reader = response.body?.getReader();
      if (!reader) throw new Error("安装包为空。");
      const file = await open(this.partial, offset ? "a" : "w", 0o600);
      let last = 0;
      const started = Date.now(), startByte = offset;
      const hasBackup = url !== this.installer.urls.at(-1);
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          signal.throwIfAborted();
          timer.refresh();
          offset += value.length;
          if (offset > total) throw new Error("安装包过大。");
          await file.writeFile(value);
          const elapsed = Date.now() - started;
          if (hasBackup && elapsed >= 30000 && offset < total && (offset - startByte) * 1000 < elapsed * 32768) {
            throw new Error("下载速度过慢。");
          }
          if (Date.now() - last >= 180 || offset === total) {
            last = Date.now();
            progress(offset);
          }
        }
        if (offset !== total) throw new Error("下载中断。");
      } finally {
        await file.close();
      }
    } finally {
      clearTimeout(timer);
      stall.abort();
    }
  }
}
