import { parseHTML } from "linkedom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { layoutWord } from "../layout";
import { deferredTableRows } from "./previewFlow";
import { paragraph, type WordDocument } from "../model";

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function longPreview() {
  const { document } = parseHTML("<html><body></body></html>");
  vi.stubGlobal("document", document);
  vi.stubGlobal("NodeFilter", { SHOW_TEXT: 4 });
  Object.defineProperty(document, "fonts", { value: { ready: Promise.resolve() } });
  vi.spyOn(document, "createTreeWalker").mockReturnValue({ nextNode: () => null } as unknown as TreeWalker);
  const create = document.createElement.bind(document);
  // A sheet holds five lines. Rows have the same height before and after
  // moving them out of the temporary measurement container.
  vi.spyOn(document, "createElement").mockImplementation(((tag: string) => {
    const el = create(tag);
    if (tag === "img") (el as HTMLImageElement).decode = async () => {};
    el.getBoundingClientRect = () => {
      const parent = el.parentElement;
      const row = el.tagName === "P" && parent;
      const index = row ? Array.from(parent.children).indexOf(el) : 0;
      const top = row ? (parseFloat(parent.style.paddingTop) || 0) + 20 * index : 0;
      const height = row ? 20 : (parseFloat(el.style.paddingTop) || 0) + 20 * el.childElementCount;
      return { top, bottom: top + height, height, left: 0, right: 180, width: 180 } as DOMRect;
    };
    return el;
  }) as typeof document.createElement);
  const blocks = Array.from({ length: 151 }, (_, i) => {
    const p = paragraph("b" + i);
    p.inlines = [{ kind: "text", text: "正文" + i, style: {} }];
    if (i % 25 === 0) p.heading = 1;
    return p;
  });
  blocks[70].printHidden = true;
  blocks[150].inlines.push({ kind: "image", asset: 0, alt: "末题插图", width: 10, height: 10 });
  const page = { width: 200, height: 120, top: 10, bottom: 10, left: 10, right: 10 };
  const model: WordDocument = { format: "wsd", assets: [{ bytes: new Uint8Array(1), mime: "image/png" }], warnings: [],
    sections: [{ page, blocks, header: [], footer: [], paperArt: { mirror: false, theme: "#000" } }] };
  return { model, host: create("div"), picture: vi.fn(() => "blob:last"), controller: new AbortController() };
}

describe("incremental EE preview", () => {
  it("shows a complete page before requesting distant artwork and keeps the same printed content and outline", async () => {
    const { model, host, picture, controller } = longPreview();
    const first: string[] = [];
    let picturesAtFirstPage = -1;
    const result = await layoutWord(model, host, picture, controller.signal, { onProgress(part) {
      if (picturesAtFirstPage >= 0) return;
      picturesAtFirstPage = picture.mock.calls.length;
      first.push(...part.pages[0].blocks!.map(block => block.id));
    } });
    expect(first).toEqual(["b0", "b1", "b2", "b3", "b4"]);
    expect(picturesAtFirstPage).toBe(0);
    expect(picture).toHaveBeenCalledWith(0);
    expect(result.pages).toHaveLength(30);
    expect(result.pages.flatMap(page => page.blocks!.map(block => block.id))).toEqual(
      model.sections[0].blocks.filter(block => !block.printHidden).map(block => block.id));
    expect(result.pages.at(-1)!.html).toContain("末题插图");
    const full = await layoutWord(model, host, ["blob:last"], controller.signal);
    expect(result).toEqual(full);
  });

  it("retains every row in order and keeps vertical merges and automatic widths intact", () => {
    const { document } = parseHTML("<html><body></body></html>");
    vi.stubGlobal("document", document);
    const flow = document.createElement("div");
    const source = Array.from({ length: 300 }, (_, i) => `<tr><td>${i}</td></tr>`).join("");
    const table = (fixed: boolean) => {
      const el = document.createElement("table");
      if (fixed) Object.assign(el.style, { tableLayout: "fixed", width: "200px" });
      el.innerHTML = `<tbody>${source}</tbody>`;
      flow.append(el);
      return el;
    };
    const plain = table(true), merged = table(true), auto = table(false);
    merged.querySelector("td")!.setAttribute("rowspan", "2");
    const before = flow.textContent;
    const pending = deferredTableRows(flow);
    expect(plain.querySelectorAll("tr").length).toBeLessThan(300);
    expect(merged.querySelectorAll("tr")).toHaveLength(300);
    expect(auto.querySelectorAll("tr")).toHaveLength(300);
    for (const { table, group } of pending) table.append(group);
    expect(flow.textContent).toBe(before);
    expect(plain.querySelectorAll("tr")).toHaveLength(300);
  });

  it("stops before requesting the remaining pictures when the reader closes the file", async () => {
    const { model, host, picture, controller } = longPreview();
    await expect(layoutWord(model, host, picture, controller.signal, {
      onProgress() { controller.abort(); }
    })).rejects.toMatchObject({ name: "AbortError" });
    expect(picture).not.toHaveBeenCalled();
  });
});
