import { readFile } from "node:fs/promises";
import path from "node:path";
import type { WorkspaceFileNode, WorkspaceNode } from "../../shared/contracts";
import { decodeLatexSource, LATEX_MAX_SOURCE_BYTES, latexInputCandidates, latexReferences } from "../../shared/latex/source";

interface Scanned { size: number; modifiedAt: number; identity?: string; inputs: readonly string[] }
const scanned = new Map<string, Scanned>();
const noInputs: readonly string[] = [];

async function scan(file: WorkspaceFileNode): Promise<readonly string[]> {
  if (!file.size || file.size > LATEX_MAX_SOURCE_BYTES) return noInputs;
  const known = scanned.get(file.path);
  if (known && known.size === file.size && known.modifiedAt === file.modifiedAt && known.identity === file.identity) return known.inputs;
  try {
    const { text } = decodeLatexSource(await readFile(file.path));
    const references = latexReferences(text).inputs;
    const inputs = references.length ? references : noInputs;
    scanned.set(file.path, { size: file.size, modifiedAt: file.modifiedAt, identity: file.identity, inputs });
    if (scanned.size > 50000) scanned.delete(scanned.keys().next().value!);
    return inputs;
  } catch { return noInputs; }
}

/**
 * The .tex files another .tex in the workspace reads with \input, \include or \subfile: they are part of
 * that file, converted with it, and not listed on their own. Paths resolve from the main file's folder, as in TeX;
 * a main file that another one includes (the subfiles package) belongs to that one too.
 */
export async function latexSubfiles(files: readonly WorkspaceFileNode[]): Promise<Set<string>> {
  const tex = files.filter(file => file.extension === "tex");
  const included = new Set<string>();
  if (tex.length < 2) return included;
  const references = new Map<string, readonly string[]>();
  let next = 0;
  // Each source can be up to 10 MiB. Bound open descriptors, buffers and decoding work.
  await Promise.all(Array.from({ length: Math.min(8, tex.length) }, async () => {
    while (next < tex.length) {
      const file = tex[next++];
      const inputs = await scan(file);
      if (inputs.length) references.set(path.normalize(file.path), inputs);
    }
  }));
  if (!references.size) return included;
  const paths = new Set(tex.map(file => path.normalize(file.path)));
  // A nested input resolves against the initiating file's folder. In the same folder
  // a shared chapter and its descendants need to be visited just once.
  const folders = new Map<string, string[]>();
  for (const file of references.keys()) {
    const folder = path.dirname(file), roots = folders.get(folder);
    if (roots) roots.push(file);
    else folders.set(folder, [file]);
  }
  for (const [folder, pending] of folders) {
    const seen = new Set<string>();
    while (pending.length) {
      const from = pending.pop()!;
      if (seen.has(from)) continue;
      seen.add(from);
      for (const reference of references.get(from) ?? []) {
        for (const candidate of latexInputCandidates(reference)) {
          const target = path.join(folder, ...candidate.split("/"));
          if (!paths.has(target)) continue;
          if (target !== from) included.add(target);
          if (references.has(target) && !seen.has(target)) pending.push(target);
          break;
        }
      }
    }
  }
  return included;
}

/** Remove the given files from a scanned tree. */
export function pruneWorkspaceNodes(nodes: WorkspaceNode[], hidden: ReadonlySet<string>): WorkspaceNode[] {
  return nodes.filter(node => node.kind !== "file" || !hidden.has(path.normalize(node.path)))
    .map(node => node.kind === "directory" ? { ...node, children: pruneWorkspaceNodes(node.children, hidden) } : node);
}
