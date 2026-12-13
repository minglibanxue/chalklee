import { Editor, getSchema } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";
import StarterKit from "@tiptap/starter-kit";
import { parseHTML } from "linkedom";
import { describe, expect, it, vi } from "vitest";
import { paperSnapshot } from "./paperSession";
import { paperBlockOffset } from "./paperRange";
import { paginateChalkLeeFlow } from "./pagination";
import { PaperTiles, resumePaperFlow } from "./paperTiles";
import { paperViewport, virtualizePaper, visiblePaperBlocks } from "./paperViewport";

const schema = getSchema([StarterKit]);
const paragraph = (id: number) => schema.nodes.paragraph.create(null, schema.text("第" + id + "段"));
const original = schema.nodes.doc.create(null, Array.from({ length: 120 }, (_, i) => paragraph(i)));

describe("paged editor", () => {
  it("preserves offsets before, within and after a view, including a suspended view", () => {
    for (const [from, to] of [[0, 0], [0, 16], [54, 58], [118, 120]]) {
      const { node, start, end } = visiblePaperBlocks(original, from, to);
      expect(node.content.size).toBe(original.content.size);
      expect(node.slice(start, end).eq(original.slice(start, end))).toBe(true);
      expect(node.childCount).toBe(to - from + Number(start > 0) + Number(end < original.content.size));
    }
  });

  it("keeps the whole revision, selection and history when views are replaced and folded", () => {
    const { window, document } = parseHTML("<html><body><main></main></body></html>");
    vi.stubGlobal("window", window);
    vi.stubGlobal("document", document);
    vi.stubGlobal("innerHeight", 0);
    Object.defineProperty(document, "getSelection", { value: () => null });
    let editor: Editor | undefined;
    try {
      const content = original.toJSON();
      editor = new Editor({
        element: document.querySelector("main")!, injectCSS: false, extensions: [StarterKit], content,
        onBeforeCreate: ({ editor }) => virtualizePaper(editor, content)
      });
      const view = editor.view, doc = paperSnapshot(editor);
      const mounted = paperViewport(editor)!;
      expect(doc.childCount).toBe(120);
      mounted.show(90, 100);
      expect(view.dom.querySelectorAll("p")).toHaveLength(10);
      const at = paperBlockOffset(doc, 90);
      expect(view.posAtDOM(view.dom.querySelector("p")!, 0)).toBe(at + 1);
      view.dispatch(view.state.tr.insertText("改", at + 1));
      const edited = paperSnapshot(editor);
      expect(edited.child(90).textContent).toBe("改第90段");
      mounted.show(0, 0);
      expect(view.dom.querySelectorAll("p")).toHaveLength(0);
      expect(paperSnapshot(editor)).toBe(edited);
      mounted.show(3, 8);
      expect(editor.commands.undo()).toBe(true);
      expect(paperSnapshot(editor).eq(doc)).toBe(true);
      expect(editor.commands.redo()).toBe(true);
      expect(paperSnapshot(editor).eq(edited)).toBe(true);
      const range = TextSelection.create(view.state.doc, paperBlockOffset(edited, 5) + 1, paperBlockOffset(edited, 96) + 1);
      view.dispatch(view.state.tr.setSelection(range));
      mounted.show(94, 100);
      expect(view.state.selection.content().eq(range.content())).toBe(true);
      view.dispatch(view.state.tr.deleteSelection());
      expect(paperSnapshot(editor).childCount).toBe(29);
      expect(editor.commands.undo()).toBe(true);
      expect(paperSnapshot(editor).eq(edited)).toBe(true);
      mounted.expand();
      expect(view.dom.querySelectorAll("p")).toHaveLength(120);
      expect(paperSnapshot(editor).eq(edited)).toBe(true);
    } finally {
      editor?.destroy();
      vi.unstubAllGlobals();
    }
  });

  it("resumes before a changed page and backs up past a continued frame", () => {
    const lines = Array.from({ length: 110 }, (_, i) => ({ pos: i, top: i * 10, bottom: (i + 1) * 10, frameTopPx: i === 50 ? 20 : 0 }));
    const original = paginateChalkLeeFlow(lines, 100);
    const after = lines.filter(row => row.pos !== 81).map(row => row.pos <= 81 ? row :
      { ...row, pos: row.pos - 1, top: row.top - 10, bottom: row.bottom - 10 });
    const { prefix, remaining, start } = resumePaperFlow(after, original, 81);
    expect(prefix.length).toBeGreaterThan(0);
    expect(prefix.concat(paginateChalkLeeFlow(remaining, 100, remaining.length, start))).toEqual(paginateChalkLeeFlow(after, 100));
    expect(resumePaperFlow(after, original, 71).prefix.at(-1)?.pos).toBe(40);
    expect(resumePaperFlow(after, original, 1).prefix).toHaveLength(0);
  });

  it("reuses measured lines after an earlier deletion and invalidates edits in their spacing context", () => {
    const tiles = new PaperTiles();
    const tile = tiles.remember(original, 35, 40, 33, 42, [{ pos: 1, top: 0, bottom: 20 }], 100);
    const after = original.cut(original.child(0).nodeSize);
    expect(tiles.lookup(after, 34)).toBe(tile);
    expect(tiles.range(after, 1).end).toBe(34);
    for (const index of [32, 36, 40]) {
      const at = paperBlockOffset(after, index);
      const edited = after.replace(at, at + after.child(index).nodeSize, original.slice(0, original.child(0).nodeSize));
      expect(tiles.lookup(edited, 34)).toBeUndefined();
    }
  });
});
