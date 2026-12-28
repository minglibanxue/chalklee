import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { parseHTML } from "linkedom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { EditorState, Selection, type Transaction } from "@tiptap/pm/state";
import type { MarkerRuleSet } from "../../../shared/conversion/markerRules";
import { ChalkLeeDocumentNode, ChalkLeeHeadingNode, ChalkLeeParagraphNode } from "./extensions/nodes";
import { chalkLeeStructuralExtensions } from "./extensions/questionNodes";
import { ChalkLeeTidyCard } from "./ChalkLeeTidyCard";
import { ChalkLeeTidyExtension, chalkLeeTidyKey } from "./tidyMode";

let root: Root;

const schema = getSchema([
  StarterKit.configure({ document: false, paragraph: false, heading: false }),
  ChalkLeeDocumentNode, ChalkLeeParagraphNode, ChalkLeeHeadingNode, ...chalkLeeStructuralExtensions
]);
const text = (id: string, words: string) => schema.nodes.paragraph.create({ id }, schema.text(words));
const question = (id: string, words: string) => schema.nodes.question.create({ id, number: { mode: "auto" } },
  schema.nodes.questionStem.create({ id: `${id}_stem` }, text(`${id}_body`, words)));

/** An editor the card can read and dispatch into, hearing its own changes as the real one does. */
function fakeEditor(content: Parameters<typeof schema.nodes.doc.create>[1]) {
  const doc = schema.nodes.doc.create(null, content);
  let state = EditorState.create({ doc, selection: Selection.atStart(doc), plugins: ChalkLeeTidyExtension.config.addProseMirrorPlugins!.call({} as never) });
  // The paper as far as the card needs it: the mark being looked at is out of sight until it is scrolled to.
  const shown: string[] = [];
  // Where the paper is scrolled to: what comes before this place is above the view.
  const view = { top: 0 };
  const mark = {
    getClientRects: () => [{}], getBoundingClientRect: () => ({ top: 900, bottom: 920 }),
    scrollIntoView() { const tidy = chalkLeeTidyKey.getState(state)!, item = tidy.items[tidy.current]; shown.push(state.doc.textBetween(item.from, item.to)); }
  };
  const scroller = { getBoundingClientRect: () => ({ top: 0, bottom: 600 }), removeEventListener() {} };
  const listeners = new Map<string, Set<(event: { transaction: Transaction }) => void>>();
  const editor = {
    isDestroyed: false,
    get state() { return state; },
    on(event: string, listener: (event: { transaction: Transaction }) => void) {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event)!.add(listener);
    },
    off(event: string, listener: (event: { transaction: Transaction }) => void) { listeners.get(event)?.delete(listener); },
    view: {
      dom: { closest: () => scroller, querySelector: () => mark },
      coordsAtPos: (position: number) => ({ top: position - view.top, bottom: position - view.top + 1 }),
      dispatch(transaction: Transaction) {
        state = state.apply(transaction);
        for (const listener of listeners.get("transaction") ?? []) listener({ transaction });
        if (transaction.docChanged) for (const listener of listeners.get("update") ?? []) listener({ transaction });
      }
    }
  };
  const looking = () => {
    const tidy = chalkLeeTidyKey.getState(state)!, item = tidy.items[tidy.current];
    return item && state.doc.textBetween(item.from, item.to);
  };
  return { editor, doc: () => state.doc, shown, view, looking };
}

let stored: MarkerRuleSet = { version: 1, rules: [] };
const saveConversionRules = vi.fn(async (rules: MarkerRuleSet) => { stored = rules; return rules; });
const onNotice = vi.fn();

beforeEach(() => {
  const { window, document } = parseHTML("<html><body><div id='root'></div></body></html>");
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", document);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("requestAnimationFrame", (run: () => void) => { run(); return 0; });
  root = createRoot(document.getElementById("root")!);
  stored = { version: 1, rules: [{ id: "r2", kind: "answer", prefix: "【答案】", number: "none", suffix: "" }] };
  saveConversionRules.mockClear();
  onNotice.mockClear();
  Object.assign(window, { chalkLee: { getConversionRules: async () => stored, saveConversionRules, classifyBlocks: vi.fn() } });
});

afterEach(() => { act(() => root.unmount()); vi.unstubAllGlobals(); });

const buttons = () => [...document.querySelectorAll<HTMLButtonElement>("#root button")];
const button = (label: string) => buttons().find(item => item.textContent?.trim() === label)!;
const chips = () => [...document.querySelectorAll(".chalklee-tidy-groups > button")].map(item => item.textContent);
const press = async (element: Element) => { await act(async () => { (element as HTMLElement).click(); }); };

async function show(editor: ReturnType<typeof fakeEditor>, shown = true) {
  await act(async () => { root.render(<ChalkLeeTidyCard editor={editor.editor as never} shown={shown} onNotice={onNotice} />); });
}

const paper = () => fakeEditor([
  text("p1", "　　先复习上节课学过的函数概念和表示方法。"),
  text("p2", "一、知识梳理"),
  text("p3", "函数的概念与表示方法，是后面学习各类函数的基础。"),
  question("a", "例1．计算下列各式的值"),
  question("b", "例2．化简")
]);

describe("排版里的整理", () => {
  it("aligns just the selected calculations, leaving skipped steps and spaces alone", async () => {
    const editor = fakeEditor([text("a", "原式=1+2"), text("b", "=3"), text("c", "原式=2+2"), text("d", "  =4")]);
    await show(editor);
    await press(button("等号2"));
    expect(button("全部按等号对齐（2 处）")).toBeTruthy();
    await press(button("不改"));
    await press(button("按等号对齐"));
    expect(editor.doc().child(0).attrs.alignEquals).toBeNull();
    expect(editor.doc().child(2).attrs.alignEquals).toBe("start");
    expect(editor.doc().child(3).textContent).toBe("  =4");
  });

  it("counts each kind of place to tidy", async () => {
    await show(paper());
    expect(chips()).toEqual(["全部4", "空格1", "标题1", "分类2"]);
    expect(button("全部整理（4 处）")).toBeTruthy();
  });

  it("tidies all of it, takes the printed writing out and keeps it for conversion", async () => {
    const editor = paper();
    await show(editor);
    await press(button("全部整理（4 处）"));
    expect(editor.doc().child(0).textContent).toBe("先复习上节课学过的函数概念和表示方法。");
    expect(editor.doc().child(1).type.name).toBe("heading");
    const questions = [editor.doc().child(3), editor.doc().child(4)];
    expect(questions.map(node => node.attrs.category)).toEqual([2, 2]);
    expect(questions.map(node => node.textContent)).toEqual(["计算下列各式的值", "化简"]);
    expect(onNotice).toHaveBeenCalledWith("已整理 4 处，可撤销");
    await act(async () => { await Promise.resolve(); });
    const rules = saveConversionRules.mock.calls[0][0].rules;
    expect(rules.find(rule => rule.kind === "answer")).toBeTruthy();
    expect(rules.find(rule => rule.kind === "question")).toMatchObject({ prefix: "例", category: "例题" });
    // Nothing left to tidy: the page says so.
    expect(document.querySelector(".chalklee-tidy-card")?.textContent).toContain("暂无");
    expect(document.querySelector(".chalklee-tidy-body")).toBeNull();
  });

  it("tidies the one kind the teacher picked, then goes back to all of them", async () => {
    const editor = paper();
    await show(editor);
    await press(buttons().find(item => item.textContent === "分类2")!);
    expect(editor.looking()).toBe("例1．计算下列各式的值");
    expect(document.querySelector(".chalklee-tidy-count")?.textContent).toBe("1/2");
    await press(button("整理分类（2 处）"));
    expect(editor.doc().child(3).textContent).toBe("计算下列各式的值");
    expect(editor.doc().child(0).textContent).toBe("　　先复习上节课学过的函数概念和表示方法。");
    expect(editor.doc().child(1).type.name).toBe("paragraph");
    expect(chips()).toEqual(["全部2", "空格1", "标题1"]);
    expect(document.querySelector(".chalklee-tidy-groups [aria-pressed='true']")?.textContent).toBe("全部2");
  });

  it("starts at the first place in view with the paper still, and goes to each place asked for", async () => {
    const editor = paper();
    editor.view.top = 10;
    await show(editor);
    expect(editor.looking()).toBe("一、知识梳理");
    expect(editor.shown).toEqual([]);
    await press(button("定位"));
    expect(editor.shown).toEqual(["一、知识梳理"]);
    await press(button("不改"));
    expect(editor.shown.slice(1)).toEqual(["例1．计算下列各式的值"]);
    await press(document.querySelector("button[aria-label='定位到下一处']")!);
    expect(editor.shown.slice(2)).toEqual(["例2．化简"]);
    await act(async () => { editor.editor.view.dispatch(editor.editor.state.tr.insertText("请", 1)); });
    expect(editor.shown).toHaveLength(3);
  });

  it("goes on to the next place once one is cleared", async () => {
    const editor = fakeEditor([text("p1", "　　先复习函数的概念。"), text("p2", "　　再复习表示方法。"), text("p3", "　　最后做几道练习。")]);
    await show(editor);
    await press(document.querySelector("button[aria-label='定位到下一处']")!);
    await press(button("清掉"));
    expect(editor.doc().child(1).textContent).toBe("再复习表示方法。");
    const tidy = chalkLeeTidyKey.getState(editor.editor.state)!;
    expect(editor.doc().resolve(tidy.items[tidy.current].from).parent.textContent).toBe("　　最后做几道练习。");
  });

  it("marks the paper only while its page shows, and remembers what was kept as it is", async () => {
    const editor = paper();
    await show(editor);
    await press(button("不改"));
    await show(editor, false);
    expect(chalkLeeTidyKey.getState(editor.editor.state)!.items).toEqual([]);
    await show(editor);
    expect(chips()).toEqual(["全部3", "标题1", "分类2"]);
    expect(chalkLeeTidyKey.getState(editor.editor.state)!.items).toHaveLength(3);
  });

  it("says there is nothing to tidy on a tidy paper", async () => {
    await show(fakeEditor([schema.nodes.heading.create({ id: "h", level: 1 }, schema.text("第三章 函数")), text("p", "函数的概念。")]));
    expect(document.querySelector(".chalklee-tidy-card")?.textContent).toContain("暂无");
    expect(buttons()).toEqual([]);
  });
});
