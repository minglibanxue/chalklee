import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { app, safeStorage } from "electron";

/**
 * Where keys for AI, OCR and search services are sealed: the system keychain, as on every desktop; or, on a server
 * without one (a Linux server has no keyring to unlock), a key file in ChalkLee's data folder only its account reads.
 */
const FILE_SEALED = "file:v1:";
const KEY_FILE = "server-secret.key";
const UNAVAILABLE = "系统凭据加密服务不可用，请先解锁系统钥匙串或密钥环。";

let fileKeyAllowed = false;
let fileKey: Buffer | undefined;

/** ChalkLee runs as a server: with no keychain, keys are sealed with the key file instead of refused. */
export function allowFileKeyWithoutKeychain() { fileKeyAllowed = true; }

const keychainAvailable = () => safeStorage.isEncryptionAvailable() && !(process.platform === "linux" && safeStorage.getSelectedStorageBackend() === "basic_text");

/** The key file's key, made once when a key is first sealed; a damaged or missing one is never replaced, so nothing sealed is lost by accident. */
function readFileKey(create: boolean): Buffer | undefined {
  if (fileKey) return fileKey;
  const file = path.join(app.getPath("userData"), KEY_FILE);
  try { fileKey = readFileSync(file); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT" || !create) return undefined;
    mkdirSync(path.dirname(file), { recursive: true });
    // "wx": two processes never each write a key of their own.
    try { writeFileSync(file, randomBytes(32), { mode: 0o600, flag: "wx" }); }
    catch (writeError) { if ((writeError as NodeJS.ErrnoException).code !== "EEXIST") throw writeError; }
    fileKey = readFileSync(file);
  }
  if (fileKey.length !== 32) { fileKey = undefined; return undefined; }
  return fileKey;
}

export function sealSecret(value: string): string {
  if (keychainAvailable()) return safeStorage.encryptString(value).toString("base64");
  if (!fileKeyAllowed) throw new Error(UNAVAILABLE);
  const key = readFileKey(true);
  if (!key) throw new Error(`ChalkLee 数据文件夹中的 ${KEY_FILE} 已损坏，请移走它后重新填写各项 Key。`);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const sealed = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return FILE_SEALED + Buffer.concat([iv, cipher.getAuthTag(), sealed]).toString("base64");
}

/** The key sealed by sealSecret; `undecryptable` when it cannot be read back, such as after the key file was lost. */
export function openSecret(sealed: string, undecryptable: string): string {
  if (sealed.startsWith(FILE_SEALED)) {
    const key = readFileKey(false);
    if (!key) throw new Error(undecryptable);
    try {
      const bytes = Buffer.from(sealed.slice(FILE_SEALED.length), "base64");
      const decipher = createDecipheriv("aes-256-gcm", key, bytes.subarray(0, 12));
      decipher.setAuthTag(bytes.subarray(12, 28));
      return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString("utf8");
    } catch { throw new Error(undecryptable); }
  }
  if (!keychainAvailable()) throw new Error(UNAVAILABLE);
  try { return safeStorage.decryptString(Buffer.from(sealed, "base64")); }
  catch { throw new Error(undecryptable); }
}
