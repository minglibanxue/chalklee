import { useCallback, useEffect, useState } from "react";

/**
 * Floating tips that walk a teacher new to ChalkLee through it by doing it: open the folder, open an original,
 * convert it (setting up ChalkLee AI or an outside AI app on the way), then edit, export, pick questions from the
 * library and ask ChalkLee AI. Each tip points at the real control;
 * most move on when the teacher does what they say, the rest with a button. Progress is kept until the last tip or
 * 跳过引导, across restarts and whatever folder is opened.
 */
export const FIRST_RUN_TIPS_KEY = "chalklee.first-run-tips";

/** `on` until the tips are done or skipped; `seen` holds the tips moved past with their button; `finished` once the last was seen. */
export interface TipsProgress { on: boolean; seen: string[]; finished?: boolean }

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

/** Steps counted in the tips' "n/7"; setting up AI happens inside converting. */
export const TIP_COUNT = 7;

export interface TipsState {
  /** The window is still restoring its folder. */
  loading: boolean;
  workspace: boolean;
  /** The folder has originals not converted yet. */
  hasOriginals: boolean;
  settingsOpen: boolean;
  /** The document in front: "original" while its conversion banner shows, "chalklee" for a ChalkLee. */
  active: "original" | "chalklee" | null;
  /** 本地搜索 is open in place of the documents. */
  inLibrary: boolean;
}

const FOLDER: TipStep = { number: 1, variants: [
  { id: "folder", selector: ".start-page-primary", side: "bottom", title: "打开资料文件夹", body: "选平时放教学资料的文件夹，文件按原有目录显示，不会被移动。" },
  { id: "folder", selector: ".app-sidebar-empty button", side: "right", title: "打开资料文件夹", body: "选平时放教学资料的文件夹，文件按原有目录显示，不会被移动。" }
] };

const openStep = (hasOriginals: boolean): TipStep => ({ number: 2, variants: [{
  id: "open", selector: ".workspace-tree", side: "right", title: "打开一份原稿",
  body: hasOriginals ? "在左侧目录点一份 PDF 或 Word 原稿，打开后就能转换。" : "把 PDF、Word 原稿拖进左侧目录，再点开它。"
}] });

const EXTERNAL_APPS = "WorkBuddy 等外部 AI 应用";
/** What the split button offers first is the way last chosen: ChalkLee AI, an outside app, or the rules. */
function convertBody(anchor: Element) {
  const offered = anchor.querySelector(".primary")?.textContent ?? "";
  if (offered.includes("外部 AI")) return `点这里复制一句转换指令，到 ${EXTERNAL_APPS}中粘贴发送，它用自己的模型转换。`;
  if (offered.includes("规则")) return "点这里按原稿上的题号和标记整理，不用 AI。也可以在右边的菜单里改用 AI 转换。";
  const otherWays = [
    anchor.getAttribute("data-rules") === "true" && "“按规则转换”（不用 AI）",
    anchor.getAttribute("data-external") === "true" && "“交给外部 AI 应用”"
  ].filter(Boolean);
  return "点这里用 ChalkLee AI 转换成能直接修改的文档。" + (otherWays.length ? `也可以在右边的菜单里选${otherWays.join("或")}。` : "");
}

const CONVERT: TipStep = { number: 3, variants: [
  // After the instruction is copied: first how to add ChalkLee to the app when none has connected yet, then where to paste.
  { id: "handoff-setup", selector: ".source-conversion-banner.is-handed-off .source-conversion-link", side: "bottom", title: "接入外部 AI 应用", next: "知道了", seenOnClick: true,
    body: "还没在外部 AI 应用里添加 ChalkLee 的，点这里照着步骤添加。" },
  { id: "handoff", selector: ".source-conversion-banner.is-handed-off .source-conversion-copy", side: "bottom", title: "粘贴发送", next: "知道了",
    body: "到外部 AI 应用里粘贴刚才复制的指令并发送，它开始转换后，进度会显示在这里。" },
  { id: "convert", selector: ".source-conversion-banner:not(.is-handed-off) .source-conversion-split", side: "bottom", title: "转换成 ChalkLee", body: convertBody },
  { id: "converting", selector: ".source-conversion-banner.is-running", side: "bottom", title: "正在转换", next: "知道了",
    body: "要几分钟，转好后会在这里打开。可以先看看别的文档。" },
  { id: "converted", selector: ".source-conversion-banner.is-done .source-conversion-actions .primary", side: "bottom", title: "打开转好的文档",
    body: "这份原稿已经转换好了，点这里打开。" }
] };

/** Inside settings: ChalkLee AI's own page and form for adding a model, one control at a time up to a test that passes. */
const NEW_FORM = '[data-tour="ai-new"]';
const SETUP: TipStep = { number: 3, variants: [
  { id: "setup-add", selector: '.settings-empty [data-setting-id="ai-add"]', side: "bottom", title: "添加 AI 大模型",
    // Opened from 转换, the page already offers 外部 AI 连接 just above.
    body: anchor => `使用 ChalkLee AI 前，点这里添加大模型。${anchor.closest(".settings-content, .settings-dialog")?.querySelector(".settings-page-header")?.textContent?.includes("外部 AI 连接")
      ? "" : "已经在用 WorkBuddy 等 AI 应用的，也可以在“外部 AI 连接”中接入它们。"}` },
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
    body: "连接成功了，点“保存”就能用 ChalkLee AI 转换和对话。" },
  // 外部连接, for teachers who use an AI app with its own model.
  // Shown whenever the connection is off, which it is only when turned off.
  { id: "setup-mcp-on", selector: '[data-setting-id="mcp-enabled"] [role="switch"][aria-checked="false"]', side: "left", title: "允许连接",
    body: `打开后，${EXTERNAL_APPS}才能连接 ChalkLee。` },
  { id: "setup-mcp-app", selector: '[data-setting-id="mcp-clients"] .settings-card', side: "bottom", title: "添加到你的 AI 应用", next: "知道了",
    body: "点你在用的应用，按步骤把 ChalkLee 添加进去。之后在它的新对话里说“用 ChalkLee 从题库里挑 5 道题组成一份随堂练习”就能调用。" }
] };

/** Questions and knowledge from every ChalkLee gather in 本地搜索; picking some for a new one goes through the basket. */
const LIBRARY_OPEN: TipStep = { number: 6, variants: [
  { id: "library-open", selector: '.titlebar-places button[aria-label="本地搜索"]', side: "bottom", title: "本地搜索",
    body: "转换好的题目和讲义里的知识都收在这里，点这里按标签、题型和难度找。" }
] };
const LIBRARY: TipStep = { number: 6, variants: [
  { id: "library", selector: ".question-card-basket:not(.selected)", side: "left", title: "放进选题篮", next: "下一步", seenOnClick: true,
    body: "点篮子把题放进选题篮。挑好后打开右上角的选题篮，把这些题组成新的一份。" },
  // No question yet: the search is where finding them starts.
  { id: "library", selector: ".question-library-search", side: "bottom", title: "本地搜索", next: "下一步",
    body: "转换好的题目和讲义里的知识都会收在这里，可以按标签、题型和难度找，挑中的放进选题篮组成新的一份。" }
] };

const AFTER: TipStep[] = [
  { number: 4, variants: [{ id: "edit", selector: "[data-chalklee-question]", side: "right", title: "直接改题", next: "下一步",
    body: "像在 Word 里一样改字。点一道题，可以添加选项、答案和解析。" }] },
  { number: 4, variants: [{ id: "edit", selector: ".chalklee-editor-pane .ProseMirror", side: "right", title: "直接修改", next: "下一步",
    body: "像在 Word 里一样改字、插入图片和表格。" }] },
  { number: 5, variants: [{ id: "export", selector: ".chalklee-export-select", side: "bottom", title: "导出和打印", next: "下一步",
    body: "改好后导出 PDF 或 Word，就能打印或发给学生。" }] },
  { number: 7, variants: [{ id: "ai", selector: ".activity-rail-assistant", side: "bottom", title: "问 ChalkLee AI", next: "完成",
    body: "出相似题、补答案、校对和调整排版，都可以跟 ChalkLee AI 说；用外部 AI 应用的，在它里面说也一样。" }] }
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
  const [exportStep, aiStep] = AFTER.slice(2);
  if (!seen.has("export")) return exportStep;
  if (!seen.has("library")) return state.inLibrary ? LIBRARY : LIBRARY_OPEN;
  return unseen(aiStep, seen) ?? "done";
}

export function loadTipsProgress(): TipsProgress | null {
  try {
    const parsed = JSON.parse(localStorage.getItem(FIRST_RUN_TIPS_KEY) ?? "null") as Partial<TipsProgress> | null;
    if (!parsed || typeof parsed.on !== "boolean") return null;
    return { on: parsed.on, seen: Array.isArray(parsed.seen) ? parsed.seen.filter((item): item is string => typeof item === "string") : [], ...(parsed.finished === true ? { finished: true } : {}) };
  } catch {
    return null;
  }
}

/** What 设置 → 关于 offers: going on from where the tips were skipped, or from the start once finished or never begun. */
export function tipsAgainLabel(progress: TipsProgress | null): "开始" | "继续" | "重新开始" {
  if (progress?.on || progress?.finished) return "重新开始";
  return progress?.seen.length ? "继续" : "开始";
}

export function resumeTips(progress: TipsProgress | null): TipsProgress {
  return tipsAgainLabel(progress) === "继续" ? { on: true, seen: progress!.seen } : { on: true, seen: [] };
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
  // Skipped, the tips keep what was seen, to go on from there.
  const stop = useCallback(() => setProgress(current => ({ on: false, seen: current?.seen ?? [], ...(current?.finished ? { finished: true as const } : {}) })), []);
  const finish = useCallback(() => setProgress(current => ({ on: false, seen: current?.seen ?? [], finished: true })), []);
  const resume = useCallback(() => setProgress(resumeTips), []);
  return { on: enabled && Boolean(progress?.on), seen: progress?.seen, again: tipsAgainLabel(progress), see, stop, finish, resume };
}
