import { createReadStream } from "node:fs";
import { lstat, readdir } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { crc32 } from "node:zlib";
import { isIgnoredName } from "./treeEntries";

/** One entry of a ZIP being downloaded: a folder when it has no file. */
export interface ZipEntry {
  /** The path inside the archive, with "/" and a trailing "/" for a folder. */
  name: string;
  file?: string;
  size: number;
  modified: Date;
}

// Without ZIP64 an archive holds at most 65,535 entries and 4 GB; what is larger is downloaded in parts.
const MAX_ENTRIES = 65_535;
const MAX_BYTES = 4_000_000_000;
const LOCAL_HEADER = 30;
const CENTRAL_HEADER = 46;
const END_RECORD = 22;

/**
 * Everything under the folders and files given, each named from itself: hidden files (`.chalklee/` among them),
 * Office lock files and links are left out, as the tree leaves them out.
 */
export async function zipEntries(paths: readonly string[]): Promise<ZipEntry[]> {
  const entries: ZipEntry[] = [];
  const names = new Set<string>();
  let bytes = 0;
  const visit = async (absolute: string, name: string) => {
    const stats = await lstat(absolute);
    if (stats.isDirectory()) {
      entries.push({ name: `${name}/`, size: 0, modified: stats.mtime });
      const children = (await readdir(absolute)).filter(child => !isIgnoredName(child)).sort();
      for (const child of children) await visit(path.join(absolute, child), `${name}/${child}`);
    } else if (stats.isFile()) {
      bytes += stats.size;
      entries.push({ name, file: absolute, size: stats.size, modified: stats.mtime });
    }
    if (entries.length > MAX_ENTRIES || bytes > MAX_BYTES) throw new Error("要下载的内容太多，请分成几次下载。");
  };
  for (const item of paths) {
    // Two picked entries of the same name from different folders stay apart in the archive.
    const base = path.basename(item);
    let name = base;
    for (let index = 2; names.has(name.toLocaleLowerCase()); index++) {
      const extension = path.extname(base);
      name = `${base.slice(0, base.length - extension.length)} (${index})${extension}`;
    }
    names.add(name.toLocaleLowerCase());
    await visit(item, name);
  }
  return entries;
}

/** The archive's exact size: entries are stored as they are, so the browser can show the download's progress. */
export function zipSize(entries: readonly ZipEntry[]) {
  return entries.reduce((total, entry) => {
    const name = Buffer.byteLength(entry.name);
    return total + LOCAL_HEADER + name + entry.size + CENTRAL_HEADER + name;
  }, END_RECORD);
}

/**
 * The entries as a ZIP, read from disk as it is sent. Files are stored, not compressed: PDFs, pictures, Word and
 * ChalkLee files are compressed already. Each file is read once for its checksum and once to send it, so the
 * archive needs no data descriptors and opens in every unzipper. A file that changes meanwhile ends the download.
 */
export function zipStream(entries: readonly ZipEntry[]): Readable {
  return Readable.from(zipChunks(entries), { objectMode: false });
}

async function* zipChunks(entries: readonly ZipEntry[]) {
  const central: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, "utf8");
    const checksum = entry.file ? await fileChecksum(entry) : 0;
    const { time, date } = dosTime(entry.modified);
    const local = Buffer.alloc(LOCAL_HEADER);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // names in UTF-8
    local.writeUInt16LE(0, 8); // stored
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(date, 12);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(entry.size, 18);
    local.writeUInt32LE(entry.size, 22);
    local.writeUInt16LE(name.length, 26);
    yield local;
    yield name;
    if (entry.file) {
      let sent = 0;
      let check = 0;
      for await (const chunk of createReadStream(entry.file) as AsyncIterable<Buffer>) {
        sent += chunk.length;
        if (sent > entry.size) break;
        check = crc32(chunk, check);
        yield chunk;
      }
      if (sent !== entry.size || check !== checksum) throw changedWhileSending(entry);
    }
    const header = Buffer.alloc(CENTRAL_HEADER);
    header.writeUInt32LE(0x02014b50, 0);
    header.writeUInt16LE(0x0314, 4); // made on Unix, so the permissions below apply
    header.writeUInt16LE(20, 6);
    header.writeUInt16LE(0x0800, 8);
    header.writeUInt16LE(0, 10);
    header.writeUInt16LE(time, 12);
    header.writeUInt16LE(date, 14);
    header.writeUInt32LE(checksum, 16);
    header.writeUInt32LE(entry.size, 20);
    header.writeUInt32LE(entry.size, 24);
    header.writeUInt16LE(name.length, 28);
    header.writeUInt32LE((entry.file ? 0o100644 : 0o40755) * 0x10000 + (entry.file ? 0 : 0x10), 38);
    header.writeUInt32LE(offset, 42);
    central.push(header, name);
    offset += LOCAL_HEADER + name.length + entry.size;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(END_RECORD);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  yield directory;
  yield end;
}

async function fileChecksum(entry: ZipEntry) {
  let read = 0;
  let check = 0;
  for await (const chunk of createReadStream(entry.file!) as AsyncIterable<Buffer>) {
    read += chunk.length;
    check = crc32(chunk, check);
  }
  if (read !== entry.size) throw changedWhileSending(entry);
  return check;
}

const changedWhileSending = (entry: ZipEntry) => new Error(`“${entry.name}”在下载时有改动，请重新下载。`);

/** ZIP keeps local time to two seconds, from 1980 on. */
function dosTime(value: Date) {
  const year = Math.min(Math.max(value.getFullYear(), 1980), 2107);
  return {
    time: (value.getHours() << 11) | (value.getMinutes() << 5) | Math.floor(value.getSeconds() / 2),
    date: ((year - 1980) << 9) | ((value.getMonth() + 1) << 5) | value.getDate()
  };
}
