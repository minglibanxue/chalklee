import { describe, expect, it } from "vitest";
import { EditorSelection, EditorState } from "@codemirror/state";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { setLinesBlockStyle } from "./formatting";
import { findCount, findLines, findQuery, markdownTextRange } from "./find";

const matches = (doc: string, text: string) => {
  const cursor = findQuery(text).getCursor(EditorState.create({ doc })), found: string[] = [];
  for (let next = cursor.next(); !next.done; next = cursor.next()) found.push(doc.slice(next.value.from, next.value.to));
  return found;
};

describe("finding in a note as in a ChalkLee document", () => {
  it("ignores case and full-width letters and digits, and takes symbols literally", () => {
    expect(matches("Unit 1，ＵＮＩＴ １ and unit1", "unit 1")).toEqual(["Unit 1", "ＵＮＩＴ １"]);
    expect(matches("a+b=(c) [x] a+b", "a+b")).toEqual(["a+b", "a+b"]);
    expect(matches("[x] 已做 \\frac", "[x]")).toEqual(["[x]"]);
    expect(matches("\\frac{1}{2}", "\\frac")).toEqual(["\\frac"]);
  });

  it("counts matches and knows which one is selected", () => {
    const state = EditorState.create({ doc: "甲乙甲乙甲", selection: EditorSelection.range(2, 3) });
    expect(findCount(state, "甲")).toEqual({ total: 3, current: 1 });
    expect(findCount(state.update({ selection: { anchor: 1 } }).state, "甲")).toEqual({ total: 3, current: -1 });
  });

  it("updates the count after changing the query or editing the note", () => {
    const state = EditorState.create({ doc: "A Ａ a B Ｂ", selection: EditorSelection.range(2, 3) });
    expect(findCount(state, "a")).toEqual({ total: 3, current: 1 });
    expect(findCount(state, "b")).toEqual({ total: 2, current: -1 });
    const edited = state.update({ changes: { from: 0, to: 2 }, selection: EditorSelection.range(0, 1) }).state;
    expect(findCount(edited, "a")).toEqual({ total: 2, current: 0 });
    expect(findCount(edited, "b")).toEqual({ total: 2, current: -1 });
  });
});

describe("finding in a note by a regular expression", () => {
  const places = (state: EditorState, text: string) => {
    const cursor = findQuery(text, "", true).getCursor(state), found: { from: number; to: number }[] = [];
    for (let next = cursor.next(); !next.done; next = cursor.next()) found.push({ from: next.value.from, to: next.value.to });
    return found;
  };

  it("matches line by line, either width, and nothing while it is not whole", () => {
    const state = EditorState.create({ doc: "第１章 数\n\n见第2章\n第3章  \n\n圆" });
    expect(places(state, "^第\\d章\\s*").map(({ from, to }) => state.sliceDoc(from, to))).toEqual(["第１章 ", "第3章  "]);
    expect(findCount(state, "x*", true)).toEqual({ total: 0, current: -1 });
    expect(findCount(state, "第(", true)).toEqual({ total: 0, current: -1 });
    expect(findCount(state, "第(", false)).toEqual({ total: 0, current: -1 });
  });

  it("sets the lines found to headings, leaving code, tables and formulas", () => {
    const doc = "专题一\n\n- 专题二\n\n# 专题三\n\n```\n专题四\n```\n\n| 专题五 |\n| --- |\n| 1 |\n\n$$\n专题六\n$$\n";
    const state = EditorState.create({ doc, extensions: markdown({ base: markdownLanguage }) });
    const { change, same, fixed } = findLines(state, places(state, "专题.+"), "heading-1");
    expect([change.length, same, fixed]).toEqual([2, 1, 3]);
    expect(state.update(setLinesBlockStyle(state, change, "heading-1")).state.doc.toString()).toBe(doc.replace("专题一", "# 专题一").replace("- 专题二", "# 专题二"));
  });
});

describe("going to words a rules conversion read from a Markdown original", () => {
  it("counts the times they are written, spacing aside, and falls back to the first", () => {
    const source = "1. 甲题\n\n【答案】B\n\n2. 乙题\n\n【答案】 B\n";
    expect(markdownTextRange(source, "【答案】B", 1)).toEqual({ from: source.lastIndexOf("【答案】"), to: source.lastIndexOf("B") + 1 });
    expect(markdownTextRange(source, "【答案】B", 5)).toEqual({ from: source.indexOf("【答案】"), to: source.indexOf("B") + 1 });
    expect(markdownTextRange(source, "丙", 0)).toBeNull();
  });
});
