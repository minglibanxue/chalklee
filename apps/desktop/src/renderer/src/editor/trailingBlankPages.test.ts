import { Schema } from "@tiptap/pm/model";
import { EditorState, TextSelection } from "@tiptap/pm/state";
import type { Editor } from "@tiptap/core";
import { describe, expect, it, vi } from "vitest";
import { chalkLeeBlankPagesShown, chalkLeeTrailingBlankLines, chooseChalkLeeBlankPages, setChalkLeeBlankPageOutput, withoutChalkLeeBlankPages } from "./trailingBlankPages";

const schema = new Schema({
  nodes: {
    doc: { content: "block+" },
    paragraph: { group: "block", content: "text*", attrs: { listType: { default: null } } },
    pageBreak: { group: "block", attrs: { runtimeAuto: { default: null } } },
    outputAppendix: { group: "block" },
    text: {}
  }
});
const p = (text = "", listType: string | null = null) => schema.node("paragraph", { listType }, text ? [schema.text(text)] : []);
const pageBreak = (runtimeAuto: true | null = null) => schema.node("pageBreak", { runtimeAuto });
const doc = (...blocks: ReturnType<typeof p>[]) => schema.node("doc", null, blocks);
const gap = (pos: number, startPx: number, fillPx = 0) => ({ pos, startPx, fillPx });

describe("pages of empty lines at the end of the paper", () => {
  it("finds the empty lines the paper ends in, before the solutions collected for output", () => {
    expect(chalkLeeTrailingBlankLines(doc(p("题"), p(), p(" ")))).toEqual({ from: 3, to: 8 });
    expect(chalkLeeTrailingBlankLines(doc(p("题"), p(), pageBreak(true), schema.node("outputAppendix")))).toEqual({ from: 3, to: 5 });
    expect(chalkLeeTrailingBlankLines(doc(p(), p("题")))).toBeNull();
    // A list item prints its marker even when empty.
    expect(chalkLeeTrailingBlankLines(doc(p("题"), p("", "ordered")))).toBeNull();
  });

  it("leaves out the sheets that only hold those lines", () => {
    const paper = doc(p("题"), p(), p(), p());
    const lines = chalkLeeTrailingBlankLines(paper);
    const written = [gap(1, 100)];
    expect(withoutChalkLeeBlankPages(paper, [...written, gap(4, 200), gap(8, 300)], lines, 60)).toEqual(written);
    expect(withoutChalkLeeBlankPages(paper, written, lines, 60)).toBe(written);
  });

  it("keeps a page asked for at the end, without the ones its empty lines run on to", () => {
    const broken = doc(p("题"), pageBreak(), p(), p());
    const breaks = [gap(4, 80, 20), gap(7, 180)];
    expect(withoutChalkLeeBlankPages(broken, breaks, chalkLeeTrailingBlankLines(broken), 60)).toEqual([breaks[0]]);
    // A paragraph styled to start a page begins it before the paragraph.
    const styled = doc(p("题"), p(), p());
    expect(withoutChalkLeeBlankPages(styled, [gap(4, 100), gap(5, 120, 80)], chalkLeeTrailingBlankLines(styled), 60))
      .toEqual([gap(4, 100), gap(5, 120, 80)]);
  });

  it("starts the collected solutions after the last written page while the lines fit in its margin", () => {
    const paper = doc(p("题"), p(), pageBreak(true), schema.node("outputAppendix"));
    const lines = chalkLeeTrailingBlankLines(paper);
    expect(withoutChalkLeeBlankPages(paper, [gap(4, 98, 2), gap(6, 118, 80)], lines, 60)).toEqual([gap(6, 118, -18)]);
    const long = [gap(4, 98, 2), gap(6, 188, 10)];
    expect(withoutChalkLeeBlankPages(paper, long, lines, 60)).toBe(long);
  });

  it("gives the lines their page while the caret is on them, but not in print", () => {
    const listeners: (() => void)[] = [];
    const layout = vi.fn();
    const paper = { dispatchEvent: layout, addEventListener: vi.fn(), toggleAttribute: vi.fn() };
    let state = EditorState.create({ doc: doc(p("题"), p()) });
    const editor = { isDestroyed: false, get state() { return state; }, on: (_: string, run: () => void) => listeners.push(run),
      view: { dom: { closest: () => paper } } } as unknown as Editor;
    const caret = (pos: number) => {
      state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, pos)));
      listeners.forEach(run => run());
    };
    const all = [gap(4, 100)], written: typeof all = [];
    caret(1);
    expect(chooseChalkLeeBlankPages(editor, all, written)).toBe(written);
    expect(layout).not.toHaveBeenCalled();
    caret(4);
    expect(layout).toHaveBeenCalledTimes(1);
    expect(chooseChalkLeeBlankPages(editor, all, written)).toBe(all);
    expect(chalkLeeBlankPagesShown(editor)).toBe(true);
    setChalkLeeBlankPageOutput(editor, true);
    expect(layout).toHaveBeenCalledTimes(2);
    expect(chooseChalkLeeBlankPages(editor, all, written)).toBe(written);
    setChalkLeeBlankPageOutput(editor, false);
    expect(chooseChalkLeeBlankPages(editor, all, written)).toBe(all);
    caret(1);
    expect(layout).toHaveBeenCalledTimes(4);
  });
});
