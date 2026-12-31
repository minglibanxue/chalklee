import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { parseHTML } from "linkedom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Editor } from "@tiptap/core";
import { history, undo } from "@tiptap/pm/history";
import { Schema } from "@tiptap/pm/model";
import { EditorState, type Transaction } from "@tiptap/pm/state";
import type { LastQuestionCopy, ReplacementQuestion } from "../../../shared/questionBank/search";
import { insertContentsAt } from "../editor/blockInsertion";
import { registerWorkspaceEditor } from "../workspace/editorSessions";
import { useQuestionReplacement } from "./useQuestionReplacement";

const path = "/work/试卷.chalklee";
const schema = new Schema({ nodes: { doc: { content: "question+" }, question: { content: "text*" }, text: {} } });
const original = schema.node("doc", null, [schema.node("question", null, [schema.text("原题")])]);
let root: Root, unregister: () => void;

beforeEach(() => {
  const { window, document } = parseHTML("<html><body><div id='root'></div></body></html>");
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", document);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot(document.getElementById("root")!);
});
afterEach(() => { act(() => root.unmount()); unregister(); vi.unstubAllGlobals(); });

async function start(last: LastQuestionCopy | ((question: ReplacementQuestion) => LastQuestionCopy) = true, saveFailure = false, group = false) {
  let state = EditorState.create({ doc: original, plugins: [history()] });
  const dispatch = (tr: Transaction) => { state = state.apply(tr); };
  const editor = { schema, get state() { return state; }, view: { dispatch, focus() {} } } as Editor;
  const events: string[] = [];
  const keep = vi.fn(async () => { events.push("收录"); return { kept: 1 }; });
  Object.assign(window, { chalkLee: {
    isLastQuestionCopy: async (question: ReplacementQuestion) => typeof last === "function" ? last(question) : last,
    keepReplacedQuestion: keep
  } });
  unregister = registerWorkspaceEditor(path, async save => {
    if (saveFailure) throw new Error("试卷保存失败");
    if (save) events.push("保存");
    return () => {};
  });
  const controller = {
    questionToReplace: () => ({ label: "第 3 题", question: { path, relativePath: "试卷.chalklee", questionId: "old", faceKey: "原题", figures: [], group, copiedFrom: null }, current: () => state.doc === original, savedAt: () => 42 }),
    insertQuestions: () => {
      events.push("替换");
      insertContentsAt(editor, 0, [{ type: "question", content: [{ type: "text", text: "新题" }] }], 0, "node", original.content.size);
      return { inserted: 1, appended: false, questionIds: ["new"] };
    }
  };
  let replace!: ReturnType<typeof useQuestionReplacement>["replaceQuestions"];
  function Paper({ file }: { file: string }) {
    const actions = useQuestionReplacement(file, null);
    replace = actions.replaceQuestions;
    return actions.dialog;
  }
  act(() => root.render(<Paper file={path} />));
  let result!: Promise<unknown>;
  await act(async () => { result = replace(path, controller, "old", []).catch(error => error); });
  const choose = async (label: string) => {
    const button = [...document.querySelectorAll("footer button")].find(item => item.textContent === label) as HTMLButtonElement;
    await act(async () => { button.click(); });
  };
  return { events, result, choose, keep, text: () => state.doc.textContent, undo: () => undo(state, dispatch),
    switchFile: () => act(() => root.render(<Paper file="/work/另一卷.chalklee" />)) };
}

describe("replacing the last copy", () => {
  it.each(["改题", "删题", "无法读取", "仍有同题"])("checks the other paper without saving it: %s", async change => {
    const other = "/work/另一卷.chalklee";
    const prepare = vi.fn(async () => () => {});
    const close = registerWorkspaceEditor(other, prepare, () => true, id => {
      if (change === "无法读取") throw new Error("卷面未就绪");
      if (change === "删题") return undefined;
      return change === "仍有同题" && id === "two" ? "原题" : "改过的题";
    });
    try {
      const paper = await start(question => question.openPaths?.includes(other)
        ? { openCopies: ["one", "two"].map(questionId => ({ path: other, questionId })) } : false);
      if (change === "仍有同题") {
        expect(document.querySelector('[role="dialog"]')).toBeNull();
        expect(paper.events).toEqual(["替换"]);
      } else {
        expect(document.querySelector('[role="dialog"]')?.textContent).toContain("可能找不到");
        expect(paper.text()).toBe("原题");
        await paper.choose("归档并替换");
        expect(paper.events).toEqual(["保存", "收录", "替换"]);
      }
      expect(prepare).not.toHaveBeenCalled();
    } finally { close(); }
  });

  it("explains that a numbered group includes its material and all its questions", async () => {
    const paper = await start(true, false, true);
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.getAttribute("aria-label")).toContain("题组");
    expect(dialog.textContent).toContain("第 3 题的完整内容只在这份文档中");
    expect(dialog.textContent).toContain("整个题组的这一版将无法搜到");
    expect(dialog.textContent).toContain("材料和全部小题");
    await paper.choose("取消");
    expect(paper.events).toEqual([]);
  });

  it.each([false, true])("asks without claiming uniqueness when the check is inconclusive (group: %s)", async group => {
    const paper = await start("unknown", false, group);
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).not.toContain("只在这份文档中");
    expect(dialog.textContent).toContain("可能找不到");
    await paper.choose("取消");
    expect(paper.events).toEqual([]);
  });

  it("saves and collects before replacing, with one undo for the paper", async () => {
    const paper = await start();
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("第 3 题的完整内容只在这份文档中。直接替换后，原题的这一版将无法搜到");
    expect(paper.events).toEqual([]);
    await paper.choose("归档并替换");
    expect(paper.keep).toHaveBeenCalledWith(path, "old", 42);
    expect(paper.events).toEqual(["保存", "收录", "替换"]);
    expect(paper.text()).toBe("新题");
    expect(paper.undo()).toBe(true);
    expect(paper.text()).toBe("原题");
  });

  it.each(["取消", "直接替换", "切换文档", "已有副本"])("handles %s without writing to the collection", async action => {
    const paper = await start(action !== "已有副本");
    if (action === "切换文档") paper.switchFile();
    else if (action !== "已有副本") await paper.choose(action);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    const canceled = action === "取消" || action === "切换文档";
    expect(paper.events).toEqual(canceled ? [] : ["替换"]);
    expect(paper.text()).toBe(canceled ? "原题" : "新题");
    if (canceled) expect(await paper.result).toBeNull();
  });

  it.each(["试卷保存失败", "磁盘空间不足"])("leaves the original in place on failure: %s", async reason => {
    const paper = await start(true, reason === "试卷保存失败");
    paper.keep.mockRejectedValueOnce(new Error("磁盘空间不足"));
    await paper.choose("归档并替换");
    expect(await paper.result).toMatchObject({ message: expect.stringContaining(reason) });
    if (reason === "试卷保存失败") expect(paper.keep).not.toHaveBeenCalled();
    expect(paper.text()).toBe("原题");
    expect(paper.undo()).toBe(false);
  });
});
