import { createCipheriv, createDecipheriv, createHash, randomBytes, scrypt } from "node:crypto";
import { open, rm } from "node:fs/promises";
import { z } from "zod";
import { BACKUP_SECTIONS, sensitiveSection, type BackupProtection, type BackupSection, type BackupSummary } from "../../shared/settings/backup";
import { privateSchema, publicSchema, summarize, validateData, type BackupData } from "./backupData";

const FORMAT = "chalklee-settings";
const VERSION = 2;
const MAX_BYTES = 32 * 1024 * 1024;
const damaged = "备份文件已损坏或格式不受支持，请重新选择。";
const badPassword = "密码错误或备份文件已损坏。";
export const digest = (text: string) => createHash("sha256").update(text).digest("hex");
const sectionSchema = z.array(z.enum(BACKUP_SECTIONS)).min(1).max(BACKUP_SECTIONS.length);
export function selection(value: unknown) {
  const result = sectionSchema.safeParse(value);
  if (!result.success || new Set(result.data).size !== result.data.length) throw new Error("请选择备份内容。");
  return result.data;
}
function requirePassword(password: unknown): asserts password is string {
  if (typeof password !== "string" || !password.trim() || password.length > 256) throw new Error("请输入备份密码。");
}

// Version 2 fixes the KDF parameters. An untrusted file cannot request a larger work factor.
function derive(password: string, salt: Buffer) {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(password, salt, 32, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 }, (error, key) => error ? reject(error) : resolve(key));
  });
}
const encoder = (data: Buffer) => data.toString("base64");
const cipherSchema = z.object({
  salt: z.base64().length(24), iv: z.base64().length(16), tag: z.base64().length(24), ciphertext: z.base64().min(4)
}).strict();
type Cipher = z.infer<typeof cipherSchema>;
const associated = (visible: string) => Buffer.from(JSON.stringify([FORMAT, VERSION, visible]));
async function encrypt(value: unknown, password: string, visible: string): Promise<Cipher> {
  const salt = randomBytes(16), iv = randomBytes(12);
  const key = await derive(password, salt);
  try {
    const cipher = createCipheriv("aes-256-gcm", key, iv);
    cipher.setAAD(associated(visible));
    const bytes = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
    return { salt: encoder(salt), iv: encoder(iv), tag: encoder(cipher.getAuthTag()), ciphertext: encoder(bytes) };
  } finally { key.fill(0); }
}
async function decrypt(box: Cipher, password: string, visible: string): Promise<unknown> {
  const salt = Buffer.from(box.salt, "base64"), iv = Buffer.from(box.iv, "base64"), tag = Buffer.from(box.tag, "base64");
  if (salt.length !== 16 || iv.length !== 12 || tag.length !== 16) throw new Error(damaged);
  const key = await derive(password, salt);
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, iv, { authTagLength: 16 });
    decipher.setAAD(associated(visible));
    decipher.setAuthTag(tag);
    const bytes = Buffer.concat([decipher.update(box.ciphertext, "base64"), decipher.final()]);
    try { return JSON.parse(bytes.toString("utf8")); } finally { bytes.fill(0); }
  } catch { throw new Error(badPassword); }
  finally { key.fill(0); }
}

const container = z.object({
  format: z.literal(FORMAT), version: z.literal(VERSION), protection: z.enum(["none", "sensitive", "all"]),
  visible: z.string(), locked: cipherSchema.nullable(), checksum: z.string().length(64)
}).strict();
const count = z.number().int().min(0).max(2000);
const manifest = z.object({
  exportedAt: z.iso.datetime(), appVersion: z.string().max(64), data: publicSchema,
  aiKeys: count, serviceKeys: count, memories: count
}).strict();

export async function encodeBackup(data: BackupData, appVersion: string, protection: BackupProtection, password?: string) {
  const { keys, memory, ...ordinary } = data;
  const { aiKeys, serviceKeys, counts, exportedAt } = summarize(data, appVersion, new Date().toISOString());
  const sensitive = Boolean(keys?.length || memory?.length);
  if (!Object.values(counts).some(Boolean)) throw new Error("没有可导出的内容。");
  if (protection !== "all" && protection !== (sensitive ? "sensitive" : "none")) throw new Error("请选择正确的密码保护范围。");
  const info = manifest.parse({ appVersion, exportedAt, data: ordinary, aiKeys, serviceKeys, memories: memory?.length ?? 0 });
  const visible = protection === "all" ? "" : JSON.stringify(info);
  let locked: Cipher | null = null;
  if (protection !== "none") {
    requirePassword(password);
    if (password.length < 8) throw new Error("密码至少需要 8 个字符。");
    const secret = privateSchema.parse({ keys, memory });
    locked = await encrypt(protection === "all" ? { info, secret } : secret, password, visible);
  }
  const body = { format: FORMAT, version: VERSION, protection, visible, locked };
  const result = JSON.stringify({ ...body, checksum: digest(JSON.stringify(body)) });
  if (Buffer.byteLength(result) > MAX_BYTES) throw new Error("备份超过 32 MB，请分开导出。");
  return result;
}

export interface DecodedBackup { protection: BackupProtection; summary?: BackupSummary; data?: BackupData }
/** The visible manifest is authenticated together with the sealed keys, including every service address. */
export async function decodeBackup(text: string, password?: string, sections?: BackupSection[]): Promise<DecodedBackup> {
  try {
    const { checksum, ...body } = container.parse(JSON.parse(text));
    const { protection, visible, locked } = body;
    if (digest(JSON.stringify(body)) !== checksum || Boolean(locked) !== (protection !== "none") ||
      (protection === "all") !== !visible) throw new Error(damaged);
    if (protection === "all" && password === undefined && !sections) return { protection };
    let info, secret;
    if (protection === "all") {
      requirePassword(password);
      const payload = z.object({ info: manifest, secret: privateSchema }).parse(await decrypt(locked!, password, visible));
      info = payload.info;
      secret = payload.secret;
    } else {
      info = manifest.parse(JSON.parse(visible));
      if (protection === "sensitive" && sections?.some(sensitiveSection)) {
        requirePassword(password);
        secret = privateSchema.parse(await decrypt(locked!, password, visible));
      }
    }
    const { aiKeys, serviceKeys, memories, appVersion, exportedAt } = info;
    const data = { ...info.data, ...secret };
    validateData(data);
    const summary = summarize(data, appVersion, exportedAt);
    if (protection !== "sensitive" || secret) {
      if (summary.aiKeys !== aiKeys || summary.serviceKeys !== serviceKeys || summary.counts.memory !== memories) throw new Error(damaged);
    }
    summary.aiKeys = aiKeys;
    summary.serviceKeys = serviceKeys;
    summary.counts.keys = aiKeys + serviceKeys;
    summary.counts.memory = memories;
    if (!Object.values(summary.counts).some(Boolean) || sections?.some(key => !summary.counts[key])) throw new Error(damaged);
    return { protection, summary, data };
  } catch (error) {
    if (error instanceof Error && error.message === badPassword) throw error;
    throw new Error(damaged);
  }
}

export async function writeSettingsBackupFile(file: string, content: string) {
  const handle = await open(file, "wx", 0o600).catch(error => {
    throw new Error(error.code === "EEXIST" ? "已有同名文件，请换一个文件名。" : "无法创建备份文件，请检查保存位置。");
  });
  try {
    try { await handle.writeFile(content); await handle.sync(); } finally { await handle.close(); }
  } catch {
    await rm(file, { force: true });
    throw new Error("无法写入备份，请检查磁盘空间。");
  }
}

export async function readSettingsBackupFile(file: string) {
  const handle = await open(file, "r").catch(() => { throw new Error("无法打开备份文件。"); });
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || !stat.size || stat.size > MAX_BYTES) throw new Error(damaged);
    const bytes = Buffer.alloc(stat.size);
    let offset = 0;
    while (offset < bytes.length) {
      const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, offset);
      if (!bytesRead) throw new Error(damaged);
      offset += bytesRead;
    }
    return bytes.toString("utf8");
  } finally { await handle.close(); }
}
