import { lstat, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import os from "node:os";

const LIMIT = 100 * 1024 * 1024;
const invalid = () => new Error("转换文件无效或超过 100 MB。");
interface FileData { name: string; data: string }
export interface Transfer {
  kind: "folder" | "plan" | "archive" | "source";
  files: FileData[];
}

function allowed(name: string, kind: Transfer["kind"]) {
  if (!name || name.length > 512 || name.split("/").some(part => !part || part.startsWith(".") || /[\\:*?"<>|\x00-\x1f]|[ .]$/.test(part))) return false;
  switch (kind) {
    case "folder": return ["document.json", "manifest.json", "plan.json", "source.txt"].includes(name) ||
      /^assets\/.+\.(png|jpe?g|gif|webp|svg)$/i.test(name);
    case "archive": return name === "paper.chalklee";
    case "plan": return name === "plan.json";
    case "source": return !name.includes("/") && /\.(pdf|docx?|wsd|tex|md|markdown|html?|chalklee)$/i.test(name);
    default: return false;
  }
}

/** Transfer only a single paper, plan, or the files in a conversion draft. Never follow links. */
export async function packTransfer(file: string, source = false): Promise<Transfer> {
  if (!path.isAbsolute(file) || file.split(path.sep).some(part => part.toLowerCase() === ".chalklee")) throw invalid();
  const info = await lstat(file);
  const kind = source ? "source" : info.isDirectory() ? "folder" : path.basename(file) === "plan.json" ? "plan" : "archive";
  const files: FileData[] = [];
  let size = 0;
  async function take(candidate: string, name: string) {
    const item = await lstat(candidate);
    if (!allowed(name, kind) || !item.isFile() || (size += item.size) > LIMIT || files.length >= 4096) throw invalid();
    files.push({ name, data: await readFile(candidate, "base64") });
  }
  async function visit(folder: string, prefix: string) {
    for (const entry of await readdir(folder, { withFileTypes: true })) {
      const name = prefix + entry.name, candidate = path.join(folder, entry.name);
      if (entry.isDirectory() && (name === "assets" || name.startsWith("assets/"))) await visit(candidate, name + "/");
      else if (allowed(name, "folder")) await take(candidate, name);
    }
  }
  if (kind === "folder") {
    await visit(file, "");
    if (!files.some(item => item.name === "document.json")) throw invalid();
  } else {
    if (kind === "archive" && !/\.chalklee$/i.test(file)) throw invalid();
    await take(file, kind === "archive" ? "paper.chalklee" : path.basename(file));
  }
  return { kind, files };
}

export const discardTransfer = (folder: string) => rm(folder, { recursive: true, force: true });

/** Never unpack into an existing directory or honor an absolute path supplied by the other computer. */
export async function unpackTransfer(transfer: Transfer, parent = os.tmpdir()) {
  const { kind, files } = transfer;
  if (!Array.isArray(files) || !files.length || files.length > 4096 || kind !== "folder" && files.length !== 1 || !path.isAbsolute(parent)) throw invalid();
  const folder = await mkdtemp(path.join(parent, ".chalklee-ai-"));
  try {
    let size = 0;
    for (const { name, data } of files) {
      if (typeof name !== "string" || !allowed(name, kind) || typeof data !== "string" || (size += Buffer.byteLength(data, "base64")) > LIMIT) throw invalid();
      const target = path.join(folder, ...name.split("/"));
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, data, { flag: "wx", mode: 0o600, encoding: "base64" });
    }
    return { folder, file: kind === "folder" ? folder : path.join(folder, files[0].name) };
  } catch (error) { await discardTransfer(folder); throw error; }
}
