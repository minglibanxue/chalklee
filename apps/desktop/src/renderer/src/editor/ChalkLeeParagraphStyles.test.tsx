import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { parseHTML } from "linkedom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { EditorState, TextSelection, type Transaction } from "@tiptap/pm/state";
import { CHALKLEE_STANDARD_APPEARANCE, type ChalkLeeQuestionNumbering, type ChalkLeeStyleTable } from "@chalklee/format";
import { ChalkLeeDocumentNode, ChalkLeeHeadingNode, ChalkLeeParagraphNode } from "./extensions/nodes";
import { chalkLeeStructuralExtensions } from "./extensions/questionNodes";
import { ChalkLeeStyleRows } from "./ChalkLeeParagraphStyles";
import { ChalkLeeDocumentStyles } from "./ChalkLeeDocumentStyles";
import { ChalkLeeInspectorContext } from "./inspectorContext";
import { ChalkLeeTypesetHostProvider, useChalkLeeTypesetHost } from "./InspectorSubpage";
import { ChalkLeeStyleAskBar } from "./ChalkLeeBoxProperties";
import { chalkLeePaperElements } from "./paperElements";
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
  vi.stubGlobal("CustomEvent", window.CustomEvent);
  // Linkedom has no top layer. Only the menu itself needs the popover check on close.
  const prototype = window.HTMLElement.prototype;
  prototype.showPopover = function () {
    const matches = this.matches.bind(this);
    this.matches = selector => selector !== ":popover-open" && matches(selector);
  };
  container = document.getElementById("root")!;
  page = document.getElementById("page")!;
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  Reflect.deleteProperty(window.HTMLElement.prototype, "showPopover");
  vi.unstubAllGlobals();
});

const layoutOf = (editor: ReturnType<typeof fakeEditor>) => (editor.state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout).styles;
const rows = () => [...container.querySelectorAll<HTMLButtonElement>(".chalklee-property-link")];
const row = (label: string) => rows().find(item => item.textContent?.startsWith(label))!;
const press = (element: Element) => act(() => { (element as HTMLElement).click(); });
const toggle = (label: string) => press([...page.querySelectorAll<HTMLButtonElement>("[role='switch']")].find(item => item.getAttribute("aria-label") === label)!);
const formatButton = (label: string, parent: Element = page) => parent.querySelector<HTMLButtonElement>('button[aria-pressed][title="' + label + '"]')!;
const parts = () => [...page.querySelectorAll<HTMLButtonElement>(".chalklee-part-tabs > button")];
const partTabs = () => parts().map(item => item.textContent);
const openPart = (name: string) => press(parts().find(item => item.textContent === name || item.title.startsWith(name))!);
const wordScope = () => page.querySelector<HTMLButtonElement>('[role="combobox"][aria-label="文字范围"]')!;
const selectScope = (name: string) => {
  press(wordScope());
  const options = [...page.querySelectorAll("[role=option]")];
  expect(options.map(option => option.querySelector("span")?.textContent)).toEqual(["整道题", "题干", "选项", "答案", "解析"]);
  press(options.find(option => option.querySelector("span")?.textContent === name)!);
};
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
    const printed = { elements: chalkLeePaperElements(layout), open: vi.fn(), toggle: vi.fn() };
    const { body, page: paper } = CHALKLEE_STANDARD_APPEARANCE;
    editor.view.dispatch(editor.state.tr.setDocAttribute("runtimePage", { ...paper, columnCount: 2 }));
    const hosts = { selection: null, document: page as HTMLDivElement, library: null } as never;
    act(() => root.render(<ChalkLeeInspectorContext.Provider value={{ host: null, setHost: () => undefined, subpageHosts: hosts } as never}>
      <ChalkLeeDocumentStyles editor={editor as never} design={undefined} layout={layout} body={body} documentBody={body}
        typesetHome printed={printed} defaultFonts={[]} onBodyChange={vi.fn()} open={null} onOpenChange={vi.fn()} onHeadingPreview={vi.fn()}
        onNumberingPreview={vi.fn()} onTablePreview={vi.fn()} onNotice={vi.fn()} />
    </ChalkLeeInspectorContext.Provider>));
    const whole = container.querySelector('[aria-label="全文"]')!;
    expect(whole.contains(row("正文"))).toBe(true);
    expect(whole.contains(row("表格"))).toBe(true);
    expect(row("表格").textContent).toContain("暂无");
    expect(row("小题")).toBeDefined();
    expect(row("答案解析标签")).toBeUndefined();
    press(row("作答括号与留白"));
    expect(container.querySelector('[aria-label="自动留白"]')).not.toBeNull();
    press(row("答案与解析"));
    expect(row("答案解析标签")).toBeDefined();
    expect(row("出处与难度").querySelector("small")?.textContent).toBe("出处");
    press(row("出处与难度"));
    press(container.querySelector('[aria-label="显示题目难度"]')!);
    expect(printed.toggle).toHaveBeenCalledWith("difficulty", true);
    press(row("大标题"));
    toggle("横跨两栏");
    expect(editor.state.doc.attrs.runtimePage.titleAcrossColumns).toBe(true);
  });

  it("keeps a late heading choice visible after collapsing the grid", () => {
    const editor = fakeEditor({ boxStyles: {}, styles });
    show(editor, "各级标题", [["h2", "标题 1"]]);
    press(row("标题 1"));
    const tiles = () => [...page.querySelectorAll<HTMLButtonElement>(".chalklee-box-style-thumb")];
    const expand = () => press(page.querySelector(".chalklee-look-choices-toggle")!);
    expect(tiles()).toHaveLength(6);
    expand();
    expect(tiles().length).toBeGreaterThan(6);
    const last = tiles().at(-1)!;
    press(last);
    expand();
    expect(tiles()).toHaveLength(6);
    expect(tiles().find(tile => tile.getAttribute("aria-pressed") === "true")?.title).toBe(last.title);
  });

  it("lists the types, saying which the document has changed", () => {
    show(fakeEditor({ boxStyles: {}, styles }), "各级标题", [["h1", "标题 1"], ["h2", "标题 2"]]);
    expect(rows().map(item => item.textContent)).toEqual(["标题 1", "标题 2已改"]);
  });

  it.each(["automatic", "typed"])("shows the %s heading number's own ink apart from the title", mode => {
    const auto = mode === "automatic";
    const editor = fakeEditor({ boxStyles: {}, headingNumbering: auto ? { style: "chinese", fromLevel: 2 } : undefined },
      heading("h", 2, auto ? "知识梳理" : "一、知识梳理"));
    const dom = document.createElement("main");
    dom.innerHTML = `<h2 data-pstyle="h2"><span class="chalklee-heading-text">${auto ? "" : '<span class="chalklee-heading-number">一</span>'}知识梳理</span></h2>`;
    Object.assign(editor.view, { dom });
    vi.stubGlobal("HTMLElement", window.HTMLElement);
    vi.stubGlobal("requestAnimationFrame", (run: FrameRequestCallback) => { run(0); return 1; });
    vi.stubGlobal("getComputedStyle", (element: HTMLElement, pseudo?: string) => ({
      fontFamily: "serif", fontSize: "20px", lineHeight: "30px", textDecorationLine: "none",
      color: element.matches(".chalklee-heading-number") || (auto && pseudo === "::before") ? "white" : "green"
    }));
    show(editor, "标题", [["h2", "标题 1"]]);
    press(row("标题 1"));
    const number = [...page.querySelectorAll<HTMLButtonElement>("button")].find(item => item.textContent?.startsWith("标题编号"))!;
    press(number);
    const inks = [...page.querySelectorAll<HTMLElement>('[aria-label="字色"]')].map(swatch => swatch.style.getPropertyValue("--chalklee-swatch"));
    expect(inks).toEqual(["green", "white"]);
    expect(number.textContent).toContain("随样式");
    press(formatButton("加粗"));
    const section = number.closest("section")!;
    press(formatButton("斜体", section));
    expect(layoutOf(editor)?.paragraphs.h2.look).toMatchObject({ fontWeight: "bold", number: { italic: true } });
    press(number);
    expect(number.textContent).toContain("已自定义");
    press(number);
    press([...section.querySelectorAll("button")].find(button => button.textContent === "恢复默认")!);
    expect(layoutOf(editor)?.paragraphs.h2.look).toEqual({ fontWeight: "bold" });
    press(number);
    expect(page.querySelectorAll('[aria-label="字色"]')).toHaveLength(1);
  });

  it("restores the template's subquestion frame and spacing independently, keeping the paper's numbering", () => {
    const { body } = CHALKLEE_STANDARD_APPEARANCE;
    const hosts = { selection: null, document: page as HTMLDivElement };
    const follow = (label: string) => {
      press(page.querySelector(`[role="combobox"][aria-label="${label}"]`)!);
      press([...page.querySelectorAll("[role=option]")].find(option => option.textContent === "跟随模板")!);
    };
    const check = (initial: ChalkLeeQuestionNumbering, template: ChalkLeeQuestionNumbering) => {
      const own = { subStyle: "circle", subColor: "#113264", subIndent: true } as const;
      const editor = fakeEditor({ boxStyles: {}, questionNumbering: { ...own, ...initial } });
      const layout = () => editor.state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout;
      act(() => root.render(<ChalkLeeInspectorContext.Provider value={{ subpageHosts: hosts } as never}>
        <ChalkLeeDocumentStyles editor={editor as never} design={undefined} layout={layout()} body={body} documentBody={body}
          template={{ name: "练习卷", questionNumbering: template }} defaultFonts={[]} onBodyChange={vi.fn()}
          open="subNumbers" onOpenChange={vi.fn()} onHeadingPreview={vi.fn()} onNumberingPreview={vi.fn()} onTablePreview={vi.fn()} onNotice={vi.fn()} />
      </ChalkLeeInspectorContext.Provider>));
      follow("小题外框");
      expect(layout().questionNumbering).toEqual({ ...own, subFrame: template.subFrame, subGapPt: initial.subGapPt });
      follow("小题间距");
      expect(layout().questionNumbering).toEqual({ ...own, subFrame: template.subFrame, subGapPt: template.subGapPt });
    };
    check({ subFrame: "line", subGapPt: 3 }, { subFrame: "tint", subGapPt: 18, subStyle: "dot" });
    check({}, { subFrame: "none", subGapPt: 0 });
    check({ subFrame: "tint", subGapPt: 9 }, {});
  });

  it("says which types the document has none of, and still opens them", () => {
    show(fakeEditor({ boxStyles: {}, styles }), "各级标题", [["h2", "标题 2"], ["h3", "标题 3", true]]);
    expect(rows().map(item => item.textContent)).toEqual(["标题 2已改", "标题 3暂无"]);
    press(row("标题 3"));
    expect(groups()).toContain("标题文字");
  });

  it("folds unused kinds behind one toggle in typesetting mode and reveals breadcrumbs plus pinned AI scope in nested subpages", () => {
    const editor = fakeEditor({ boxStyles: {}, styles });
    const askAssistant = vi.fn();
    const hosts = { selection: null, document: page as HTMLDivElement, library: null } as never;
    function PinnedFooterProbe() {
      const host = useChalkLeeTypesetHost();
      const active = host?.activeAsk;
      return <div data-testid="pinned-ask">
        <ChalkLeeStyleAskBar scope={active?.scope ?? "整份文档"} onAsk={active?.onAsk ?? askAssistant} />
      </div>;
    }
    act(() => root.render(
      <ChalkLeeTypesetHostProvider pinnedAsk activeLayPage="styles" rootLabel="样式">
        <ChalkLeeInspectorContext.Provider value={{ host: null, setHost: () => undefined, subpageHosts: hosts, askAssistant } as never}>
          <ChalkLeeStyleRows editor={editor as never} body={CHALKLEE_STANDARD_APPEARANCE.body} title="题目" foldNone
            items={[{ key: "class.3", name: "练习" }, { key: "class.2", name: "例题", none: true }]} />
          <PinnedFooterProbe />
        </ChalkLeeInspectorContext.Provider>
      </ChalkLeeTypesetHostProvider>
    ));
    // Unused kind is folded by default and expands on click.
    expect(rows().map(item => item.textContent)).toEqual(["练习练习1", "未用到的 1 项"]);
    press(row("未用到的 1 项"));
    expect(rows().map(item => item.textContent)).toEqual(["练习练习1", "例题暂无", "收起未用到的项"]);
    // Opening a kind stays strictly 2 levels deep: switching inline tabs updates the pinned AI scope without pushing another drawer.
    press(row("练习"));
    expect(page.querySelector(".chalklee-box-style-ask")).toBeNull();
    expect(container.querySelector(".chalklee-ask-scope")?.textContent).toBe("全部练习");
    openPart("外框");
    expect(page.querySelectorAll(".inspector-subpage")).toHaveLength(1);
    expect(title()).toBe("练习");
    expect(container.querySelector(".chalklee-ask-scope")?.textContent).toBe("练习的外框");
    openPart("整体");
    expect(container.querySelector(".chalklee-ask-scope")?.textContent).toBe("全部练习");
    // Switching activeLayPage to 版面 hides 样式's subpage in place and updates the pinned AI bar; returning restores it intact.
    act(() => root.render(
      <ChalkLeeTypesetHostProvider pinnedAsk activeLayPage="page" rootLabel="版面">
        <ChalkLeeInspectorContext.Provider value={{ host: null, setHost: () => undefined, subpageHosts: hosts, askAssistant } as never}>
          <ChalkLeeStyleRows editor={editor as never} body={CHALKLEE_STANDARD_APPEARANCE.body} title="题目" foldNone
            items={[{ key: "class.3", name: "练习" }, { key: "class.2", name: "例题", none: true }]} />
          <PinnedFooterProbe />
        </ChalkLeeInspectorContext.Provider>
      </ChalkLeeTypesetHostProvider>
    ));
    expect(page.querySelector(".inspector-subpage")?.hasAttribute("hidden")).toBe(true);
    expect(container.querySelector(".chalklee-ask-scope")?.textContent).toBe("整份文档");
    act(() => root.render(
      <ChalkLeeTypesetHostProvider pinnedAsk activeLayPage="styles" rootLabel="样式">
        <ChalkLeeInspectorContext.Provider value={{ host: null, setHost: () => undefined, subpageHosts: hosts, askAssistant } as never}>
          <ChalkLeeStyleRows editor={editor as never} body={CHALKLEE_STANDARD_APPEARANCE.body} title="题目" foldNone
            items={[{ key: "class.3", name: "练习" }, { key: "class.2", name: "例题", none: true }]} />
          <PinnedFooterProbe />
        </ChalkLeeInspectorContext.Provider>
      </ChalkLeeTypesetHostProvider>
    ));
    expect(page.querySelector(".inspector-subpage")?.hasAttribute("hidden")).toBe(false);
    expect(title()).toBe("练习");
    expect(container.querySelector(".chalklee-ask-scope")?.textContent).toBe("全部练习");
  });

  it("opens a type on a page of its own, and writes a field where the style keeps it", () => {
    const editor = fakeEditor({ boxStyles: {}, styles });
    show(editor, "各级标题", [["h2", "标题 2"]]);
    press(row("标题 2"));
    // A heading level also takes a look of its own, as the whole set does: its looks first, then the settings.
    expect(groups()).toEqual(["样式", "标题文字", "段落", "边框与底色", "分页"]);
    press(formatButton("加粗"));
    expect(layoutOf(editor)?.paragraphs.h2.look).toEqual({ fontSizePt: 14, fontWeight: "bold" });
    expect(formatButton("加粗").getAttribute("aria-pressed")).toBe("true");
  });

  it("takes a type back to the application's own look", () => {
    const editor = fakeEditor({ boxStyles: {}, styles });
    show(editor, "各级标题", [["h2", "标题 2"]]);
    press(row("标题 2"));
    press([...page.querySelectorAll("button")].find(item => item.textContent === "恢复默认")!);
    expect(layoutOf(editor)?.paragraphs.h2).toBeUndefined();
    expect(row("标题 2").textContent).toBe("标题 2");
  });

  it("numbers a class on its own and sets its look part by part in one flat 2-level page", () => {
    const editor = fakeEditor({ boxStyles: {}, styles });
    show(editor, "题目", [["class.3", "练习"]]);
    // The row says how the kind numbers.
    expect(row("练习").textContent).toBe("练习练习1");
    press(row("练习"));
    // All parts are switched in-place on the 练习 page (max 2 levels deep, no 3rd/4th drawer).
    expect(partTabs()).toEqual(["整体", "外框", "题号", "文字", "答案与解析"]);
    // What it prints before its numbers is changed on the paper, where it is read.
    expect(page.querySelector("input[aria-label='题号前缀']")).toBeNull();
    // 外框 opens in-place on the same subpage.
    openPart("外框");
    expect(page.querySelectorAll(".inspector-subpage")).toHaveLength(1);
    const expand = page.querySelector<HTMLButtonElement>(".chalklee-look-choices-toggle")!;
    expect(expand.textContent).toBe("全部");
    expect(page.querySelectorAll("[aria-label='外框'] .chalklee-box-style-thumb")).toHaveLength(6);
    press(expand);
    expect(page.querySelector("[aria-label='预设样式'] .chalklee-box-style-thumb")).not.toBeNull();
    press(expand);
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
    expect(parts()[1].title).toBe(`外框：${firstPreset.title}`);
    press(frames().find(item => item.textContent === "无")!);
    expect(layoutOf(editor)?.categories?.[3]).toBeUndefined();
    expect((editor.state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout).boxStyles).toEqual({});
    // Switch directly to 题号 in one click without backing out.
    openPart("题号");
    // 这一类题自己从头数：练习1、练习2。
    expect(page.textContent).toContain("练习1、练习2");
    toggle("用【】括起");
    expect(layoutOf(editor)?.categories?.[3]).toEqual({ brackets: true });
    expect(page.textContent).toContain("【练习1】、【练习2】");
    // Its numbers drawn as one piece: a piece sets them apart, so it takes off the 【】 and its switch.
    const looks = () => [...page.querySelectorAll<HTMLButtonElement>("[role='group'][aria-label='题号样式'] .chalklee-box-style-thumb")];
    expect(page.querySelector(".chalklee-look-choices-toggle")).toBeNull();
    expect(looks().map(item => item.title)).toEqual(["文字", "色块", "双色", "斜标", "胶囊", "描边"]);
    press(looks().find(item => item.title === "双色")!);
    expect(layoutOf(editor)?.categories?.[3]).toEqual({ brackets: true, numberLook: "duo" });
    expect(page.textContent).toContain("练习1、练习2");
    expect(page.querySelector("[role='switch'][aria-label='用【】括起']")).toBeNull();
    press(looks().find(item => item.title === "文字")!);
    expect(layoutOf(editor)?.categories?.[3]).toEqual({ brackets: true });
    openPart("文字");
    expect(wordScope().textContent).toBe("整道题");
    press(formatButton("加粗"));
    expect(layoutOf(editor)?.paragraphs["q.3"]).toEqual({ id: "q.3", name: "练习", look: { fontWeight: "bold" } });
    // 例题 and 练习 are in every document: there is nothing to take off.
    expect([...page.querySelectorAll("button")].some(item => item.textContent?.startsWith("删除"))).toBe(false);
    selectScope("答案");
    expect(page.querySelectorAll(".inspector-subpage")).toHaveLength(1);
    expect(groups()).toEqual(["答案文字", "段落", "边框与底色", "分页"]);
    press(formatButton("加粗"));
    expect(layoutOf(editor)?.paragraphs["q.3.answer"]?.look).toEqual({ fontWeight: "bold" });
    // 答案 and 解析 are also reachable from 答案与解析 tab's 文字和段落 links, jumping inline to 文字 → 解析.
    openPart("答案与解析");
    const worded = () => [...page.querySelectorAll<HTMLButtonElement>("[aria-label='文字和段落'] button")];
    expect(worded().map(item => item.textContent)).toEqual(["答案已改", "解析同整道题"]);
    press(worded()[1]);
    expect(page.querySelectorAll(".inspector-subpage")).toHaveLength(1);
    expect(wordScope().textContent).toBe("解析");
    expect(groups()).toEqual(["解析文字", "段落", "边框与底色", "分页"]);
    // Back to 整体 tab in one click for 每道另起一页.
    openPart("整体");
    toggle("每道另起一页");
    expect(layoutOf(editor)?.paragraphs["q.3"]?.look).toEqual({ fontWeight: "bold", pageBreakBefore: true });
    // Taking the words off leaves that as it is.
    openPart("文字");
    selectScope("整道题");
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
