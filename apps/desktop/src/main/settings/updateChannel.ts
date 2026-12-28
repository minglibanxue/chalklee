import { createPublicKey, verify } from "node:crypto";
import type { AppUpdateRelease } from "../../shared/settings/app";

export const UPDATE_REPOSITORY = "seven0x16/chalklee";
export const RELEASES_URL = `https://github.com/${UPDATE_REPOSITORY}/releases`;
export const INSTALLER_SUFFIXES = ["win-x64.exe", "mac-arm64.dmg", "mac-x64.dmg"] as const;
export const MAX_PACKAGE_BYTES = 1024 ** 3;
export const MAX_FEED_BYTES = 128 * 1024;

export interface UpdateChannel {
  /** Ed25519 SPKI, base64. Sources and trust roots are fixed when building the app. */
  publicKey: string;
  feeds: string[];
  /** Directory prefixes. Each contains v<version>/<filename>. */
  mirrors: string[];
  windowsRestart?: boolean;
  macRestart?: boolean;
}

export interface SignedInstaller {
  version: string;
  name: string;
  size: number;
  sha256: string;
  urls: string[];
}

export interface VerifiedUpdate {
  release: AppUpdateRelease;
  installer?: SignedInstaller;
}

function https(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const url = new URL(value);
  return url.protocol === "https:" && !url.username && !url.password && !url.search && !url.hash;
}

export function parseUpdateChannel(input: UpdateChannel): UpdateChannel {
  const { publicKey, feeds, mirrors } = input;
  if (!Array.isArray(feeds) || !feeds.length || !feeds.every(https)
    || !Array.isArray(mirrors) || !mirrors.every(url => https(url) && url.endsWith("/"))) {
    throw new Error("更新地址无效。");
  }
  const key = createPublicKey({ key: Buffer.from(publicKey, "base64"), format: "der", type: "spki" });
  if (key.asymmetricKeyType !== "ed25519") throw new Error("更新公钥无效。");
  return { publicKey: key.export({ format: "der", type: "spki" }).toString("base64"), feeds, mirrors,
    windowsRestart: input.windowsRestart === true, macRestart: input.macRestart === true };
}

export function verifyFeed(bytes: Buffer, channel: UpdateChannel, platform: NodeJS.Platform, arch: string): VerifiedUpdate {
  if (bytes.length > MAX_FEED_BYTES) throw new Error("更新清单过大。");
  // A single envelope prevents publishing a manifest and its signature out of step.
  const { payload, signature } = JSON.parse(bytes.toString("utf8"));
  const key = createPublicKey({ key: Buffer.from(channel.publicKey, "base64"), format: "der", type: "spki" });
  if (typeof payload !== "string" || typeof signature !== "string" || key.asymmetricKeyType !== "ed25519"
    || !verify(null, Buffer.from(payload), key, Buffer.from(signature, "base64"))) throw new Error("更新签名无效。");
  const { product, version, publishedAt, notes, files } = JSON.parse(payload);
  if (product !== "com.chalklee.desktop" || typeof version !== "string" || !/^\d{1,8}\.\d{1,8}\.\d{1,8}$/.test(version)
    || typeof notes !== "string" || typeof publishedAt !== "string" || !Number.isFinite(Date.parse(publishedAt))
    || !Array.isArray(files)) throw new Error("更新清单无效。");

  const tagName = `v${version}`;
  const release: AppUpdateRelease = {
    version, tagName, publishedAt, notes: notes.slice(0, 6000), releaseUrl: `${RELEASES_URL}/tag/${tagName}`
  };
  const suffix = INSTALLER_SUFFIXES.find(value => value === (platform === "darwin" ? `mac-${arch}.dmg`
    : platform === "win32" ? `win-${arch}.exe` : ""));
  if (!suffix) return { release };
  const name = `ChalkLee-${version}-${suffix}`;
  const matches = files.filter(file => file?.name === name);
  const file = matches[0];
  if (matches.length !== 1 || !Number.isSafeInteger(file.size) || file.size <= 0 || file.size > MAX_PACKAGE_BYTES
    || typeof file.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(file.sha256)) throw new Error("安装包信息无效。");
  const downloadUrl = `${RELEASES_URL}/download/${tagName}/${name}`;
  return {
    release: { ...release, assetName: name, assetSize: file.size, downloadUrl },
    installer: { version, name, size: file.size, sha256: file.sha256, urls: [
      ...channel.mirrors.map(prefix => prefix + tagName + "/" + name), downloadUrl
    ] }
  };
}
