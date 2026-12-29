import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { ImportDialog } from "../conversion/SingleImport";
import { readChalkLeeAutoSavePreference } from "../editor/autoSave";
import { endFigureEdit, hasFigureEdit, subscribeFigureEdit } from "../editor/figureEdits";
import { flushQuestionCardEdit, hasQuestionCardEdit, subscribeQuestionCardEdit } from "../questionBank/questionCardEdits";
import { prepareWorkspaceEditors, workspaceEditorDirty } from "../workspace/editorSessions";
import type { OpenTab } from "./tabs";

const tabDirty = (tab: OpenTab) => workspaceEditorDirty(tab.file.path, tab.dirty);
const CLOSE_INPUT_EVENTS = ["keydown", "keyup", "beforeinput", "paste", "cut", "drop", "pointerdown", "pointerup",
  "mousedown", "mouseup", "click", "dblclick", "contextmenu"] as const;
const messageOf = (error: unknown) => error instanceof Error ? error.message : String(error);
/** A document by its file name; a template's sample by its template, whose changes it holds. */
const tabLabel = (tab: OpenTab) => tab.layoutSample ? (tab.layoutSample.isNew ? "新建模板" : `模板“${tab.layoutSample.name}”`) : `《${tab.file.name}》`;

/** Saves every document with unsaved edits through its editor; the first failure names its document. */
async function saveUnsavedTabs(tabs: readonly OpenTab[]) {
  for (const tab of tabs.filter(tabDirty)) {
    try { (await prepareWorkspaceEditors(tab.file.path, true, true))(); }
    catch (error) { throw new Error(`${tabLabel(tab)}未能保存：${messageOf(error)}`); }
  }
}

/**
 * Closing the window or quitting with unsaved documents: with auto-save on they are saved and the app goes on;
 * otherwise, or when saving fails, the teacher chooses to save, discard or stay. A template is saved only when the
 * teacher says so, so changes to one always ask.
 */
export function useUnsavedClose(tabs: readonly OpenTab[]) {
  const tabsRef = useRef(tabs);
  tabsRef.current = tabs;
  const [prompt, setPrompt] = useState<{ saving: boolean; error: string | null } | null>(null);
  const promptRef = useRef(prompt);
  promptRef.current = prompt;
  // A question open on its library card counts too; it is saved before anything is asked.
  const cardEditing = useSyncExternalStore(subscribeQuestionCardEdit, hasQuestionCardEdit);
  const figureEditing = useSyncExternalStore(subscribeFigureEdit, hasFigureEdit);
  const unsaved = tabs.some(tab => tab.dirty);

  const restart = useRef<"update" | "restore" | null>(null);
  const inputBlocked = useRef(false);
  useLayoutEffect(() => {
    // Inerting the whole document invalidates the style and accessibility
    // state of every node in a long paper just before Chromium tears it down.
    const block = (event: Event) => {
      if (!inputBlocked.current) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    for (const event of CLOSE_INPUT_EVENTS) window.addEventListener(event, block, true);
    return () => { for (const event of CLOSE_INPUT_EVENTS) window.removeEventListener(event, block, true); };
  }, []);
  const savingRef = useRef(false);
  const flushingRef = useRef(false);
  const answer = (proceed: boolean) => {
    // No new edits between the affirmative reply and the native window closing.
    inputBlocked.current = proceed;
    setPrompt(null);
    window.chalkLee.answerCloseRequest(proceed);
  };
  /** Shown saves keep the question open with its progress; a failure stays in it for the teacher to decide. */
  const save = async (shown: boolean) => {
    if (savingRef.current) return;
    savingRef.current = true;
    inputBlocked.current = true;
    if (shown) setPrompt({ saving: true, error: null });
    try { await saveUnsavedTabs(tabsRef.current); answer(true); }
    catch (error) { inputBlocked.current = false; setPrompt({ saving: false, error: messageOf(error) }); }
    finally { savingRef.current = false; }
  };

  useLayoutEffect(() => window.chalkLee.onCloseRequest(kind => {
    if (promptRef.current || savingRef.current || flushingRef.current) return;
    restart.current = kind === "update" || kind === "restore" ? kind : null;
    const decide = () => {
      const dirty = tabsRef.current.filter(tabDirty);
      if (!dirty.length) answer(true);
      else if ((restart.current || readChalkLeeAutoSavePreference()) && !dirty.some(tab => tab.layoutSample)) void save(false);
      else setPrompt({ saving: false, error: null });
    };
    if (!hasFigureEdit() && !hasQuestionCardEdit()) { decide(); return; }
    // The picture's editor lies over the window, so closing means closing that; only a quit goes on from there.
    const over = kind === "close" && hasFigureEdit();
    flushingRef.current = true;
    void endFigureEdit().then(saved => saved && !over && flushQuestionCardEdit()).then(saved => {
      flushingRef.current = false;
      // What could not be saved stays open and says why.
      if (saved) decide();
      else answer(false);
    }).catch(() => {
      flushingRef.current = false;
      answer(false);
    });
  }), []);

  // Register the close listener before announcing that the renderer can answer.
  useLayoutEffect(() => { window.chalkLee.reportUnsavedChanges(unsaved || cardEditing, figureEditing); }, [unsaved, cardEditing, figureEditing]);

  // Auto-save may finish the last document while the question is open: nothing is left to decide.
  useEffect(() => { if (prompt && !prompt.saving && !tabsRef.current.some(tabDirty)) answer(true); }, [prompt, unsaved]);

  if (!prompt) return null;
  const names = tabs.filter(tabDirty).map(tabLabel);
  if (!names.length) return null;
  const listed = names.length > 3 ? `${names.slice(0, 3).join("、")}等` : names.join("、");
  return createPortal(<ImportDialog className="unsaved-close-dialog" initialFocus="button.primary"
    title={names.length === 1 ? `是否保存对${names[0]}的修改？` : tabs.some(tab => tab.layoutSample && tabDirty(tab)) ? `是否保存对这 ${names.length} 项的修改？` : `是否保存对 ${names.length} 份文档的修改？`}
    onClose={() => { if (!prompt.saving) answer(false); }}>
    <p>{restart.current === "restore" ? "请先保存修改，再恢复设置并重启。" : restart.current ? "请先保存修改，再重启更新。" : names.length === 1 ? "不保存的话，这次的修改会丢失。" : `${listed}有未保存的修改，不保存的话会丢失。`}</p>
    {prompt.error ? <div className="ai-import-message error" role="alert">{prompt.error}</div> : null}
    <footer>
      {!restart.current ? <button type="button" disabled={prompt.saving} onClick={() => answer(true)}>不保存</button> : null}
      <button type="button" disabled={prompt.saving} onClick={() => answer(false)}>取消</button>
      <button type="button" className="primary" disabled={prompt.saving} onClick={() => void save(true)}>{prompt.saving ? "正在保存…" : "保存"}</button>
    </footer>
  </ImportDialog>, document.body);
}
