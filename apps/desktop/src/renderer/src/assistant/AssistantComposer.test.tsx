import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { parseHTML } from "linkedom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AssistantAttachmentRef, AssistantSendRequest, AssistantUiContext } from "../../../shared/agent/assistant";
import { writeWorkspaceEntryDrag } from "../workspace/drag";
import type { SkillPackages } from "../../../shared/skills";
import { AssistantPanel, type AssistantPanelRequest } from "./AssistantPanel";

vi.mock("mathlive", () => ({ convertLatexToMarkup: (latex: string) => latex }));

const send = vi.fn(async (_request: AssistantSendRequest) => ({ conversationId: "chat" }));
const doc = { path: "/w/试卷.chalklee", name: "试卷.chalklee", kind: "chalklee" as const, dirty: false };
const base: AssistantUiContext = { workspaceRoot: "/w", place: "documents", activeDocument: doc, selectedQuestion: null, openDocuments: [doc], basketCount: 0 };
const question = (id: string) => ({ selectedQuestion: { id, label: id } });
const words = { id: 1, text: "找相似题", draft: true };
const selection = "不附带选中的题目", content = "不附带选中的内容", current = "不附带当前文档";

let root: Root, paper: HTMLElement;
beforeEach(() => {
  const { window, document } = parseHTML("<html><body><div id='root'></div><article></article></body></html>");
  const assistant = { list: async () => [], status: async () => ({ configured: true }), send, onEvent: () => () => {} };
  Object.assign(window, { chalkLee: { assistant }, requestAnimationFrame: () => 1, cancelAnimationFrame: () => {} });
  window.HTMLElement.prototype.scrollIntoView = () => {};
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", document);
  vi.stubGlobal("Node", window.Node);
  vi.stubGlobal("CustomEvent", window.CustomEvent);
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  paper = document.querySelector("article")!;
  root = createRoot(document.getElementById("root")!);
  send.mockClear();
});
afterEach(() => { act(() => root.unmount()); vi.unstubAllGlobals(); });

async function show(extra: Partial<AssistantUiContext>, request?: AssistantPanelRequest, skillFolders?: string[], skillPackages?: SkillPackages) {
  await act(async () => root.render(<AssistantPanel active workspaceRoot="/w" skillFolders={skillFolders} skillPackages={skillPackages} paper={paper} context={{ ...base, ...extra }}
    request={request} focusRequest={0} settingsRevision={0} onOpenDocument={vi.fn()} onOpenSettings={vi.fn()} onShowSearch={vi.fn()}
    describeSelection={() => ({ page: 1, box: null, range: true, blocks: [] })} />));
}
const button = (label: string) => document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
const click = (label: string) => act(() => { button(label)!.click(); });
function drop(entries: AssistantAttachmentRef[]) {
  const data = new Map<string, string>();
  const dataTransfer = {
    get types(): readonly string[] { return [...data.keys()]; },
    setData: (key: string, value: string) => { data.set(key, value); },
    getData: (key: string) => data.get(key) ?? ""
  } as DataTransfer;
  writeWorkspaceEntryDrag(dataTransfer, entries);
  const event = Object.assign(new window.Event("drop", { bubbles: true, cancelable: true }), { dataTransfer });
  act(() => { document.querySelector("textarea")!.dispatchEvent(event); });
}

describe("ChalkLee AI tab menu", () => {
  const tabs = () => Array.from(document.querySelectorAll('[role="tab"]'), tab => tab.textContent);
  function openMenu(index: number) {
    const tab = document.querySelectorAll('[role="tab"]')[index];
    act(() => { tab.dispatchEvent(new window.Event("contextmenu", { bubbles: true, cancelable: true })); });
  }
  function choose(label: string) {
    const items = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'));
    act(() => { items.find(item => item.textContent === label)!.click(); });
  }

  it("returns to a fresh tab and keeps a running conversation in history", async () => {
    await show({}, words);
    click("发送");
    click("新对话");
    openMenu(0);
    expect(document.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toBe("新对话");
    choose("关闭全部标签页");
    expect(tabs()).toEqual(["新对话"]);
    expect(document.querySelector('[role="menu"]')).toBeNull();
    click("历史对话");
    const conversation = document.querySelector<HTMLButtonElement>('[role="menuitem"]')!;
    expect(conversation.textContent).toBe(words.text);
    act(() => { conversation.click(); });
    expect(button("停止")).toBeTruthy();
  });

  it("keeps unsent attachments on cancel and clears them only after confirmation", async () => {
    const confirm = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true);
    vi.stubGlobal("confirm", confirm);
    await show({}, words);
    click("发送");
    click("新对话");
    drop([{ path: "/w/讲义.pdf", name: "讲义.pdf", kind: "pdf" }]);
    openMenu(0);
    choose("关闭全部标签页");
    expect(tabs()).toEqual([words.text, "新对话"]);
    expect(button("不附带讲义.pdf")).toBeTruthy();
    openMenu(1);
    choose("关闭全部标签页");
    expect(tabs()).toEqual(["新对话"]);
    expect(button("不附带讲义.pdf")).toBeNull();
  });

  it("keeps the right-clicked tab and its draft when closing the others", async () => {
    await show({}, words);
    await show({}, { id: 2, text: "核对答案" });
    expect(tabs()).toHaveLength(2);
    openMenu(0);
    choose("关闭其他标签页");
    expect(tabs()).toHaveLength(1);
    expect(document.querySelector("textarea")!.value).toBe(words.text);
    expect(button("停止")).toBeNull();
  });
});

describe("ChalkLee AI message attachments", () => {
  const skill = { path: "/w/技能/堂练.chalklee", name: "堂练.chalklee", kind: "chalklee" as const };
  const useSkill = { id: 2, text: "", attachSkill: skill };
  const removeSkill = "不使用技能《堂练》";

  it("adds a skill to the current draft once from the menu or a drop and removes it after sending", async () => {
    await show({}, words);
    await show({}, useSkill);
    expect(send).not.toHaveBeenCalled();
    expect(button(current)).toBeTruthy();
    click(removeSkill);
    expect(button(removeSkill)).toBeNull();
    drop([skill, skill]);
    await show({}, { ...useSkill, id: 3 });
    click("发送");
    expect(send.mock.calls[0][0]).toMatchObject({ text: words.text, context: { activeDocument: doc, attachedFiles: [{ ...skill, skill: "堂练" }] } });
    expect(button(removeSkill)).toBeNull();
  });

  it("distinguishes an open skill from its instructions and treats example documents as attachments", async () => {
    await show({ activeDocument: { ...skill, dirty: true } }, words, ["技能/讲义"]);
    expect(button(current)).toBeTruthy();
    drop([skill, { path: "/w/技能/讲义/SKILL.md", name: "SKILL.md", kind: "md" }, { path: "/w/技能/讲义/示例.md", name: "示例.md", kind: "md" }]);
    expect(button(current)).toBeNull();
    expect(button("不使用技能《讲义》")).toBeTruthy();
    expect(button("不附带示例.md")).toBeTruthy();
    click(removeSkill);
    expect(button(current)).toBeTruthy();
  });

  it("attaches the entry point once when both a skill folder and its SKILL.md are dropped", async () => {
    const folder = "技能/homework-practice", path = "/w/" + folder + "/SKILL.md";
    const file = { path, name: "SKILL.md", kind: "md" as const };
    await show({}, words, [folder], new Map([[folder, { path, id: path, fileId: path, name: file.name,
      extension: "md", kind: "file", status: "unparsed", size: 100, modifiedAt: 1,
      skill: { displayName: "出课后练习", description: "按讲义出题" } }]]));
    drop([{ path: "/w/" + folder, name: "homework-practice", kind: "directory" }, file]);
    expect(button("不使用技能《出课后练习》")).toBeTruthy();
    click("发送");
    expect(send.mock.calls[0][0].context.attachedFiles).toEqual([{ ...file, skill: "出课后练习" }]);
  });

  it("restores the draft when a selected skill cannot be read", async () => {
    await show({}, words);
    await show({}, useSkill);
    send.mockRejectedValueOnce(new Error("未能读取技能"));
    await act(async () => { button("发送")!.click(); });
    expect(button(removeSkill)).toBeTruthy();
    expect(document.querySelector("textarea")!.value).toBe(words.text);
    expect(document.querySelector('[role="alert"]')?.textContent).toContain("未能读取技能");
  });

  it("hides only the current selection and restores it on return or after sending", async () => {
    await show(question("1"), words);
    click(selection);
    await show(question("1"));
    expect(button(selection)).toBeNull();
    await show(question("2"));
    expect(button(selection)).toBeTruthy();
    await show(question("1"));
    click(selection);
    click("发送");
    expect(send.mock.calls[0][0].context).toMatchObject({ selectedQuestion: null, selection: null });
    expect(button(selection)).toBeTruthy();
  });

  it("recognizes another press on the same question and a new text selection", async () => {
    await show(question("1"));
    click(selection);
    act(() => { paper.dispatchEvent(Object.assign(new window.Event("pointerup"), { button: 0 })); });
    expect(button(selection)).toBeTruthy();
    await show({ pointedAt: { kind: "text" } });
    click(content);
    await show({});
    await show({ pointedAt: { kind: "text" } });
    expect(button(content)).toBeTruthy();
  });

  it("restores a document and its box when returning to them", async () => {
    const pointedAt = { kind: "box" as const, id: "b", label: "提示" };
    await show({ pointedAt });
    click(content);
    click(current);
    await show({ activeDocument: { ...doc, path: "/w/讲义.chalklee" } });
    await show({ pointedAt });
    expect(button(current)).toBeTruthy();
    expect(button(content)).toBeTruthy();
  });

  it("keeps removals local to the tab while tracking changes to the shared selection", async () => {
    await show(question("1"), words);
    click("发送");
    click(selection);
    click("新对话");
    expect(button(selection)).toBeTruthy();
    const switchTo = (index: number) => act(() => { document.querySelectorAll<HTMLButtonElement>('[role="tab"]')[index].click(); });
    switchTo(0);
    expect(button(selection)).toBeNull();
    switchTo(1);
    await show(question("2"));
    await show(question("1"));
    switchTo(0);
    expect(button(selection)).toBeTruthy();
  });

  it("reattaches the selected library question and conditions when selected again", async () => {
    const library = (conditions: string[], id: string): Partial<AssistantUiContext> => ({
      place: "library", activeDocument: null, questionLibrary: { conditions, total: 2,
        selected: { path: doc.path, questionId: id, number: id, document: "试卷" } }
    });
    await show(library([], "1"));
    click(selection);
    await show(library([], "2"));
    await show(library([], "1"));
    expect(button(selection)).toBeTruthy();
    click("不附带题库条件");
    await show(library(["数学"], "1"));
    await show(library([], "1"));
    expect(button("不附带题库条件")).toBeTruthy();
  });

  it("retains a removed group in an empty draft until the checks change", async () => {
    const picks = { pickedQuestions: [{ path: doc.path, document: "试卷", questionId: "1", label: "1" }] };
    await show(picks);
    click("不附带勾选的题目");
    expect(button("不附带勾选的题目")).toBeNull();
    await show({});
    await show(picks);
    expect(button("不附带勾选的题目")).toBeTruthy();
  });

  it("sends a folder once after removing and reattaching it, honoring the chips on a suggestion", async () => {
    const folder = { path: "/w/练习.pdf", name: "练习.pdf", kind: "directory" as const };
    await show(question("1"));
    drop([folder]);
    click("不附带练习.pdf");
    expect(button("不附带练习.pdf")).toBeNull();
    drop([folder, { ...folder, path: "/outside/练习.pdf" }]);
    drop([folder]);
    click(selection);
    act(() => { document.querySelector<HTMLButtonElement>(".assistant-suggestions button")!.click(); });
    expect(send.mock.calls[0][0].context).toMatchObject({ selectedQuestion: null, attachedFiles: [folder] });
    expect(button("不附带练习.pdf")).toBeNull();
    expect(button(selection)).toBeTruthy();
  });
});
