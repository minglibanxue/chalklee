import { layoutWord, type WordBlock, type WordDocument, type WordInline } from "@chalklee/word";

function hasPageNumber(blocks: WordBlock[]): boolean {
  return blocks.some(block => block.kind === "paragraph"
    ? block.inlines.some(inline => inline.kind === "page-number" && !inline.style?.hidden)
    : block.rows.some(row => row.some(cell => hasPageNumber(cell.blocks))));
}

/** Freeze page references in editable body text at the original paper's numbering. */
export async function eeBodyPageNumbers(model: WordDocument, signal: AbortSignal) {
  signal.throwIfAborted();
  if (!model.sections.some(section => hasPageNumber(section.blocks))) return;
  const host = document.createElement("div");
  host.className = "chalk-word-measure";
  host.setAttribute("aria-hidden", "true");
  host.style.visibility = "hidden";
  const urls: string[] = [];
  const values = new Map<WordInline, string>();
  try {
    for (const asset of model.assets) urls.push(URL.createObjectURL(new Blob([Uint8Array.from(asset.bytes)], { type: asset.mime })));
    document.body.append(host);
    await layoutWord(model, host, urls, signal, {
      onBodyPageNumber(field, value) { values.set(field, value); }
    });
    signal.throwIfAborted();
    return values;
  } catch {
    signal.throwIfAborted();
    // Extraction can still keep the text. The importer flags any unresolved field.
    return;
  } finally {
    host.remove();
    for (const url of urls) URL.revokeObjectURL(url);
  }
}
