import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { parseHTML } from "linkedom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { EditorState, TextSelection, type Transaction } from "@tiptap/pm/state";
import { CHALKLEE_STANDARD_APPEARANCE, type ChalkLeeStyleTable } from "@chalklee/format";
import { ChalkLeeDocumentNode, ChalkLeeHeadingNode, ChalkLeeParagraphNode } from "./extensions/nodes";
import { chalkLeeStructuralExtensions } from "./extensions/questionNodes";
import { ChalkLeeStyleRows } from "./ChalkLeeParagraphStyles";
import { ChalkLeeDocumentStyles } from "./ChalkLeeDocumentStyles";
import { ChalkLeeInspectorContext } from "./inspectorContext";
import type { ChalkLeeEditorLayout } from "./layoutAppearance";

vi.mock("../ui/SidebarOverlayScrollArea", () => ({ SidebarOverlayScrollArea: ({ children }: { children: ReactNode }) => <div>{children}</div> }));

let root: Root;
let container: HTMLElement;
let page: HTMLElement;

const schema = getSchema([
  StarterKit.configure({ document: false, paragraph: false, heading: false }),
  ChalkLeeDocumentNode, ChalkLeeParagraphNode, ChalkLeeHeadingNode, ...chalkLeeStructuralExtensions
]);
const paragraph = (id: string, text = "") => schema.nodes.paragraph.create({ id }, text ? schema.text(text) : undefined);
const heading = (id: string, level: number, text: string) => schema.nodes.heading.create({ id, level }, schema.text(text));
const styles: ChalkLeeStyleTable = {
  version: 1,
  paragraphs: { h2: { id: "h2", name: "标题 2", look: { fontSizePt: 14 } } }
};

/** An editor whose state the panel can read and whose dispatches it hears about, as the real one does. */
function fakeEditor(layout: ChalkLeeEditorLayout, first = heading("h", 2, "一、知识梳理")) {
  const doc = schema.nodes.doc.create({ runtimeLayout: layout }, [first, paragraph("p", "正文")]);
  let state = EditorState.create({ doc, selection: TextSelection.create(doc, 1) });
  const listeners = new Set<() => void>();
  return {
    get state() { return state; },
    on(_event: string, listener: () => void) { listeners.add(listener); },
    off(_event: string, listener: () => void) { listeners.delete(listener); },
    view: { dispatch(transaction: Transaction) { state = state.apply(transaction); for (const listener of listeners) listener(); } }
  };
}

beforeEach(() => {
  const { window, document } = parseHTML("<html><body><div id='root'></div><div id='page'></div></body></html>");
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", document);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.getElementById("root")!;
  page = document.getElementById("page")!;
  root = createRoot(container);
});

afterEach(() => { act(() => root.unmount()); vi.unstubAllGlobals(); });

const layoutOf = (editor: ReturnType<typeof fakeEditor>) => (editor.state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout).styles;
const rows = () => [...container.querySelectorAll<HTMLButtonElement>(".chalklee-property-link")];
const row = (label: string) => rows().find(item => item.textContent?.startsWith(label))!;
const press = (element: Element) => act(() => { (element as HTMLElement).click(); });
const toggle = (label: string) => press([...page.querySelectorAll<HTMLButtonElement>("[role='switch']")].find(item => item.getAttribute("aria-label") === label)!);
/** 外框, 题号 and the rest on a class's page, and the page each opens over it. */
const parts = () => [...page.querySelectorAll<HTMLButtonElement>("[aria-label='样式'] > .chalklee-property-card > .chalklee-property-link")];
const partRows = () => parts().map(item => item.textContent);
const openPart = (name: string) => press(parts().find(item => item.textContent?.startsWith(name))!);
const back = () => press([...page.querySelectorAll(".inspector-subpage-back")].at(-1)!);
const title = () => [...page.querySelectorAll(".inspector-subpage-back")].at(-1)?.textContent;
const groups = () => [...page.querySelectorAll(".chalklee-inspector-section > header > strong")].map(item => item.textContent);

function show(editor: ReturnType<typeof fakeEditor>, title: string, keys: Array<[string, string, none?: boolean]>) {
  const hosts = { selection: null, document: page as HTMLDivElement, library: null } as never;
  act(() => root.render(<ChalkLeeInspectorContext.Provider value={{ host: null, setHost: () => undefined, subpageHosts: hosts } as never}>
    <ChalkLeeStyleRows editor={editor as never} body={CHALKLEE_STANDARD_APPEARANCE.body} title={title} items={keys.map(([key, name, none]) => ({ key, name, none }))} />
  </ChalkLeeInspectorContext.Provider>));
}

describe("paragraph types under a look", () => {
  it("opens the title settings and changes its span before any questions are added", () => {
    const layout = { boxStyles: {} }, editor = fakeEditor(layout, heading("h", 1, "一次函数"));
    const { body, page: paper } = CHALKLEE_STANDARD_APPEARANCE;
    editor.view.dispatch(editor.state.tr.setDocAttribute("runtimePage", { ...paper, columnCount: 2 }));
    const hosts = { selection: null, document: page as HTMLDivElement, library: null } as never;
    act(() => root.render(<ChalkLeeInspectorContext.Provider value={{ host: null, setHost: () => undefined, subpageHosts: hosts } as never}>
      <ChalkLeeDocumentStyles editor={editor as never} design={undefined} layout={layout} body={body} documentBody={body}
        defaultFonts={[]} onBodyChange={vi.fn()} open={null} onOpenChange={vi.fn()} onHeadingPreview={vi.fn()}
        onNumberingPreview={vi.fn()} onTablePreview={vi.fn()} onNotice={vi.fn()} />
    </ChalkLeeInspectorContext.Provider>));
    expect(row("小题号")).toBeDefined();
    expect(row("答案解析标签")).toBeDefined();
    press(row("大标题"));
    toggle("横跨两栏");
    expect(editor.state.doc.attrs.runtimePage.titleAcrossColumns).toBe(true);
  });

  it("lists the types, saying which the document has changed", () => {
    show(fakeEditor({ boxStyles: {}, styles }), "各级标题", [["h1", "标题 1"], ["h2", "标题 2"]]);
    expect(rows().map(item => item.textContent)).toEqual(["标题 1", "标题 2已改"]);
  });

  it("says which types the document has none of, and still opens them", () => {
    show(fakeEditor({ boxStyles: {}, styles }), "各级标题", [["h2", "标题 2"], ["h3", "标题 3", true]]);
    expect(rows().map(item => item.textContent)).toEqual(["标题 2已改", "标题 3暂无"]);
    press(row("标题 3"));
    expect(groups()).toContain("文字");
  });

  it("opens a type on a page of its own, and writes a field where the style keeps it", () => {
    const editor = fakeEditor({ boxStyles: {}, styles });
    show(editor, "各级标题", [["h2", "标题 2"]]);
    press(row("标题 2"));
    // A heading level also takes a look of its own, as the whole set does: its looks first, then the settings.
    expect(groups()).toEqual(["样式", "文字", "段落", "边框与底色", "分页"]);
    toggle("加粗");
    expect(layoutOf(editor)?.paragraphs.h2.look).toEqual({ fontSizePt: 14, fontWeight: "bold" });
    expect(page.querySelector("[role='switch'][aria-label='加粗']")?.getAttribute("aria-checked")).toBe("true");
  });

  it("takes a type back to the application's own look", () => {
    const editor = fakeEditor({ boxStyles: {}, styles });
    show(editor, "各级标题", [["h2", "标题 2"]]);
    press(row("标题 2"));
    press([...page.querySelectorAll("button")].find(item => item.textContent === "恢复默认")!);
    expect(layoutOf(editor)?.paragraphs.h2).toBeUndefined();
    expect(row("标题 2").textContent).toBe("标题 2");
  });

  it("numbers a class on its own and sets its look part by part", () => {
    const editor = fakeEditor({ boxStyles: {}, styles });
    show(editor, "题目", [["class.3", "练习"]]);
    // The row says how the kind numbers.
    expect(row("练习").textContent).toBe("练习练习1");
    press(row("练习"));
    // What its look is made of, each a row saying what it is now.
    expect(groups()).toEqual([]);
    expect(partRows()).toEqual(["外框无", "题号练习1", "文字", "答案解析同普通题"]);
    // What it prints before its numbers is changed on the paper, where it is read.
    expect(page.querySelector("input[aria-label='题号前缀']")).toBeNull();
    // A row opens its choices on a page of their own, laid out in their groups.
    openPart("外框");
    expect(title()).toBe("练习的外框");
    expect(page.querySelector("[aria-label='预设样式'] .chalklee-box-style-thumb")).not.toBeNull();
    // Its frame: none at first; one picked is copied into the document and drawn around every question of the class.
    const frames = () => [...page.querySelectorAll<HTMLButtonElement>("[aria-label='外框'] .chalklee-box-style-thumb")];
    const inUse = () => frames().find(item => item.getAttribute("aria-pressed") === "true")?.querySelector("small")?.textContent;
    expect(inUse()).toBe("无");
    const firstPreset = frames()[1];
    press(firstPreset);
    const ref = layoutOf(editor)?.categories?.[3]?.boxStyleRef;
    expect(ref).toMatch(/^box\.preset-/);
    expect((editor.state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout).boxStyles[ref!]).toBeDefined();
    expect(inUse()).toBe(firstPreset.title);
    // No number goes on a frame: its title is the question's own, shown as 小标题.
    expect(frames()[1].querySelector(".chalklee-question-frame-label-text")?.textContent).toBe("小标题");
    back();
    expect(partRows()[0]).toBe(`外框${firstPreset.title}`);
    openPart("外框");
    press(frames().find(item => item.textContent === "无")!);
    expect(layoutOf(editor)?.categories?.[3]).toBeUndefined();
    expect((editor.state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout).boxStyles).toEqual({});
    back();
    openPart("题号");
    // 这一类题自己从头数：练习1、练习2。
    expect(page.textContent).toContain("练习1、练习2");
    toggle("用【】括起");
    expect(layoutOf(editor)?.categories?.[3]).toEqual({ brackets: true });
    expect(page.textContent).toContain("【练习1】、【练习2】");
    // Its numbers drawn as one piece: a piece sets them apart, so it takes off the 【】 and its switch.
    const looks = () => [...page.querySelectorAll<HTMLButtonElement>("[role='group'][aria-label='题号样式'] .chalklee-box-style-thumb")];
    expect(looks().map(item => item.title)).toEqual(["文字", "色块", "双色", "斜标", "胶囊", "描边"]);
    press(looks().find(item => item.title === "双色")!);
    expect(layoutOf(editor)?.categories?.[3]).toEqual({ brackets: true, numberLook: "duo" });
    expect(page.textContent).toContain("练习1、练习2");
    expect(page.querySelector("[role='switch'][aria-label='用【】括起']")).toBeNull();
    press(looks().find(item => item.title === "文字")!);
    expect(layoutOf(editor)?.categories?.[3]).toEqual({ brackets: true });
    back();
    // The whole question first; its look is the class's own.
    openPart("文字");
    expect(groups()).toEqual(["整道题", "单独设置"]);
    toggle("加粗");
    expect(layoutOf(editor)?.paragraphs["q.3"]).toEqual({ id: "q.3", name: "练习", look: { fontWeight: "bold" } });
    // 例题 and 练习 are in every document: there is nothing to take off.
    expect([...page.querySelectorAll("button")].some(item => item.textContent?.startsWith("删除"))).toBe(false);
    // Under it the parts drawn as the whole until set apart, each a page of its own; back goes to the words.
    const part = (name: string) => [...page.querySelectorAll("[aria-label='单独设置'] button")].find(item => item.textContent?.startsWith(name))!;
    expect(part("答案").textContent).toBe("答案同整道题");
    press(part("答案"));
    expect(page.querySelector(".inspector-subpage-back")?.textContent).toBe("练习的答案");
    // How answers are labelled is chosen here as well, over the words.
    expect(groups()).toEqual(["答案解析", "文字", "段落", "边框与底色", "分页"]);
    toggle("加粗");
    expect(layoutOf(editor)?.paragraphs["q.3.answer"]?.look).toEqual({ fontWeight: "bold" });
    press(page.querySelector<HTMLButtonElement>(".inspector-subpage-back")!);
    expect(title()).toBe("练习的文字");
    expect(part("答案").textContent).toBe("答案已改");
    back();
    expect(partRows()[2]).toBe("文字已改");
    // 答案 and 解析 are reached from 答案解析 as well, the same pages, and go back to it.
    openPart("答案解析");
    const worded = () => [...page.querySelectorAll<HTMLButtonElement>("[aria-label='文字和段落'] button")];
    expect(worded().map(item => item.textContent)).toEqual(["答案已改", "解析同整道题"]);
    press(worded()[1]);
    expect(title()).toBe("练习的解析");
    expect(groups()).toEqual(["答案解析", "文字", "段落", "边框与底色", "分页"]);
    back();
    expect(title()).toBe("练习的答案解析");
    back();
    toggle("每道另起一页");
    expect(layoutOf(editor)?.paragraphs["q.3"]?.look).toEqual({ fontWeight: "bold", pageBreakBefore: true });
    // Taking the words off leaves that as it is.
    openPart("文字");
    press([...page.querySelectorAll("button")].find(item => item.textContent === "恢复默认")!);
    expect(layoutOf(editor)?.paragraphs["q.3"]?.look).toEqual({ pageBreakBefore: true });
  });

  it("draws every 普通题 in a frame of its own when one is picked, its number staying before the stem", () => {
    const editor = fakeEditor({ boxStyles: {}, styles });
    show(editor, "题目", [["class.1", "普通题"]]);
    press(row("普通题"));
    openPart("外框");
    // No number goes on its frame: the thumbnails show the question's own title.
    const firstPreset = [...page.querySelectorAll<HTMLButtonElement>("[aria-label='外框'] .chalklee-box-style-thumb")][1];
    expect(firstPreset.querySelector(".chalklee-question-frame-label-text")?.textContent).toBe("小标题");
    press(firstPreset);
    const ref = layoutOf(editor)?.categories?.[1]?.boxStyleRef;
    expect(ref).toMatch(/^box\.preset-/);
    expect(layoutOf(editor)?.categories?.[1]).toEqual({ boxStyleRef: ref });
    expect((editor.state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout).boxStyles[ref!]).toBeDefined();
  });

  it("takes off a kind added after 练习, its numbering and looks with it", () => {
    const editor = fakeEditor({ boxStyles: {}, styles: { ...styles, categories: { 4: { label: "变式" } } } });
    show(editor, "题目", [["class.4", "变式"]]);
    expect(row("变式").textContent).toBe("变式变式1");
    press(row("变式"));
    press([...page.querySelectorAll("button")].find(item => item.textContent === "删除变式")!);
    expect(layoutOf(editor)?.categories).toBeUndefined();
  });
});
