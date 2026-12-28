import { PencilRuler, Redo2, Undo2 } from "lucide-react";
import { createContext } from "react";
import { subquestionStyleTarget } from "./questionDrag";
import { chalkLeeChineseNumber, type ChalkLeeDocument } from "@chalklee/format";
import { CHALKLEE_BUILTIN_LAYOUTS, type ChalkLeeLayout } from "../../../shared/document/layouts";
import { chalkLeeLayoutFromSampleDocument, DEFAULT_SAMPLE_BOX_LABEL, isDefaultSampleBoxLabel, isLayoutSamplePath, LAYOUT_SAMPLE_PREFIX } from "../../../shared/document/layoutSample";

export { DEFAULT_SAMPLE_BOX_LABEL, isDefaultSampleBoxLabel, isLayoutSamplePath, LAYOUT_SAMPLE_PREFIX };

/**
 * A template's sample paper, open in a tab of its own to edit the template: kept in memory and saved back into the
 * template, never to a file. A built-in template stays the app's: its sample saves into the teacher's own copy.
 */
export interface ChalkLeeLayoutSample {
  name: string;
  builtIn: boolean;
  /** Creating a brand-new template from the plain look rather than editing an existing one or copying a built-in. */
  isNew?: boolean;
  /** Initial custom box-title matching keywords per sample box id when opening a template. */
  boxKeywords?: Record<string, string[]>;
}

/** Opens a layout's sample paper, and names its tab after the layout it now saves into; absent where there are no tabs. */
export const LayoutSampleContext = createContext<{
  open(layout: ChalkLeeLayout, builtIn: boolean, options?: { isNew?: boolean }): void;
  saved(path: string, sample: ChalkLeeLayoutSample): void;
  /** Starts a new ChalkLee in this template beside the given file, its name entered in the tree. */
  newDocument?(layout: ChalkLeeLayout, besidePath: string): void;
} | null>(null);

const NAME_LIMIT = 40;

/**
 * A template saved from its sample paper, told to the open documents: the one it was opened from follows it when the
 * document went by the template unchanged, and adds its name to `followed` so the sample can say so.
 */
export const CHALKLEE_LAYOUT_SAVED_EVENT = "chalklee:layout-saved";
export interface ChalkLeeLayoutSavedDetail {
  /** The template the sample was editing, before this save. */
  from: ChalkLeeLayoutSample;
  layout: ChalkLeeLayout;
  followed: string[];
}

/** Where the sample's look goes: the layout itself, “我的模板” for a new one, or “蓝绿 副本” for a built-in one. */
export async function saveChalkLeeLayoutSample(
  document: ChalkLeeDocument,
  sample: ChalkLeeLayoutSample,
  boxKeywordsById?: Readonly<Record<string, readonly string[]>>
): Promise<{ sample: ChalkLeeLayoutSample; layout: ChalkLeeLayout }> {
  let name = sample.name;
  const own = await window.chalkLee.listLayouts();
  if (sample.isNew || sample.builtIn) {
    const taken = new Set([...CHALKLEE_BUILTIN_LAYOUTS, ...own].map(layout => layout.name));
    const base = sample.isNew ? "我的模板" : `${sample.name.slice(0, NAME_LIMIT - 3)} 副本`;
    name = base;
    for (let index = 2; taken.has(name); index++) name = `${base.slice(0, NAME_LIMIT - 4)}（${index}）`;
  }
  // A template that brought its own body text keeps bringing it, even when set back to the standard one.
  const keepBody = !sample.isNew && !sample.builtIn && Boolean(own.find(layout => layout.name === sample.name)?.body);
  const layout = chalkLeeLayoutFromSampleDocument(document, name, { keepBody, boxKeywordsById });
  await window.chalkLee.saveLayout(layout);
  return { sample: { name, builtIn: false }, layout };
}

/** The name of a template's editing tab. */
export const layoutSampleTabName = (sample: string | Pick<ChalkLeeLayoutSample, "name" | "isNew">) =>
  typeof sample !== "string" && sample.isNew ? "新建模板.chalklee" : `编辑模板：${typeof sample === "string" ? sample : sample.name}.chalklee`;

/** What clicking a part of the template sample paper opens in the right pane. */
export type LayoutSampleTarget =
  | { kind: "box"; id: string; label: string; element: HTMLElement }
  | { kind: "part"; part: "headings" | "body" | "numbers" | "solutions" | "subNumbers"; label: string; element: HTMLElement; category?: number; region?: "answer" | "analysis" };

/** Resolves a pointer event inside the sample paper into the template part it represents. */
export function findLayoutSampleTarget(target: EventTarget | null, contentRoot: HTMLElement | null, point?: { clientX: number; clientY: number }): LayoutSampleTarget | null {
  if (!(target instanceof Element) || !contentRoot || !contentRoot.contains(target)) return null;
  const subquestion = subquestionStyleTarget(target, point);
  if (subquestion) return { kind: "part", part: "subNumbers", label: "小题", element: subquestion };
  const box = target.closest<HTMLElement>(".chalklee-box[data-node-id]");
  if (box && contentRoot.contains(box) && box.dataset.nodeId) {
    const title = box.querySelector(".chalklee-question-frame-label-text")?.textContent?.trim();
    const label = !title ? "知识" : isDefaultSampleBoxLabel(title) ? DEFAULT_SAMPLE_BOX_LABEL : title;
    return { kind: "box", id: box.dataset.nodeId, label, element: box };
  }
  // An answer or analysis opens its class's page on it, where its looks and labels are.
  const solution = target.closest<HTMLElement>('[data-chalklee-region="answer"], [data-chalklee-region="analysis"]');
  if (solution && contentRoot.contains(solution)) {
    const category = Number(solution.closest<HTMLElement>(".chalklee-question-object[data-chalklee-category]")?.dataset.chalkleeCategory);
    return { kind: "part", part: "solutions", label: "答案解析", element: solution, category: Number.isInteger(category) && category > 1 ? category : 1,
      region: solution.dataset.chalkleeRegion === "analysis" ? "analysis" : "answer" };
  }
  const question = target.closest<HTMLElement>(".chalklee-question-object");
  if (question && contentRoot.contains(question)) {
    // 二类, 三类…: their question opens its class; 一类 is how the paper numbers its questions.
    const category = Number(question.dataset.chalkleeCategory);
    if (Number.isInteger(category) && category > 1) return { kind: "part", part: "numbers", label: `${chalkLeeChineseNumber(category)}类`, element: question, category };
    return { kind: "part", part: "numbers", label: "题号", element: question };
  }
  const heading = target.closest<HTMLElement>("h1, h2, h3, h4, h5, h6");
  if (heading && contentRoot.contains(heading)) {
    return { kind: "part", part: "headings", label: "标题", element: heading };
  }
  let block: HTMLElement | null = target instanceof HTMLElement ? target : target.parentElement;
  while (block && block.parentElement !== contentRoot) block = block.parentElement;
  if (!block || block === contentRoot) return null;
  // Skip the trailing empty paragraph left at the end of the sample document.
  if (block.tagName === "P" && !block.textContent?.trim() && !block.querySelector("math-field, img, svg, table")) return null;
  return { kind: "part", part: "body", label: "正文", element: block };
}

/** Element bounds in the unscaled paper coordinate space, for drawing the sample hover outline. */
export function layoutSampleOverlayRect(element: HTMLElement, paper: HTMLElement, zoom: number): { top: number; left: number; width: number; height: number } | null {
  const scale = zoom / 100;
  if (scale <= 0) return null;
  const box = element.getBoundingClientRect();
  if (box.width <= 0 || box.height <= 0) return null;
  const root = paper.getBoundingClientRect();
  return {
    top: (box.top - root.top) / scale,
    left: (box.left - root.left) / scale,
    width: box.width / scale,
    height: box.height / scale
  };
}

/** Dedicated top bar of the template editor: template identity, undo/redo, and save. */
export function LayoutSampleBanner({ sample, saving, dirty, canUndo, canRedo, onUndo, onRedo, onSave }: {
  sample: ChalkLeeLayoutSample;
  saving: boolean;
  dirty: boolean;
  canUndo: boolean;
  canRedo: boolean;
  onUndo(): void;
  onRedo(): void;
  onSave(): void;
}) {
  const title = sample.isNew ? "新建模板" : sample.builtIn ? `编辑“${sample.name}”的副本` : `编辑模板“${sample.name}”`;
  const detail = sample.builtIn
    ? "内置模板保持原样，点击纸上任意部分或右侧调整样式"
    : "点击纸上任意部分或右侧调整样式，示例文字不保存";
  const saveLabel = sample.isNew || sample.builtIn ? "存为我的模板" : "保存模板";
  return (
    <div className="source-conversion-banner chalklee-layout-sample-banner" aria-label={sample.isNew ? "新建模板" : "编辑模板"}>
      <span className="source-conversion-symbol" aria-hidden="true"><PencilRuler size={17} /></span>
      <div className="source-conversion-copy" role="status">
        <strong>{title}</strong>
        <span className="source-conversion-detail"><span>{detail}</span></span>
      </div>
      <div className="source-conversion-actions">
        <button type="button" className="is-icon is-quiet" aria-label="撤销" title="撤销" disabled={!canUndo} onClick={onUndo}><Undo2 size={15} /></button>
        <button type="button" className="is-icon is-quiet" aria-label="重做" title="重做" disabled={!canRedo} onClick={onRedo}><Redo2 size={15} /></button>
        <button type="button" className="primary" disabled={saving || !dirty} onClick={onSave}>{saveLabel}</button>
      </div>
    </div>
  );
}
