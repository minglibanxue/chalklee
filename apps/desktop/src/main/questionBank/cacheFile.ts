import { randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { open, rename, unlink } from "node:fs/promises";
import { createInterface } from "node:readline";

/** Keep the existing JSON format, with one complete paper per line so a workspace
 * never needs to fit into one V8 string. Publish only complete snapshots. */
export async function writeQuestionCache<T>(file: string, metadata: object, documents: Iterable<T> | AsyncIterable<T>) {
  const temporary = `${file}.${randomUUID()}.next`;
  async function* chunks() {
    yield JSON.stringify(metadata).slice(0, -1) + ',"documents":[\n';
    let comma = "";
    for await (const document of documents) {
      yield comma + JSON.stringify(document) + "\n";
      comma = ",";
    }
    yield "]}";
  }
  const handle = await open(temporary, "wx", 0o600);
  try {
    try { await handle.writeFile(chunks(), "utf8"); }
    finally { await handle.close(); }
    await rename(temporary, file);
  } catch (error) {
    await unlink(temporary).catch(() => undefined);
    throw error;
  }
}

export async function readQuestionCache<H, T>(file: string, accept: (header: H) => boolean, visit: (paper: T) => void) {
  const input = createReadStream(file, { encoding: "utf8" });
  const lines = createInterface({ input, crlfDelay: Infinity });
  try {
    let header: H | undefined;
    let legacy: string[] | undefined;
    let firstPaper = true, ended = false;
    for await (const line of lines) {
      if (legacy) { legacy.push(line); continue; }
      if (!header) {
        if (!line.endsWith(',"documents":[')) { legacy = [line]; continue; }
        header = JSON.parse(line + "]}") as H;
        if (!accept(header)) return;
      } else if (ended) {
        throw new Error("Unexpected data after the question cache");
      } else if (line === "]}") {
        ended = true;
      } else {
        if (!firstPaper && !line.startsWith(",")) throw new Error("Invalid question cache separator");
        visit(JSON.parse(firstPaper ? line : line.slice(1)) as T);
        firstPaper = false;
      }
    }
    if (legacy) {
      const snapshot = JSON.parse(legacy.join("\n")) as H & { documents: T[] };
      if (!accept(snapshot)) return;
      if (!Array.isArray(snapshot.documents)) throw new Error("Invalid question cache");
      const { documents, ...metadata } = snapshot;
      for (const paper of documents) visit(paper);
      return metadata as H;
    }
    if (!ended) throw new Error("Incomplete question cache");
    return header;
  } finally {
    lines.close();
    input.destroy();
  }
}
