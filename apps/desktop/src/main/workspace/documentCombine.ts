import { readFile } from "node:fs/promises";
import path from "node:path";
import { createChalkLeeArchive, readChalkLeeArchive } from "@chalklee/format";
import type { WorkspaceSplitPart } from "../../shared/contracts";
import { mergeChalkLeeDocuments, splitChalkLeeDocument, type CombineSource } from "../../shared/document/combine";
import { workspaceEntryName } from "../../shared/workspace/names";
import { documentKind } from "./files";
import { mergePdfFiles, splitPdfFile } from "./pdfCombine";

/** What a merge or split writes: new files for one folder, in order. */
export interface CombinedFiles { directory: string; files: Array<{ name: string; data: Uint8Array }> }

/** Kinds that can be merged and split: page-exact PDFs and ChalkLee. */
export type CombinableKind = "pdf" | "chalklee";

export function combinableKind(filePath: string): CombinableKind | null {
  const kind = documentKind(filePath);
  return kind === "pdf" || kind === "chalklee" ? kind : null;
}

const stem = (name: string) => name.replace(/\.[^./\\]+$/, "");

/** A requested name with the extension of its kind, checked as new documents are. */
export function combinedFileName(requested: string, kind: CombinableKind): string {
  const name = workspaceEntryName(requested.replace(new RegExp(`\\.${kind}$`, "i"), ""), "chalklee").replace(/\.chalklee$/, "");
  return `${name}.${kind}`;
}

async function chalkLeeSource(root: string, file: string): Promise<CombineSource> {
  const archive = await readChalkLeeArchive(await readFile(file));
  return { document: archive.document, assets: archive.manifest.assets, data: archive.assets, relativePath: path.relative(root, file).split(path.sep).join("/") };
}

/** Several PDFs, or several ChalkLee, as one new file beside the first. */
export async function mergeFiles(root: string, files: readonly string[], requestedName: string): Promise<CombinedFiles> {
  if (files.length < 2) throw new Error("请选择至少两份文件。");
  const kinds = new Set(files.map(combinableKind));
  if (kinds.size !== 1 || kinds.has(null)) throw new Error("只能合并几份 PDF，或几份 ChalkLee。");
  if (new Set(files).size !== files.length) throw new Error("同一份文件只能合并一次。");
  const kind = [...kinds][0]!;
  const name = combinedFileName(requestedName, kind);
  const directory = path.dirname(files[0]);
  if (kind === "pdf") {
    const sources = await Promise.all(files.map(async file => ({ name: path.basename(file), title: stem(path.basename(file)), bytes: await readFile(file) })));
    return { directory, files: [{ name, data: await mergePdfFiles(sources, stem(name)) }] };
  }
  const merged = mergeChalkLeeDocuments(await Promise.all(files.map(file => chalkLeeSource(root, file))), stem(name));
  return { directory, files: [{ name, data: await createChalkLeeArchive(merged.document, merged.assets) }] };
}

/** One PDF or ChalkLee as several new files beside it; the file itself stays as it is. */
export async function splitFile(root: string, file: string, parts: readonly WorkspaceSplitPart[]): Promise<CombinedFiles> {
  const kind = combinableKind(file);
  if (!kind) throw new Error("只能拆分 PDF 或 ChalkLee。");
  if (!parts.length) throw new Error("请至少选择一部分。");
  const names = parts.map(part => combinedFileName(part.name, kind));
  const directory = path.dirname(file);
  if (kind === "pdf") {
    const pages = parts.map(part => {
      if (!("pages" in part) || !Array.isArray(part.pages)) throw new Error("请写明每一份的页码。");
      return part.pages;
    });
    const data = await splitPdfFile({ name: path.basename(file), bytes: await readFile(file) }, parts.map((part, index) => ({ title: stem(names[index]), pages: pages[index] })));
    return { directory, files: data.map((bytes, index) => ({ name: names[index], data: bytes })) };
  }
  const ranges = parts.map((part, index) => {
    if (!("firstId" in part) || typeof part.firstId !== "string" || (part.lastId !== undefined && typeof part.lastId !== "string")) throw new Error("请写明每一份从哪里开始。");
    return { name: stem(names[index]), firstId: part.firstId, lastId: part.lastId };
  });
  const documents = splitChalkLeeDocument(await chalkLeeSource(root, file), ranges);
  return { directory, files: await Promise.all(documents.map(async (document, index) => ({ name: names[index], data: await createChalkLeeArchive(document.document, document.assets) }))) };
}
