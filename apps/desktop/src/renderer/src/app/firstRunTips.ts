import { useCallback, useEffect, useState } from "react";

/**
 * Floating tips that walk a teacher new to ChalkLee through it by doing it: open the folder, open an original,
 * convert it (setting up AI on the way), then edit, export and ask ChalkLee AI. Each tip points at the real control;
 * most move on when the teacher does what they say, the rest with a button. Progress is kept until the last tip or
 * 跳过引导, across restarts and whatever folder is opened.
 */
export const FIRST_RUN_TIPS_KEY = "chalklee.first-run-tips";

/** `on` until the tips are done or skipped; `seen` holds the tips moved past with their button. */
export interface TipsProgress { on: boolean; seen: string[] }

export type TipSide = "top" | "right" | "bottom" | "left";

/** One way a step can show, chosen by which control is on screen. */
export interface TipVariant {
  id: string;
  /** Where it points; the first match on screen and not covered by anything. */
  selector: string;
  title: string;
  /** A function reads the control, for words only its own place knows (a service's sign-up steps). */
  body: string | ((anchor: Element) => string);
  side: TipSide;
  /** The button that moves on, marking the tip seen; absent, the tip waits for the teacher to do what it says. */
  next?: string;
  /** Clicking the control itself marks the tip seen too: a link leading off to a website. */
  seenOnClick?: boolean;
  /** Read from the control: the teacher has done what the tip says (a key filled in, a test passed), so it moves on. */
  doneWhen?(anchor: Element): boolean;
}

export interface TipStep { number: number; variants: TipVariant[] }

/** Steps counted in the tips' "n/6"; setting up AI happens inside converting. */
export const TIP_COUNT = 6;

export interface TipsState {
  /** The window is still restoring its folder. */
  loading: boolean;
  workspace: boolean;
  /** The folder has originals not converted yet. */
  hasOriginals: boolean;
  settingsOpen: boolean;
  /** The document in front: "original" while its conversion banner shows, "chalklee" for a ChalkLee. */
  active: "original" | "chalklee" | null;
}

const FOLDER: TipStep = { number: 1, variants: [
  { id: "folder", selector: ".start-page-primary", side: "bottom", title: "打开资料文件夹", body: "选平时放教学资料的文件夹，文件按原有目录显示，不会被移动。" },
  { id: "folder", selector: ".app-sidebar-empty button", side: "right", title: "打开资料文件夹", body: "选平时放教学资料的文件夹，文件按原有目录显示，不会被移动。" }
] };

const openStep = (hasOriginals: boolean): TipStep => ({ number: 2, variants: [{
  id: "open", selector: ".workspace-tree", side: "right", title: "打开一份原稿",
  body: hasOriginals ? "在左侧目录点一份 PDF 或 Word 原稿，打开后就能转换。" : "把 PDF、Word 原稿拖进左侧目录，再点开它。"
}] });

const CONVERT: TipStep = { number: 3, variants: [
  { id: "convert", selector: ".source-conversion-split", side: "bottom", title: "转换成 ChalkLee",
    body: "点这里，把原稿转换成能直接修改的文档。还没接上 AI 的话，会先带你接上。" },
  { id: "converting", selector: ".source-conversion-banner.is-running", side: "bottom", title: "正在转换", next: "知道了",
    body: "要几分钟，转好后会在这里打开。可以先看看别的文档。" },
  { id: "converted", selector: ".source-conversion-banner.is-done .source-conversion-actions .primary", side: "bottom", title: "打开转好的文档",
    body: "这份原稿已经转换好了，点这里打开。" }
] };

/** Inside settings: ChalkLee AI's own page and form for adding a model, one control at a time up to a test that passes. */
const NEW_FORM = '[data-tour="ai-new"]';
const SETUP: TipStep = { number: 3, variants: [
  { id: "setup-add", selector: '.settings-empty [data-setting-id="ai-add"]', side: "bottom", title: "添加 AI 大模型",
    // Opened from 转换, the page already offers 外部连接 just above.
    body: anchor => `转换和对话都要用 AI 大模型，点这里添加。${anchor.closest(".settings-content, .settings-dialog")?.querySelector(".settings-page-header")?.textContent?.includes("外部连接")
      ? "" : "已经在用 WorkBuddy 等 AI 应用的，也可以在“外部连接”中接入它们。"}` },
  { id: "setup-provider", selector: `${NEW_FORM} [data-setting-id="ai-provider"] .app-select`, side: "bottom", title: "选择提供商", next: "下一步",
    body: "选你已有账号的 AI 服务。" },
  { id: "setup-key-link", selector: `${NEW_FORM} [data-setting-id="ai-key"] .settings-row-hint a`, side: "bottom", title: "获取 API Key", next: "下一步", seenOnClick: true,
    body: "点这里登录所选的服务，新建一个 API Key 并复制。" },
  { id: "setup-key", selector: `${NEW_FORM} [data-setting-id="ai-key"] .settings-input-group`, side: "bottom", title: "填上 API Key",
    body: "把复制的 API Key 粘贴到这里。", doneWhen: anchor => Boolean(anchor.querySelector("input")?.value.trim()) },
  // A test that fails says why beside the button; the tip stays until one passes.
  { id: "setup-test", selector: `${NEW_FORM} .settings-form-status > .settings-secondary`, side: "top", title: "测试连接",
    body: "点这里，确认这个 API Key 能用。", doneWhen: anchor => Boolean(anchor.parentElement?.querySelector(".settings-status.ok")) },
  { id: "setup-save", selector: `${NEW_FORM} .settings-form-actions .settings-primary`, side: "top", title: "保存", seenOnClick: true,
    body: "连接成功了，点“保存”就能用 ChalkLee AI 转换和对话。" }
] };

const AFTER: TipStep[] = [
  { number: 4, variants: [{ id: "edit", selector: "[data-chalklee-question]", side: "right", title: "直接改题", next: "下一步",
    body: "像在 Word 里一样改字。点一道题，可以添加选项、答案和解析。" }] },
  { number: 4, variants: [{ id: "edit", selector: ".chalklee-editor-pane .ProseMirror", side: "right", title: "直接修改", next: "下一步",
    body: "像在 Word 里一样改字、插入图片和表格。" }] },
  { number: 5, variants: [{ id: "export", selector: ".chalklee-export-select", side: "bottom", title: "导出和打印", next: "下一步",
    body: "改好后导出 PDF 或 Word，就能打印或发给学生。" }] },
  { number: 6, variants: [{ id: "ai", selector: ".activity-rail-assistant", side: "bottom", title: "问 ChalkLee AI", next: "完成",
    body: "出相似题、补答案、校对和调整排版，都可以跟 ChalkLee AI 说。" }] }
];

const unseen = (step: TipStep, seen: ReadonlySet<string>): TipStep | null => {
  const variants = step.variants.filter(variant => !seen.has(variant.id));
  return variants.length ? { ...step, variants } : null;
};

/**
 * The step for where the teacher is now; null when none fits (still loading, settings on another page), "done"
 * once the last tip is seen. Until a ChalkLee is in front, the tips lead to one; after that they show what to do with it.
 */
export function currentTip(state: TipsState, seen: ReadonlySet<string>): TipStep | "done" | null {
  if (state.loading) return null;
  if (!state.workspace) return FOLDER;
  if (state.settingsOpen) return unseen(SETUP, seen);
  if (!seen.has("edit") && state.active !== "chalklee") return state.active === "original" ? unseen(CONVERT, seen) : openStep(state.hasOriginals);
  // A document without questions is still edited the same way: the second "edit" points at its page.
  if (!seen.has("edit")) return { number: 4, variants: [...AFTER[0].variants, ...AFTER[1].variants] };
  for (const step of AFTER.slice(2)) {
    const left = unseen(step, seen);
    if (left) return left;
  }
  return "done";
}

export function loadTipsProgress(): TipsProgress | null {
  try {
    const parsed = JSON.parse(localStorage.getItem(FIRST_RUN_TIPS_KEY) ?? "null") as Partial<TipsProgress> | null;
    if (!parsed || typeof parsed.on !== "boolean") return null;
    return { on: parsed.on, seen: Array.isArray(parsed.seen) ? parsed.seen.filter((item): item is string => typeof item === "string") : [] };
  } catch {
    return null;
  }
}

/**
 * The tips' progress, decided the first time a window settles on its folder: a teacher who already has ChalkLee
 * documents is past the tips, anyone else gets them.
 */
export function useFirstRunTips({ enabled, settled, hasChalkLee }: { enabled: boolean; settled: boolean; hasChalkLee: boolean }) {
  const [progress, setProgress] = useState<TipsProgress | null>(loadTipsProgress);
  useEffect(() => {
    if (enabled && settled && !progress) setProgress({ on: !hasChalkLee, seen: [] });
  }, [enabled, settled, hasChalkLee, progress]);
  useEffect(() => {
    if (!progress) return;
    try { localStorage.setItem(FIRST_RUN_TIPS_KEY, JSON.stringify(progress)); }
    catch { /* The tips still run this session when storage is unavailable. */ }
  }, [progress]);
  const see = useCallback((id: string) => setProgress(current => current && !current.seen.includes(id) ? { ...current, seen: [...current.seen, id] } : current), []);
  const stop = useCallback(() => setProgress(current => ({ on: false, seen: current?.seen ?? [] })), []);
  const restart = useCallback(() => setProgress({ on: true, seen: [] }), []);
  return { on: enabled && Boolean(progress?.on), seen: progress?.seen, see, stop, restart };
}
