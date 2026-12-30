import { useLayoutEffect, useRef, useState } from "react";
import { createPortal, flushSync } from "react-dom";
import { QUESTION_COLLECTION_FOLDER, type QuestionSnapshot } from "../../../shared/questionBank/search";
import { ImportDialog } from "../conversion/SingleImport";
import type { PreviewController, QuestionInsertionResult } from "../viewers/types";
import { openPaperPaths, openQuestionFace, prepareWorkspaceEditors } from "../workspace/editorSessions";
import type { QuestionRemovalControls } from "./questionRemoval";

type Choice = "cancel" | "replace" | "keep";
type Prompt = { label: string; group: boolean; unique: boolean; answer(choice: Choice): void };
type Paper = Pick<PreviewController, "questionToReplace" | "insertQuestions">;

/** Library, basket and assistant all replace through this one decision, before touching the paper or basket. */
export function useQuestionReplacement(activePath: string | undefined, removals: QuestionRemovalControls | null) {
  const [prompt, setPrompt] = useState<Prompt | null>(null);
  const pending = useRef<Prompt | null>(null);
  const paper = useRef(activePath);
  const removed = useRef(removals);
  removed.current = removals;
  useLayoutEffect(() => {
    paper.current = activePath;
    return () => {
      paper.current = undefined;
      pending.current?.answer("cancel");
    };
  }, [activePath]);

  function ask(details: Omit<Prompt, "answer">, deadline?: number) {
    if (pending.current) throw new Error("请先完成上一次替换。");
    return new Promise<Choice>(resolve => {
      const next: Prompt = { ...details, answer(choice) {
        if (pending.current !== next) return;
        pending.current = null;
        window.clearTimeout(timer);
        setPrompt(null);
        resolve(choice);
      } };
      const timer = deadline === undefined ? undefined : window.setTimeout(() => next.answer("cancel"), Math.max(0, deadline - Date.now()));
      pending.current = next;
      setPrompt(next);
    });
  }

  async function replaceQuestions(path: string, controller: Paper, id: string, incoming: readonly QuestionSnapshot[], deadline?: number): Promise<QuestionInsertionResult | null> {
    if (!controller.questionToReplace || !controller.insertQuestions || paper.current !== path) throw new Error("当前文档已切换，未替换题目。");
    const target = controller.questionToReplace(id, incoming, other => Boolean(removed.current?.has(path, other)));
    const check = () => {
      if (deadline !== undefined && Date.now() >= deadline) throw new Error("替换请求已过期，未替换题目。");
      if (paper.current !== path || !target.current()) throw new Error("文档或原题已变动，未替换题目。");
    };
    const original = target.question;
    let kept = false;
    let last = original && await window.chalkLee.isLastQuestionCopy({ ...original, openPaths: openPaperPaths() });
    if (original && last && typeof last === "object") {
      // An unsaved change can remove the last copy. Only count a question present in both revisions.
      const match = last.openCopies.some(copy => {
        if (!original.faceKey || removed.current?.has(copy.path, copy.questionId)) return false;
        try { return openQuestionFace(copy.path, copy.questionId) === original.faceKey; }
        catch { return false; }
      });
      last = match ? false : "unknown";
    }
    if (original && last !== false) {
      check();
      const label = target.label === "题目" ? "这道题" : target.label === "题组" ? "这个题组" : target.label;
      const choice = await ask({ label, group: original.group, unique: last === true }, deadline);
      if (choice === "cancel") return null;
      check();
      if (choice === "keep") {
        try {
          // Release the editor before appending. This month's collection may itself be open here.
          (await prepareWorkspaceEditors(path, true))();
          check();
          const modifiedAt = target.savedAt();
          if (modifiedAt === null) throw new Error("请先保存当前文档。");
          const result = await window.chalkLee.keepReplacedQuestion(path, original.questionId, modifiedAt);
          if (!result.kept) throw new Error("没有存入原题。");
          kept = true;
        } catch (error) {
          const detail = (error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, "");
          throw new Error(`未能收录${original.group ? "原题组" : "原题"}，已取消替换。${detail}`);
        }
      }
    }
    check();
    return controller.insertQuestions(incoming, { replaceId: id, kept });
  }

  // Let the dialog restore focus before the editor takes it back for undo.
  const choose = (choice: Choice) => flushSync(() => prompt?.answer(choice));
  const dialog = prompt && createPortal(<ImportDialog title={prompt.group ? "是否保留原题组？" : "是否保留原题？"} className="question-replace-dialog"
    initialFocus="footer button:first-child" onClose={() => choose("cancel")}>
    <p>{prompt.unique
      ? `${prompt.label}只在这份文档中，直接替换后${prompt.group ? "整个题组" : ""}将从题库中消失。`
      : `直接替换${prompt.label}后，题库里可能找不到${prompt.group ? "原题组" : "原题"}。`}</p>
    <p>选择“保留并替换”，{prompt.group ? "材料和全部小题" : "原题"}会存入“{QUESTION_COLLECTION_FOLDER}”文件夹。</p>
    <footer>
      <button type="button" onClick={() => choose("cancel")}>取消</button>
      <button type="button" onClick={() => choose("replace")}>直接替换</button>
      <button type="button" className="primary" onClick={() => choose("keep")}>保留并替换</button>
    </footer>
  </ImportDialog>, document.body);
  return { replaceQuestions, dialog };
}
