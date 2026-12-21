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
  let state = EditorState.create({ doc, selection: Selection.atStart(doc) });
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
      dispatch(transaction: Transaction) {
        state = state.apply(transaction);
        for (const listener of listeners.get("transaction") ?? []) listener({ transaction });
        if (transaction.docChanged) for (const listener of listeners.get("update") ?? []) listener({ transaction });
      }
    }
  };
  return { editor, doc: () => state.doc };
}

let stored: MarkerRuleSet = { version: 1, rules: [] };
const saveConversionRules = vi.fn(async (rules: MarkerRuleSet) => { stored = rules; return rules; });
const onNotice = vi.fn();

beforeEach(() => {
  const { window, document } = parseHTML("<html><body><div id='root'></div></body></html>");
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", document);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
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

async function show(editor: ReturnType<typeof fakeEditor>) {
  await act(async () => { root.render(<ChalkLeeTidyCard editor={editor.editor as never} onNotice={onNotice} />); });
}

const paper = () => fakeEditor([
  text("p1", "　　先复习上节课学过的函数概念和表示方法。"),
  text("p2", "一、知识梳理"),
  text("p3", "函数的概念与表示方法，是后面学习各类函数的基础。"),
  question("a", "例1．计算下列各式的值"),
  question("b", "例2．化简")
]);

describe("排版里的整理", () => {
  it("counts each kind of place to tidy", async () => {
    await show(paper());
    expect(chips()).toEqual(["空格1", "标题1", "分类2"]);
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

  it("leaves out a kind the teacher switched off", async () => {
    const editor = paper();
    await show(editor);
    await press(buttons().find(item => item.textContent === "空格1")!);
    await press(button("全部整理（3 处）"));
    expect(editor.doc().child(0).textContent).toBe("　　先复习上节课学过的函数概念和表示方法。");
    expect(editor.doc().child(1).type.name).toBe("heading");
    expect(chips()).toEqual(["空格1"]);
  });

  it("says there is nothing to tidy on a tidy paper", async () => {
    await show(fakeEditor([schema.nodes.heading.create({ id: "h", level: 1 }, schema.text("第三章 函数")), text("p", "函数的概念。")]));
    expect(document.querySelector(".chalklee-tidy-card")?.textContent).toContain("暂无");
    expect(buttons()).toEqual([]);
  });
});
