import type { SessionEntry, SessionManager } from "@earendil-works/pi-coding-agent";
import { documentKind, isIgnoredName } from "../../workspace/treeEntries";
import { displayName, relative, type ToolOutput } from "../tools/toolKit";

const FILES_TYPE = "chalklee-file-links";
const encode = (value: string) => encodeURIComponent(value).replace(/\(/g, "%28").replace(/\)/g, "%29");
const isDocument = (file: unknown): file is string => typeof file === "string" && !/[\\:\x00-\x1f\uD800-\uDFFF]/u.test(file)
  && !file.split("/").some(part => !part || isIgnoredName(part)) && !!documentKind(file);

type Reference = (file: string) => string | undefined;

/** Numbers belong to one conversation branch. Expanding a reply leaves the stored text and model signatures intact. */
export class AssistantFileLinks {
  private files: string[] = [];
  private numbers = new Map<string, number>();

  constructor(branch: readonly SessionEntry[] = []) {
    for (const entry of branch) this.restore(entry);
  }

  restore(entry: SessionEntry) {
    if (entry.type !== "custom" || entry.customType !== FILES_TYPE) return;
    const data = entry.data as { first?: number; files?: unknown[] } | undefined;
    if (data?.first !== this.files.length + 1 || !Array.isArray(data.files) || !data.files.every(isDocument)) return;
    for (const file of data.files) this.numbers.set(file, this.files.push(file));
  }

  /** One hidden entry per new batch, even for a directory containing hundreds of documents. */
  register<T>(manager: SessionManager, describe: (reference: Reference) => T): T {
    const first = this.files.length + 1;
    const added = new Map<string, number>();
    const result = describe(file => {
      if (!isDocument(file)) return undefined;
      let number = this.numbers.get(file) ?? added.get(file);
      if (!number) { number = first + added.size; added.set(file, number); }
      return `[[F${number}]]`;
    });
    if (added.size) {
      manager.appendCustomEntry(FILES_TYPE, { first, files: [...added.keys()] });
      for (const [file, number] of added) { this.files.push(file); this.numbers.set(file, number); }
    }
    return result;
  }

  expand(text: string, format: "markdown" | "history" | "title" = "markdown"): string {
    if (!text.includes("[[F")) return text;
    return text.replace(/(`+)[\s\S]*?\1|\[\[F([1-9]\d*)(?:#([^\s[\]#]+))?\]\]/g, (match, code, number, id) => {
      if (code) return match;
      const file = this.files[Number(number) - 1];
      if (!file || id && /[\uD800-\uDFFF]/u.test(id)) return "该文档";
      if (format === "title") return `《${displayName(file)}》`;
      if (format === "history") return `${match}（${file}）`;
      // Escaped brackets can start a math span. Entities keep the literal name inside the Markdown label.
      const name = displayName(file).replace(/[`*_[\]<>!|~$&]/g, char => `&#${char.charCodeAt(0)};`);
      const href = file.split("/").map(encode).join("/") + (id ? `#${encode(id)}` : "");
      return `[《${name}》](chalklee:${href})`;
    });
  }
}

/** Cite workspace results only. Never look for paths in the text of a document, web page or model reply. */
export function withFileReferences(name: string, output: ToolOutput, root: string, reference: Reference): ToolOutput {
  const cite = (item: Record<string, unknown>) => {
    const fileRef = item.kind !== "directory" && typeof item.path === "string" && reference(item.path);
    return fileRef ? { fileRef, ...item } : item;
  };
  if (name === "question_basket" && Array.isArray(output.value)) return { ...output, value: output.value.map(cite) };
  if (!output.value || typeof output.value !== "object" || Array.isArray(output.value)) return output;
  const value = output.value as Record<string, unknown>;
  const rows = name === "workspace_list" ? "entries" : name === "workspace_search" ? "matches"
    : name === "question_search" ? (value.knowledge ? "knowledge" : "questions") : null;
  if (rows && Array.isArray(value[rows])) {
    return { ...output, value: { ...value, [rows]: value[rows].map(cite) } };
  }
  const documents = output.details?.documents;
  if (!documents?.length) return output;
  const refs = documents.map(doc => reference(relative(root, doc.path)));
  if (!refs.every(Boolean)) return output;
  return { ...output, value: { ...refs.length === 1 ? { fileRef: refs[0] } : { fileRefs: refs }, ...value } };
}
