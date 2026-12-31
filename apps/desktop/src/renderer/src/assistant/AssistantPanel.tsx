import { chalkLeeQuestionNumberName } from "@chalklee/format";
import { forwardRef, memo, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent, type DragEvent, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type WheelEvent as ReactWheelEvent } from "react";
import {
  ArrowDown, ArrowUp, ArrowUpDown, BookOpen, FileDown, Folders, Brain, SquareCode, Check, ChevronDown, ChevronRight, CircleAlert, Copy, CopyPlus, Eye, FilePlus2, FileText, FolderInput,
  FolderPlus, FolderTree, History, Image as ImageIcon, ImagePlus, List, ListChecks, ListPlus, ListX, LoaderCircle, Palette, PanelTopClose, PencilLine, PencilRuler, Plus, Redo2, RefreshCw, RotateCcw, ScanText, Search,
  Globe, ExternalLink, Settings, ShieldAlert, ShoppingBasket, Sparkles, Square, SquareCheck, SquarePen, Tags, Trash2, Undo2, X, type LucideIcon
} from "lucide-react";
import "mathlive/static.css";
import "./assistant.css";
import { skillAt, type SkillPackages } from "../../../shared/skills";
import { ASSISTANT_ATTACHMENT_LIMIT, ASSISTANT_IMAGE_LIMIT, assistantPickedLabel, assistantQuestionLabel, type AssistantApproval, type AssistantAttachmentRef, type AssistantChatMessage, type AssistantConversationSummary, type AssistantImage, type AssistantQuestionSearch, type AssistantSelection, type AssistantSourceFrame, type AssistantUiContext, type OrganizeRecord } from "../../../shared/agent/assistant";
import { AI_CLI_DEFAULT_MODEL, AI_REASONING_LABELS, aiModelLabel, aiModelMeta, aiServiceReady, balanceFallback, textWithName, type AiReasoning, type AiServicesView, type AiServiceView } from "../../../shared/settings/aiProviders";
import { AiProviderLogo } from "../ui/AiProviderLogo";
import { AppContextMenu } from "../ui/AppContextMenu";
import { AppSelect } from "../ui/AppSelect";
import type { AppSelectOption } from "../ui/appSelectBehavior";
import { DocumentFileIcon } from "../ui/DocumentFileIcon";
import { RailSectionIcon } from "../ui/RailSectionIcon";
import { WorkspaceSectionIcon } from "../ui/WorkspaceSectionIcon";
import { WorkspaceFolderIcon } from "../ui/WorkspaceFolderIcon";
import { attachOverlayScrollbars } from "../viewers/overlayScrollbars";
import { parseAssistantDocumentLink, renderAssistantMarkdown } from "./assistantMarkdown";
import { afterQuestionSearch, assistantTurnLayout, assistantTurns, organizeIds, organizeSummary, type AssistantBlock, type AssistantStep, type AssistantTurn } from "./assistantTurns";
import { assistantErrorView } from "./assistantErrors";
import { assistantHandOffText, externalRequestText } from "./assistantHandOff";
import { EXTERNAL, ExternalHandOffButton, useExternalHandOff, windowConnectionActions } from "../conversion/ExternalHandOff";
import { useAssistant, type AssistantConversationActivity } from "./useAssistant";
import { assistantSuggestions, type AssistantSuggestion, type AssistantSuggestionHints } from "./assistantSuggestions";
import { assistantDragKind, assistantImageFiles, prepareAssistantImage, type AssistantImageAttachment } from "./assistantImages";
import { readWorkspaceEntryDrag, WORKSPACE_ENTRY_DRAG_TYPE, WORKSPACE_FILE_DRAG_TYPE } from "../workspace/drag";
import { assistantRunFollower, type AssistantRunFollow } from "./assistantRunFollower";
import {
  NEW_ASSISTANT_TAB_TITLE, activeAssistantTab, bindAssistantTabConversation, closeAssistantTab, createInitialAssistantTabs, ensureAssistantTab,
  loadAssistantTabs, newAssistantTab, openAssistantTab, reconcileAssistantTabs, removeConversationTab, saveAssistantTabs,
  targetTabForExternalRequest, type AssistantTab, type AssistantTabsState
} from "./assistantTabs";
import {
  SimilarQuestionConfigCard, SimilarQuestionsBoard, buildSimilarQuestionPrompt, parseSimilarQuestionPrompt, rememberSimilarConfig,
  rememberedSimilarConfig, similarConfigFromPlan, similarQuestionExternalText, similarSlots,
  type SimilarQuestionConfig, type SimilarQuestionTarget, type SimilarQuestionsCardCallbacks, type SimilarSessionPlan
} from "./SimilarQuestions";

export interface AssistantPanelRequest {
  id: number;
  text: string;
  draft?: boolean;
  activeDocument?: string;
  question?: { id: string; label: string | null };
  /** Opens the lightweight similar-question configuration card for this mother question. */
  similarTarget?: SimilarQuestionTarget;
  /** Sent as the message's pictures. */
  images?: File[];
  selection?: AssistantSelection;
  /** The places framed on the original beside the paper, to read in place of what they stand for: one picture each. */
  sourceFrames?: AssistantSourceFrame[];
  /** Told how the run this request starts ends for one document. */
  follow?: AssistantRunFollow;
  /** The ticked questions go along again and the message box takes the focus; nothing is sent or written. */
  attachPicks?: boolean;
  /** Attach to the current draft, just as when dragging this file from the tree. */
  attachSkill?: AssistantAttachmentRef;
}

export interface AssistantPanelProps {
  active: boolean;
  workspaceRoot: string | null;
  /** Workspace-relative folders with a SKILL.md: their other files are the skill's samples, not skills. */
  skillFolders?: readonly string[];
  skillPackages?: SkillPackages;
  context: AssistantUiContext;
  /** The active editor can be clicked again without changing the selected question or box. */
  paper?: HTMLElement;
  /** Increment to focus the message box. */
  focusRequest: number;
  /**
   * A request made elsewhere, sent once: a question's ChalkLee AI menu names its own document and question, and a
   * picture's "识别题目" its document, the picture and where it is; others (such as the tag tree) go with the current
   * context. A draft is only written into the message box.
   */
  request?: AssistantPanelRequest | null;
  /** Changes after the AI settings dialog closes, to re-read whether a model is configured. */
  settingsRevision: number;
  /** Where the caret or selection is in the open paper, read when a message is sent. */
  describeSelection?(): AssistantSelection | null;
  onOpenSettings(page?: "ai" | "search" | "mcp"): void;
  onOpenDocument(path: string, questionId?: string): void;
  /** Lists a search's questions in the library, keeping the conversation open. */
  onShowSearch(search: AssistantQuestionSearch): void;
  /** Callbacks for candidate similar-question cards (basket, question bank, paper insertion). */
  similarCallbacks?: SimilarQuestionsCardCallbacks;
  /** Window state beyond the context that tailors the empty conversation's suggestions. */
  suggestionHints?: AssistantSuggestionHints;
}

const STEP_ICONS: Record<string, LucideIcon> = {
  workspace_list: FolderTree, workspace_search: Search, workspace_create_folder: FolderPlus, document_show: FileText, document_versions: History, document_outline: FileText,
  document_questions: BookOpen, document_create: FilePlus2, content_insert: ListPlus, question_update: PencilLine, content_update: SquarePen, content_delete: Trash2, content_move: ArrowUpDown,
  document_style_read: Palette, document_style_update: Palette, document_preview: Eye, document_ocr: ScanText, document_export: FileDown, file_move: FolderInput, file_copy: Copy, file_trash: Trash2,
  file_organize: Folders, question_search: Search, question_fill_answers: PencilLine, similar_questions: CopyPlus, question_basket: ShoppingBasket, question_insert: ListPlus, question_tags: Tags, conversion_start: RefreshCw, conversion_status: RefreshCw, conversion_tasks: RefreshCw,
  web_search: Globe, codemode: SquareCode, memory: Brain
};

/** Splits the newest-first history into calendar buckets, so rows need no time of their own. */
export function historyGroups<T extends { updatedAt: number }>(items: T[], now = Date.now()) {
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const start = today.getTime(), day = 86_400_000;
  const label = (time: number) => time >= start ? "今天" : time >= start - day ? "昨天" : time >= start - 6 * day ? "最近 7 天" : "更早";
  const groups: Array<{ label: string; items: T[] }> = [];
  for (const item of items) {
    const name = label(item.updatedAt), last = groups.at(-1);
    if (last?.label === name) last.items.push(item);
    else groups.push({ label: name, items: [item] });
  }
  return groups;
}

const NO_SKILL_FOLDERS: readonly string[] = [];

/** A file's path inside the workspace, with forward slashes, as tools and messages name it. */
function workspaceChildPath(root: string | null, file: string) {
  const normalized = file.replace(/\\/g, "/"), base = root?.replace(/\\/g, "/").replace(/\/+$/, "");
  return root && base !== undefined && normalized.startsWith(`${base}/`) ? normalized.slice(base.length + 1) : null;
}

function workspaceRelative(root: string | null, file: string) {
  return workspaceChildPath(root, file) ?? file.replace(/\\/g, "/");
}

function joinWorkspaceFile(root: string, relativePath: string) {
  const separator = root.includes("\\") && !root.includes("/") ? "\\" : "/";
  return `${root.replace(/[\\/]+$/, "")}${separator}${relativePath.split("/").join(separator)}`;
}

export function AssistantPanel({ active, workspaceRoot, skillFolders = NO_SKILL_FOLDERS, skillPackages, context, paper, focusRequest, request, settingsRevision, describeSelection, onOpenSettings, onOpenDocument, onShowSearch, similarCallbacks, suggestionHints }: AssistantPanelProps) {
  const assistant = useAssistant(workspaceRoot, active, settingsRevision);
  // Another model added in settings, to try again with when the balance of this one runs out: not one whose balance ran
  // out here already, until settings change.
  const [spent, setSpent] = useState<string[]>([]);
  useEffect(() => setSpent([]), [settingsRevision]);
  const fallback = useMemo(() => assistant.models ? balanceFallback(assistant.models, "assistant", spent) : undefined, [assistant.models, spent]);
  const { status } = assistant;
  const [tabsState, setTabsState] = useState<AssistantTabsState>(() => loadAssistantTabs(workspaceRoot));
  const tabsStateRef = useRef(tabsState);
  tabsStateRef.current = tabsState;
  const [drafts, setDrafts] = useState<ReadonlyMap<string, ComposerDraft>>(new Map());
  const draftsRef = useRef(drafts);
  draftsRef.current = drafts;
  const [similarConfigs, setSimilarConfigs] = useState<ReadonlyMap<string, { target: SimilarQuestionTarget; config: SimilarQuestionConfig }>>(new Map());
  const similarConfigsRef = useRef(similarConfigs);
  similarConfigsRef.current = similarConfigs;
  const [historyOpen, setHistoryOpen] = useState(false);
  const historyButtonRef = useRef<HTMLButtonElement>(null);
  const [tabMenu, setTabMenu] = useState<{ tabId: string; x: number; y: number; anchor: HTMLElement } | null>(null);
  const tabsScrollRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<ComposerHandle>(null);
  const handledFocusRequest = useRef(0);
  const wasActiveRef = useRef(active);
  const followedRun = useRef<ReturnType<typeof assistantRunFollower> | null>(null);
  const followedIdRef = useRef<string | null>(null);

  const activeTab = activeAssistantTab(tabsState);
  const conversation = activeTab.conversationId ? assistant.loaded.get(activeTab.conversationId) ?? null : null;
  const activeActivity = activeTab.conversationId ? assistant.activity.get(activeTab.conversationId) : undefined;
  const running = Boolean(conversation?.running ?? activeActivity?.running);
  const loadingConversation = Boolean(activeTab.conversationId && !conversation);
  const turns = useMemo(() => conversation ? assistantTurns(conversation.messages, conversation.running, conversation.approval, conversation.error, skillFolders, skillPackages) : [],
    [conversation, skillFolders, skillPackages]);
  const configured = status?.configured !== false;
  const disabledReason = !assistant.available ? "ChalkLee AI仅在 ChalkLee 桌面窗口中可用" : !workspaceRoot ? "请先打开工作区" : null;
  const organize = useOrganizeRecords(turns, conversation?.messages.length ?? 0, running);
  const undoActiveRun = useCallback(() => activeTab.conversationId ? assistant.undoRun(activeTab.conversationId) : Promise.resolve(null), [activeTab.conversationId, assistant.undoRun]);
  const redoActiveRun = useCallback(() => activeTab.conversationId ? assistant.redoRun(activeTab.conversationId) : Promise.resolve(null), [activeTab.conversationId, assistant.redoRun]);
  const runUndo = useRunUndo(activeTab.conversationId, conversation?.undoable ?? null, conversation?.redoable ?? null, running, undoActiveRun, redoActiveRun);

  // Switch open tabs when switching workspaces.
  useEffect(() => {
    setTabsState(current => current.root === workspaceRoot ? current : loadAssistantTabs(workspaceRoot));
    setDrafts(new Map());
    setSimilarConfigs(new Map());
    followedRun.current?.stop();
    followedRun.current = null;
    followedIdRef.current = null;
  }, [workspaceRoot]);

  // Persist open tabs per workspace in local storage.
  useEffect(() => {
    if (tabsState.root === workspaceRoot) saveAssistantTabs(tabsState);
  }, [tabsState, workspaceRoot]);

  // Sync tab titles with history summaries and drop restored tabs deleted on disk.
  useEffect(() => {
    if (!workspaceRoot) return;
    const keepIds = new Set<string>([...assistant.loaded.keys(), ...assistant.activity.keys()]);
    setTabsState(current => current.root === workspaceRoot
      ? reconcileAssistantTabs(current, assistant.conversations, keepIds, assistant.listLoaded)
      : current);
  }, [workspaceRoot, assistant.conversations, assistant.listLoaded, assistant.loaded, assistant.activity]);

  // Lazy-load the active tab's conversation from disk when needed.
  useEffect(() => {
    const id = activeTab.conversationId;
    if (!id || assistant.loaded.has(id)) return;
    void assistant.load(id, { silent: !assistant.listLoaded });
  }, [activeTab.conversationId, assistant.loaded, assistant.listLoaded, assistant.load]);

  // Keep the active tab visible as the sidebar narrows.
  useLayoutEffect(() => {
    const container = tabsScrollRef.current;
    if (!container) return;
    const item = Array.from(container.querySelectorAll<HTMLElement>("[data-assistant-tab]"))
      .find(element => element.dataset.assistantTab === activeTab.tabId);
    if (!item) return;
    const reveal = () => item.scrollIntoView({ block: "nearest", inline: "nearest" });
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(container);
    return () => observer.disconnect();
  }, [activeTab.tabId, tabsState.tabs.length]);

  const isTabBusy = useCallback((tab: AssistantTab) => {
    if (!tab.conversationId) return false;
    const state = assistant.activity.get(tab.conversationId);
    const loaded = assistant.loaded.get(tab.conversationId);
    return Boolean(state?.running || state?.waiting || loaded?.running || loaded?.approval);
  }, [assistant.activity, assistant.loaded]);

  const updateDraft = useCallback((tabId: string, updater: (draft: ComposerDraft) => ComposerDraft) => {
    setDrafts(current => {
      const previous = current.get(tabId) ?? EMPTY_DRAFT;
      const next = updater(previous);
      if (next === previous) return current;
      const updated = new Map(current);
      if (!next.text && !next.attachments.files.length && !next.attachments.images.length && !next.excludedDocument && !next.excludedQuestion && !next.excludedPicks) {
        updated.delete(tabId);
      } else {
        updated.set(tabId, next);
      }
      return updated;
    });
  }, []);

  // A removal lasts for one continuous selection. Clear it when the selection leaves, including
  // in background tabs, so returning to the same target starts a new selection.
  useEffect(() => {
    for (const [id, draft] of draftsRef.current) {
      if (!draft.excludedDocument && !draft.excludedQuestion && !draft.excludedPicks) continue;
      const { include } = composerTargets(draft, draftContext(context, draft.scope));
      if (draft.excludedDocument && include.document || draft.excludedQuestion && include.question || draft.excludedPicks && include.picked) {
        updateDraft(id, current => ({
          ...current,
          excludedDocument: include.document ? undefined : current.excludedDocument,
          excludedQuestion: include.question ? undefined : current.excludedQuestion,
          excludedPicks: include.picked ? undefined : current.excludedPicks
        }));
      }
    }
  }, [context, updateDraft]);

  // Pressing the same question again, or selecting new text in one gesture, can leave
  // the editor's published target unchanged. A draft pinned by a menu keeps its own target.
  const hasRemovedSelection = Array.from(drafts.values()).some(draft => draft.excludedQuestion && !draft.scope);
  useEffect(() => {
    if (!paper || !hasRemovedSelection) return;
    const reselect = (event: PointerEvent | globalThis.KeyboardEvent) => {
      if ("button" in event && event.button !== 0) return;
      if ("key" in event && !(event.shiftKey && /^(Arrow|Home|End|Page)/.test(event.key)) && !((event.metaKey || event.ctrlKey) && event.key === "a")) return;
      if ((event.target as Element | null)?.closest("button, input, textarea, [role=button]")) return;
      for (const [id, draft] of draftsRef.current) {
        if (draft.excludedQuestion && !draft.scope) updateDraft(id, current => ({ ...current, excludedQuestion: undefined }));
      }
    };
    paper.addEventListener("pointerup", reselect, true);
    paper.addEventListener("keyup", reselect, true);
    return () => {
      paper.removeEventListener("pointerup", reselect, true);
      paper.removeEventListener("keyup", reselect, true);
    };
  }, [paper, hasRemovedSelection, updateDraft]);

  // Reopen a closed conversation waiting for approval when the teacher opens the panel.
  useEffect(() => {
    const opening = active && !wasActiveRef.current;
    wasActiveRef.current = active;
    if (!opening) return;
    const current = activeAssistantTab(tabsStateRef.current);
    if (current.conversationId && assistant.activity.get(current.conversationId)?.waiting) return;
    const openIds = new Set(tabsStateRef.current.tabs.flatMap(tab => tab.conversationId ? [tab.conversationId] : []));
    const waitingIds = [...assistant.activity.entries()].filter(([, state]) => state.waiting).map(([id]) => id);
    const targetId = waitingIds.find(id => !openIds.has(id)) ?? waitingIds[0];
    if (!targetId) return;
    const title = assistant.loaded.get(targetId)?.title ?? assistant.conversations.find(item => item.id === targetId)?.title ?? NEW_ASSISTANT_TAB_TITLE;
    setTabsState(state => ensureAssistantTab(state, targetId, title));
    if (!assistant.loaded.has(targetId)) void assistant.load(targetId);
  }, [active, assistant.activity, assistant.loaded, assistant.conversations, assistant.load]);

  useEffect(() => {
    if (!active || !focusRequest || focusRequest === handledFocusRequest.current) return;
    handledFocusRequest.current = focusRequest;
    composerRef.current?.focus();
  }, [active, focusRequest]);
  useEffect(() => { if (!active) setHistoryOpen(false); }, [active]);
  useEffect(() => { setTabMenu(null); }, [active, workspaceRoot]);

  const sendToTab = useCallback((
    tab: AssistantTab,
    text: string,
    scoped: AssistantUiContext,
    images: AssistantImage[] = [],
    follow?: boolean
  ) => {
    const sent = assistant.send(tab.conversationId, text, scoped, images, (id, title) => {
      if (follow) followedIdRef.current = id;
      setTabsState(current => bindAssistantTabConversation(current, tab.tabId, id, title));
    });
    if (follow && tab.conversationId) followedIdRef.current = tab.conversationId;
    return sent;
  }, [assistant]);

  /** What goes along with a message: what the chips leave in, and where a request from elsewhere pointed, if it did. */
  const scopedContext = useCallback((includeContext: ComposerInclude, attachments: ComposerAttachments, scope?: DraftScope): AssistantUiContext => {
    const base = draftContext(context, scope);
    const pointing = includeContext.document && includeContext.question;
    return {
      ...includedContext(base, includeContext),
      attachedFiles: attachments.files,
      // Removing the selection's chip leaves out the caret too; a bare caret has no chip and always goes along.
      selection: !pointing ? null : scope ? scope.selection ?? null
        : base.place !== "library" && base.activeDocument?.kind === "chalklee" ? describeSelection?.() ?? null : null
    };
  }, [context, describeSelection]);

  const send = useCallback((text: string, includeContext: ComposerInclude, attachments: ComposerAttachments = NO_ATTACHMENTS, scope?: DraftScope) => {
    const scoped = scopedContext(includeContext, attachments, scope);
    const activeTabNow = activeAssistantTab(tabsStateRef.current);
    setSimilarConfigs(current => {
      if (!current.has(activeTabNow.tabId)) return current;
      const updated = new Map(current);
      updated.delete(activeTabNow.tabId);
      return updated;
    });
    const sent = sendToTab(activeTabNow, text, scoped, attachments.images);
    // If a selected skill moved, leave the question in place so the teacher can replace the chip.
    const draft = attachments.files.some(file => file.skill) && draftsRef.current.get(activeTabNow.tabId);
    if (draft) void sent.then(id => {
      if (!id && tabsStateRef.current.root === scoped.workspaceRoot && tabsStateRef.current.tabs.some(tab => tab.tabId === activeTabNow.tabId)) {
        updateDraft(activeTabNow.tabId, current => current === EMPTY_DRAFT ? draft : current);
      }
    });
  }, [scopedContext, sendToTab, updateDraft]);

  const openNewTab = useCallback(() => {
    setTabsState(current => newAssistantTab(current));
    setHistoryOpen(false);
    requestAnimationFrame(() => composerRef.current?.focus());
  }, []);

  const selectTab = useCallback((tabId: string) => {
    setTabsState(current => current.activeTabId === tabId ? current : { ...current, activeTabId: tabId });
    setHistoryOpen(false);
  }, []);

  const hasTabDraft = useCallback((tab: AssistantTab) =>
    draftHasContent(draftsRef.current.get(tab.tabId)) || similarConfigsRef.current.has(tab.tabId), []);

  function openTabMenu(tab: AssistantTab, event: React.MouseEvent<HTMLDivElement> | KeyboardEvent<HTMLDivElement>) {
    event.preventDefault();
    event.stopPropagation();
    if (tabsState.tabs.length === 1 && !tab.conversationId) return;
    const anchor = event.currentTarget;
    const rect = anchor.getBoundingClientRect();
    const point = "clientX" in event && (event.clientX || event.clientY) ? { x: event.clientX, y: event.clientY }
      : { x: rect.left + 16, y: rect.bottom };
    setHistoryOpen(false);
    setTabMenu({ tabId: tab.tabId, anchor, ...point });
  }

  function closeTabs(target: AssistantTab, mode: "one" | "others" | "all" = "one") {
    const closing = mode === "one" ? [target] : mode === "others" ? tabsState.tabs.filter(tab => tab.tabId !== target.tabId) : tabsState.tabs;
    if (mode !== "one" && closing.some(hasTabDraft)) {
      const action = mode === "all" ? "关闭全部标签页" : "关闭其他标签页";
      if (!window.confirm(`有未发送的草稿，确定放弃草稿并${action}吗？`)) return;
    }
    if (mode === "all") {
      setTabsState(createInitialAssistantTabs(workspaceRoot));
      setHistoryOpen(false);
      requestAnimationFrame(() => composerRef.current?.focus());
    } else if (mode === "others") {
      setTabsState({ ...tabsState, tabs: [target], activeTabId: target.tabId });
    } else {
      setTabsState(current => closeAssistantTab(current, target.tabId));
    }
    function withoutClosed<T>(current: ReadonlyMap<string, T>) {
      if (!current.size) return current;
      if (mode === "all") return new Map<string, T>();
      const updated = new Map(current);
      for (const tab of closing) updated.delete(tab.tabId);
      return updated.size === current.size ? current : updated;
    }
    setDrafts(withoutClosed);
    setSimilarConfigs(withoutClosed);
    assistant.unload(closing.flatMap(tab => tab.conversationId && !isTabBusy(tab) && followedIdRef.current !== tab.conversationId
      ? [tab.conversationId] : []));
  }

  const openFromHistory = useCallback((id: string) => {
    setHistoryOpen(false);
    const title = assistant.loaded.get(id)?.title ?? assistant.conversations.find(item => item.id === id)?.title ?? NEW_ASSISTANT_TAB_TITLE;
    const current = activeAssistantTab(tabsStateRef.current);
    const willReplace = !tabsStateRef.current.tabs.some(tab => tab.conversationId === id) && current && !isTabBusy(current);
    setTabsState(state => openAssistantTab(state, id, title, isTabBusy));
    if (willReplace) {
      setDrafts(map => {
        if (!map.has(current.tabId)) return map;
        const updated = new Map(map);
        updated.delete(current.tabId);
        return updated;
      });
    }
    if (!assistant.loaded.has(id)) void assistant.load(id);
  }, [assistant, isTabBusy]);

  const deleteConversation = useCallback((id: string) => {
    void assistant.remove(id).then(removed => {
      if (!removed) return;
      const tab = tabsStateRef.current.tabs.find(item => item.conversationId === id);
      setTabsState(state => removeConversationTab(state, id));
      if (tab) {
        setDrafts(map => {
          if (!map.has(tab.tabId)) return map;
          const updated = new Map(map);
          updated.delete(tab.tabId);
          return updated;
        });
      }
    });
  }, [assistant]);

  const onTabsWheel = useCallback((event: ReactWheelEvent<HTMLDivElement>) => {
    const strip = tabsScrollRef.current;
    if (!strip || strip.scrollWidth <= strip.clientWidth) return;
    if (Math.abs(event.deltaY) > Math.abs(event.deltaX)) {
      strip.scrollLeft += event.deltaY;
    }
  }, []);

  // History list includes live running/waiting conversations not yet flushed to index.json.
  const historyConversations = useMemo<AssistantConversationSummary[]>(() => {
    const merged = new Map<string, AssistantConversationSummary>(assistant.conversations.map(item => [item.id, item]));
    for (const [id, item] of assistant.loaded) {
      if (item.messages.length || item.running || item.approval) {
        merged.set(id, { id, title: item.title, createdAt: item.createdAt, updatedAt: item.updatedAt });
      }
    }
    return [...merged.values()].sort((a, b) => b.updatedAt - a.updatedAt);
  }, [assistant.conversations, assistant.loaded]);

  // Workspace files and folders travel as references. Only pictures can be added from outside.
  const [dropHint, setDropHint] = useState<"add" | "import" | null>(null);
  const attachment = useCallback((entry: AssistantAttachmentRef): AssistantAttachmentRef | null => {
    const relative = workspaceChildPath(workspaceRoot, entry.path);
    if (!relative || /[\r\n]/.test(relative) || relative.split("/").some(part => !part || part.startsWith("."))) return null;
    if (entry.kind === "directory") {
      const file = skillPackages?.get(relative);
      return file ? { path: file.path, name: file.name, kind: file.extension, skill: file.skill?.displayName } : entry;
    }
    // Derive the role from this workspace, never from data supplied by the drag source.
    return { path: entry.path, name: entry.name, kind: entry.kind, skill: skillAt(relative, skillFolders, skillPackages)?.name };
  }, [workspaceRoot, skillFolders, skillPackages]);
  const dropKind = (event: DragEvent) => event.dataTransfer.types.some(type => type === WORKSPACE_ENTRY_DRAG_TYPE || type === WORKSPACE_FILE_DRAG_TYPE) ? "add"
    : assistantDragKind(event.dataTransfer) === "images" ? "add" : assistantDragKind(event.dataTransfer) ? "import" : null;
  const onDragOver = (event: DragEvent) => {
    const kind = dropKind(event);
    if (!kind) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = kind === "add" && !disabledReason ? "copy" : "none";
    setDropHint(kind);
  };
  const onDrop = (event: DragEvent) => {
    const kind = dropKind(event);
    if (!kind) return;
    event.preventDefault();
    setDropHint(null);
    if (kind === "import") { assistant.showNotice("PDF、Word 等文件请先拖到左侧目录导入，再从目录拖进对话。"); return; }
    if (disabledReason) return;
    const entries = readWorkspaceEntryDrag(event.dataTransfer);
    if (!entries.length) { composerRef.current?.attach([], Array.from(event.dataTransfer.files)); return; }
    const files = entries.flatMap(entry => attachment(entry) ?? []);
    if (files.length !== entries.length) assistant.showNotice("只能添加当前工作区里的文件和文件夹。");
    composerRef.current?.attach(files, []);
  };

  // The request names its own question: the paper's selection may not have reached the context yet.
  const handledRequest = useRef(0);
  useEffect(() => {
    const id = followedIdRef.current;
    if (!id) return;
    followedRun.current?.update(assistant.loaded.get(id) ?? null);
  }, [assistant.loaded]);
  useEffect(() => {
    // Wait for the model status, so an unconfigured app keeps the words instead of failing.
    if (!active || !request || request.id === handledRequest.current || (!status && !disabledReason)) return;
    handledRequest.current = request.id;
    if (request.attachSkill) {
      const file = attachment(request.attachSkill);
      if (!file?.skill) { assistant.showNotice("这个技能已不在原处，请重新选择。"); return; }
      setHistoryOpen(false);
      composerRef.current?.attach([file], []);
      return;
    }
    if (request.attachPicks) {
      // Stays on the conversation in view: the ticks are a chip above whatever is being written there.
      updateDraft(activeAssistantTab(tabsStateRef.current).tabId, current => current.excludedPicks ? { ...current, excludedPicks: undefined } : current);
      requestAnimationFrame(() => composerRef.current?.focus());
      return;
    }
    const nextTabs = targetTabForExternalRequest(tabsStateRef.current, hasTabDraft);
    if (nextTabs !== tabsStateRef.current) setTabsState(nextTabs);
    const targetTab = activeAssistantTab(nextTabs);
    if (request.similarTarget) {
      const target = request.similarTarget;
      setSimilarConfigs(current => new Map(current).set(targetTab.tabId, { target, config: rememberedSimilarConfig() }));
      request.follow?.onEnded(false);
      return;
    }
    // Without a model, or for open-ended drafts, the words and picture wait in the message box, still about the question
    // or picture they were asked on, to be sent once there is a model or handed to an AI app outside ChalkLee.
    if (request.draft || disabledReason || !configured) {
      const scope: DraftScope | undefined = request.activeDocument && (request.question || request.selection) ? {
        activeDocument: requestDocument(context, request.activeDocument),
        selectedQuestion: request.question ?? null,
        selection: request.selection ?? null,
        pointedAt: !request.question && request.selection ? { kind: "text" } : null
      } : undefined;
      updateDraft(targetTab.tabId, current => ({
        ...current,
        text: request.text,
        scope,
        ...(request.activeDocument || request.question ? { excludedDocument: undefined, excludedQuestion: undefined } : {})
      }));
      if (request.images?.length && !disabledReason) {
        void Promise.all(request.images.map(image => prepareAssistantImage(image))).then(prepared => {
          updateDraft(targetTab.tabId, current => current.attachments.images.length >= ASSISTANT_IMAGE_LIMIT
            ? current
            : { ...current, attachments: { ...current.attachments, images: [...current.attachments.images, ...prepared].slice(0, ASSISTANT_IMAGE_LIMIT) } });
        }).catch(error => assistant.showNotice(error instanceof Error ? error.message : "无法读取这张图片。"));
      }
      requestAnimationFrame(() => composerRef.current?.focusEnd(request.text.length));
      request.follow?.onEnded(false);
      return;
    }
    followedRun.current?.stop();
    followedIdRef.current = null;
    followedRun.current = request.follow ? assistantRunFollower(request.follow) : null;
    const follow = Boolean(request.follow);
    if (!request.activeDocument || !request.question && !request.selection && !request.sourceFrames) {
      sendToTab(targetTab, request.text, context, [], follow);
      return;
    }
    const activeDocument = requestDocument(context, request.activeDocument);
    const scoped: AssistantUiContext = { ...context, place: "documents", questionLibrary: null, activeDocument, selectedQuestion: request.question ?? null, selection: request.selection ?? null, ...(request.sourceFrames ? { sourceFrames: request.sourceFrames } : {}), pickedQuestions: [], pickedTotal: undefined };
    if (!request.images?.length) { sendToTab(targetTab, request.text, scoped, [], follow); return; }
    void Promise.all(request.images.map(image => prepareAssistantImage(image))).then(images => sendToTab(targetTab, request.text, scoped, images, follow))
      .catch(error => assistant.showNotice(error instanceof Error ? error.message : "无法读取这张图片。"));
  }, [active, request, status, disabledReason, configured, context, assistant, sendToTab, updateDraft, hasTabDraft, attachment]);

  const openLink = useCallback((href: string) => {
    const link = parseAssistantDocumentLink(href);
    if (link) onOpenDocument(link.path, link.questionId);
    else if (/^https?:/i.test(href)) window.open(href, "_blank", "noopener");
  }, [onOpenDocument]);

  const activeDraft = drafts.get(activeTab.tabId) ?? EMPTY_DRAFT;
  const activeSimilarConfig = similarConfigs.get(activeTab.tabId) ?? null;
  const clearActiveSimilarConfig = useCallback(() => {
    setSimilarConfigs(current => {
      if (!current.has(activeTab.tabId)) return current;
      const updated = new Map(current);
      updated.delete(activeTab.tabId);
      return updated;
    });
  }, [activeTab.tabId]);
  const submitActiveSimilarConfig = useCallback(() => {
    const entry = similarConfigsRef.current.get(activeTab.tabId);
    if (!entry || disabledReason || !configured) return;
    rememberSimilarConfig(entry.config);
    const text = buildSimilarQuestionPrompt(entry.config, entry.target, workspaceRelative(workspaceRoot, entry.target.filePath));
    const openDoc = context.openDocuments.find(item => item.path === entry.target.filePath);
    const activeDocument = context.activeDocument?.path === entry.target.filePath
      ? context.activeDocument
      : openDoc ? { ...openDoc, dirty: false }
        : { path: entry.target.filePath, name: `${entry.target.documentTitle}.chalklee`, kind: "chalklee" as const, dirty: false };
    const scoped: AssistantUiContext = {
      ...context,
      place: "documents",
      questionLibrary: null,
      activeDocument,
      selectedQuestion: { id: entry.target.questionId, label: entry.target.label },
      selection: null,
      pickedQuestions: [],
      pickedTotal: undefined
    };
    clearActiveSimilarConfig();
    sendToTab(activeAssistantTab(tabsStateRef.current), text, scoped);
  }, [activeTab.tabId, clearActiveSimilarConfig, configured, context, disabledReason, sendToTab, workspaceRoot]);
  /** Asks again in a new tab, starting from what this tab asked for. */
  const adjustSimilar = useCallback((plan: SimilarSessionPlan) => {
    if (!plan.location || !workspaceRoot) return;
    const target: SimilarQuestionTarget = {
      filePath: joinWorkspaceFile(workspaceRoot, plan.location.relativePath),
      documentTitle: plan.documentTitle,
      questionId: plan.location.questionId,
      label: plan.label
    };
    const nextTabs = targetTabForExternalRequest(tabsStateRef.current, hasTabDraft);
    if (nextTabs !== tabsStateRef.current) setTabsState(nextTabs);
    const targetTab = activeAssistantTab(nextTabs);
    setSimilarConfigs(current => new Map(current).set(targetTab.tabId, { target, config: similarConfigFromPlan(plan) }));
  }, [workspaceRoot, hasTabDraft]);
  const replaceSimilar = useCallback((slot: number, direction: string) => {
    send(`第 ${slot} 道换一道，仍按“${direction}”出`, { document: false, question: false, picked: false });
  }, [send]);
  const onActiveDraftChange = useCallback((updater: (draft: ComposerDraft) => ComposerDraft) => {
    updateDraft(activeTab.tabId, updater);
  }, [activeTab.tabId, updateDraft]);

  // Without a model, what is asked here goes to an AI app outside ChalkLee: the words, and what goes along with them by
  // path and id, copied to paste there. Read when copying (the hand-off keeps the latest of these actions), which may
  // wait for the connection to be turned on.
  const [handOffFailure, setHandOffFailure] = useState("");
  const composerHandOff = useExternalHandOff({
    ...windowConnectionActions,
    onCopyInstruction: async () => {
      const tabId = activeTab.tabId;
      const draft = draftsRef.current.get(tabId) ?? EMPTY_DRAFT;
      if (!draft.text.trim()) throw new Error(`先写下要交给${EXTERNAL}做的事。`);
      const sent = scopedContext(composerTargets(draft, draftContext(context, draft.scope)).include, draft.attachments, draft.scope);
      await window.chalkLee.copyText(externalRequestText(draft.text, sent, file => workspaceRelative(workspaceRoot, file), draft.attachments.images.length));
      // Handed over like a message sent: the box is ready for the next one.
      updateDraft(tabId, () => EMPTY_DRAFT);
    },
    onSetUpAgent: () => onOpenSettings("mcp")
  }, setHandOffFailure);
  const similarHandOff = useExternalHandOff({
    ...windowConnectionActions,
    onCopyInstruction: async () => {
      const tabId = activeTab.tabId;
      const entry = similarConfigsRef.current.get(tabId);
      if (!entry) return;
      await window.chalkLee.copyText(similarQuestionExternalText(entry.config, entry.target, workspaceRelative(workspaceRoot, entry.target.filePath)));
      rememberSimilarConfig(entry.config);
      setSimilarConfigs(current => {
        if (current.get(tabId) !== entry) return current;
        const updated = new Map(current);
        updated.delete(tabId);
        return updated;
      });
    },
    onSetUpAgent: () => onOpenSettings("mcp")
  }, setHandOffFailure);
  const handedOff = composerHandOff.handedOff || similarHandOff.handedOff;
  // Where to paste stays said until the teacher writes or asks for something else.
  const { setHandedOff: setComposerHandedOff } = composerHandOff, { setHandedOff: setSimilarHandedOff } = similarHandOff;
  const askedRef = useRef({ text: activeDraft.text, similar: activeSimilarConfig });
  useEffect(() => {
    const before = askedRef.current;
    askedRef.current = { text: activeDraft.text, similar: activeSimilarConfig };
    if (!(activeDraft.text && activeDraft.text !== before.text) && !(activeSimilarConfig && activeSimilarConfig !== before.similar)) return;
    setComposerHandedOff(false); setSimilarHandedOff(false); setHandOffFailure("");
  }, [activeDraft.text, activeSimilarConfig, setComposerHandedOff, setSimilarHandedOff]);
  const composerContext = useMemo(() => draftContext(context, activeDraft.scope), [context, activeDraft.scope]);
  const { include } = composerTargets(activeDraft, composerContext);
  // Suggestions use the same chips as typing a message, without replacing an unsent draft's words.
  const pickSuggestion = useCallback((text: string) => {
    if (configured) {
      send(text, include, activeDraft.attachments, activeDraft.scope);
      updateDraft(activeTab.tabId, current => ({ ...EMPTY_DRAFT, text: current.text }));
      return;
    }
    updateDraft(activeTab.tabId, current => ({ ...current, text }));
    requestAnimationFrame(() => composerRef.current?.focusEnd(text.length));
  }, [activeTab.tabId, configured, send, updateDraft, include, activeDraft]);

  return (
    <section className="assistant-panel" aria-label="ChalkLee AI" onDragOver={onDragOver} onDrop={onDrop}
      onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropHint(null); }}>
      {dropHint ? <div className={`assistant-drop-hint${dropHint === "import" || disabledReason ? " rejected" : ""}`} aria-hidden="true">
        <span>{dropHint === "import" ? "PDF、Word 等文件请先拖到左侧目录导入" : disabledReason ?? "松手添加到对话"}</span>
      </div> : null}
      <header className="question-pane-header assistant-header">
        <div ref={tabsScrollRef} className="assistant-tabs" role="tablist" aria-label="对话标签页" onWheel={onTabsWheel}>
          {tabsState.tabs.map(tab => {
            const isActive = tab.tabId === activeTab.tabId;
            const tabLoaded = tab.conversationId ? assistant.loaded.get(tab.conversationId) : null;
            const tabState = tab.conversationId ? assistant.activity.get(tab.conversationId) : null;
            const tabRunning = Boolean(tabState?.running || tabLoaded?.running);
            const tabWaiting = Boolean(tabState?.waiting || tabLoaded?.approval);
            const displayTitle = tabLoaded?.title || tab.title || NEW_ASSISTANT_TAB_TITLE;
            const canClose = tabsState.tabs.length > 1 || tab.conversationId !== null;
            return (
              <div
                key={tab.tabId}
                data-assistant-tab={tab.tabId}
                className={`assistant-tab ${isActive ? "active" : "secondary"}${canClose ? " closable" : ""}`}
                onContextMenu={event => openTabMenu(tab, event)}
                onKeyDown={event => {
                  if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) openTabMenu(tab, event);
                }}
                onMouseDown={event => { if (event.button === 1 && canClose) event.preventDefault(); }}
                onAuxClick={event => { if (event.button === 1 && canClose) { event.preventDefault(); closeTabs(tab); } }}
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  aria-haspopup={canClose ? "menu" : undefined}
                  aria-expanded={canClose ? tabMenu?.tabId === tab.tabId : undefined}
                  className="assistant-tab-target"
                  title={displayTitle}
                  onClick={() => selectTab(tab.tabId)}
                >
                  <span className={`assistant-tab-icon${tabRunning ? " is-working" : ""}`} aria-hidden="true">
                    <RailSectionIcon section="ai" size={14} />
                    {tabWaiting ? <span className="assistant-tab-dot" /> : null}
                  </span>
                  <span className="assistant-tab-title">{displayTitle}</span>
                </button>
                {canClose ? (
                  <button
                    type="button"
                    className="assistant-tab-close"
                    title={`关闭 ${displayTitle}`}
                    aria-label={`关闭 ${displayTitle}`}
                    onClick={event => { event.stopPropagation(); closeTabs(tab); }}
                  >
                    <X size={12} />
                  </button>
                ) : null}
                {canClose && tabMenu?.tabId === tab.tabId ? <AppContextMenu x={tabMenu.x} y={tabMenu.y} label="对话标签页操作"
                  items={[
                    { value: "close", label: "关闭此标签页", icon: <X size={14} />, onSelect: () => closeTabs(tab) },
                    { value: "others", label: "关闭其他标签页", icon: <PanelTopClose size={14} />, disabled: tabsState.tabs.length < 2, onSelect: () => closeTabs(tab, "others") },
                    { value: "all", label: "关闭全部标签页", icon: <ListX size={14} />, disabled: tabsState.tabs.length < 2, onSelect: () => closeTabs(tab, "all") }
                  ]}
                  onClose={restore => {
                    setTabMenu(null);
                    if (restore) tabMenu.anchor.querySelector<HTMLElement>('[role="tab"]')?.focus({ preventScroll: true });
                  }} /> : null}
              </div>
            );
          })}
        </div>
        <div className="assistant-header-actions">
          <button type="button" className="question-bank-icon-button" title="新对话" aria-label="新对话" disabled={!workspaceRoot || !activeTab.conversationId}
            onClick={openNewTab}><Plus size={16} /></button>
          <button ref={historyButtonRef} type="button" className={`question-bank-icon-button${historyOpen ? " active" : ""}`} title="历史对话" aria-label="历史对话"
            aria-haspopup="menu" aria-expanded={historyOpen} disabled={!workspaceRoot} onClick={() => setHistoryOpen(open => !open)}><History size={15} /></button>
        </div>
        {historyOpen ? <AssistantHistory conversations={historyConversations} currentId={activeTab.conversationId} activity={assistant.activity} anchor={historyButtonRef}
          onSelect={openFromHistory}
          onDelete={deleteConversation}
          onClose={() => { setHistoryOpen(false); historyButtonRef.current?.focus(); }} /> : null}
      </header>

      <AssistantMessages scrollKey={activeTab.conversationId ?? activeTab.tabId} loading={loadingConversation} turns={turns} running={running}
        approval={conversation?.approval ?? null} activity={conversation?.activity ?? null} requestedAt={conversation?.requestedAt ?? null}
        empty={loadingConversation ? null : activeSimilarConfig ? (
          <SimilarQuestionConfigCard
            target={activeSimilarConfig.target}
            config={activeSimilarConfig.config}
            disabled={Boolean(disabledReason)}
            handOff={configured ? undefined : similarHandOff}
            onChange={next => setSimilarConfigs(current => new Map(current).set(activeTab.tabId, { target: activeSimilarConfig.target, config: next }))}
            onSubmit={submitActiveSimilarConfig}
            onCancel={clearActiveSimilarConfig}
          />
        ) : <AssistantEmpty suggestions={assistantSuggestions(includedContext(composerContext, include), suggestionHints)} disabled={Boolean(disabledReason)} onPick={pickSuggestion} />}
        onApprove={(id, allow) => assistant.approve(activeTab.conversationId, id, allow)} onRetry={() => assistant.retry(activeTab.conversationId)}
        retryWith={fallback && { name: fallback.name, retry: () => {
          const from = assistant.models?.current?.serviceId;
          if (from) setSpent(list => list.includes(from) ? list : [...list, from]);
          void assistant.selectModel(fallback.serviceId, fallback.model).then(chosen => { if (chosen) assistant.retry(activeTab.conversationId); });
        } }}
        onOpenSettings={onOpenSettings} onOpenDocument={onOpenDocument} onShowSearch={onShowSearch} onLink={openLink}
        organize={organize} runUndo={runUndo} similarCallbacks={similarCallbacks}
        canAsk={!running && !disabledReason && configured} onReplaceSimilar={replaceSimilar} onAdjustSimilar={adjustSimilar} />

      <footer className="assistant-footer">
        {assistant.notice ? <div className="assistant-notice" role="alert"><CircleAlert size={14} /><span>{assistant.notice}</span>
          <button type="button" className="question-bank-icon-button" aria-label="关闭提示" onClick={assistant.clearNotice}><X size={13} /></button></div> : null}
        {/* No model: set one up, or write what to do and hand it to an AI app outside ChalkLee from the message box. */}
        {!configured && !disabledReason ? <div className={`assistant-setup${handOffFailure ? " has-error" : ""}`} role="status">
          {handOffFailure ? <CircleAlert size={15} aria-hidden="true" /> : handedOff ? <Check size={15} aria-hidden="true" /> : <Settings size={15} aria-hidden="true" />}
          <span>{handOffFailure || (handedOff ? `已复制，粘贴到 WorkBuddy 等${EXTERNAL}中发送，由它来做` : `接上 AI 大模型即可对话，也可以把要做的事交给${EXTERNAL}`)}</span>
          {handedOff ? <button type="button" className="assistant-setup-link" onClick={() => onOpenSettings("mcp")}>如何接入</button>
            : <button type="button" className="assistant-setup-action" onClick={() => onOpenSettings()}>去设置<ChevronRight size={13} aria-hidden="true" /></button>}
        </div> : null}
        <AssistantComposer ref={composerRef} draft={activeDraft} onDraftChange={onActiveDraftChange} context={composerContext} running={running}
          modelPicker={configured && assistant.models?.current ? <AssistantModelPicker services={assistant.models} onSelect={assistant.selectModel}
            onSelectReasoning={assistant.selectReasoning} onManage={() => onOpenSettings()} /> : null}
          handOff={configured || disabledReason ? undefined : composerHandOff}
          disabledReason={disabledReason} onSend={send} onStop={() => assistant.stop(activeTab.conversationId)} onNotice={assistant.showNotice} />
      </footer>
      {composerHandOff.prompt}
      {similarHandOff.prompt}
    </section>
  );
}

interface OrganizeCards {
  records: ReadonlyMap<string, OrganizeRecord>;
  /** The conversation is working; an undo waits until it finishes. */
  running: boolean;
  undo(id: string): Promise<void>;
}

/** Records behind the conversation's organisation cards, re-read as the conversation moves on (an undo may come from elsewhere). */
function useOrganizeRecords(turns: AssistantTurn[], messageCount: number, running: boolean): OrganizeCards {
  const [records, setRecords] = useState<ReadonlyMap<string, OrganizeRecord>>(new Map());
  const ids = useMemo(() => organizeIds(turns), [turns]);
  const key = ids.join(",");
  useEffect(() => {
    const api = window.chalkLee.organize;
    if (!api || !key) return;
    let current = true;
    void api.records(key.split(",")).then(found => { if (current) setRecords(new Map(found.map(record => [record.id, record]))); }).catch(() => undefined);
    return () => { current = false; };
  }, [key, messageCount, running]);
  const undo = useCallback(async (id: string) => {
    const api = window.chalkLee.organize;
    if (!api) throw new Error("撤销整理仅在 ChalkLee 桌面窗口中可用。");
    const record = await api.undo(id);
    setRecords(current => new Map(current).set(record.id, record));
  }, []);
  return useMemo(() => ({ records, running, undo }), [records, running, undo]);
}

/* ---------- messages ---------- */

function useOverlayScroll() {
  const scrollerRef = useRef<HTMLDivElement>(null), contentRef = useRef<HTMLDivElement>(null);
  const barXRef = useRef<HTMLDivElement>(null), barYRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!scrollerRef.current || !contentRef.current || !barXRef.current || !barYRef.current) return;
    const controller = attachOverlayScrollbars(scrollerRef.current, contentRef.current, barXRef.current, barYRef.current);
    return () => controller.dispose();
  }, []);
  return { scrollerRef, contentRef, barXRef, barYRef };
}

/** Follow new output while the reader is at the bottom; scrolling up releases it and remembers where each tab sat. */
function useStickToBottom(
  scrollerRef: React.RefObject<HTMLDivElement | null>,
  contentRef: React.RefObject<HTMLDivElement | null>,
  scrollKey: string,
  loading: boolean
) {
  const stuckRef = useRef(true);
  const [stuck, setStuck] = useState(true);
  const savedRef = useRef<Map<string, { top: number; stuck: boolean }>>(new Map());
  const keyRef = useRef(scrollKey);
  keyRef.current = scrollKey;
  const loadingRef = useRef(loading);
  loadingRef.current = loading;
  const update = useCallback((value: boolean) => { stuckRef.current = value; setStuck(value); }, []);
  const toBottom = useCallback((smooth = false) => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    update(true);
    scroller.scrollTo({ top: scroller.scrollHeight, behavior: smooth ? "smooth" : "auto" });
    savedRef.current.set(keyRef.current, { top: scroller.scrollHeight, stuck: true });
  }, [scrollerRef, update]);
  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller || loading) return;
    const saved = savedRef.current.get(scrollKey);
    if (!saved || saved.stuck) {
      update(true);
      scroller.scrollTop = scroller.scrollHeight;
    } else {
      update(false);
      scroller.scrollTop = saved.top;
    }
  }, [scrollerRef, scrollKey, loading, update]);
  useEffect(() => {
    const scroller = scrollerRef.current, content = contentRef.current;
    if (!scroller || !content) return;
    const follow = () => { if (stuckRef.current) scroller.scrollTop = scroller.scrollHeight; };
    const observer = new ResizeObserver(follow);
    observer.observe(content);
    const onScroll = () => {
      if (loadingRef.current) return;
      const atBottom = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 24;
      if (atBottom !== stuckRef.current) update(atBottom);
      savedRef.current.set(keyRef.current, { top: scroller.scrollTop, stuck: atBottom });
    };
    const release = (event: WheelEvent) => { if (event.deltaY < 0 && stuckRef.current) update(false); };
    scroller.addEventListener("scroll", onScroll, { passive: true });
    scroller.addEventListener("wheel", release, { passive: true });
    return () => { observer.disconnect(); scroller.removeEventListener("scroll", onScroll); scroller.removeEventListener("wheel", release); };
  }, [scrollerRef, contentRef, update]);
  return { stuck, toBottom };
}

function AssistantMessages({ scrollKey, loading, turns, running, approval, activity, requestedAt, empty, onApprove, onRetry, retryWith, onOpenSettings, onOpenDocument, onShowSearch, onLink, organize, runUndo, similarCallbacks, canAsk, onReplaceSimilar, onAdjustSimilar }: {
  scrollKey: string; loading: boolean; turns: AssistantTurn[]; running: boolean; approval: AssistantApproval | null; activity: string | null; requestedAt: number | null; empty: ReactNode;
  onApprove(id: string, allow: boolean): void; onRetry(): void; retryWith?: RetryWith; onOpenSettings(page?: "ai" | "search" | "mcp"): void; onOpenDocument(path: string, questionId?: string): void;
  onShowSearch(search: AssistantQuestionSearch): void; onLink(href: string): void; organize: OrganizeCards; runUndo: RunUndo | null; similarCallbacks?: SimilarQuestionsCardCallbacks;
  canAsk: boolean; onReplaceSimilar(slot: number, direction: string): void; onAdjustSimilar(plan: SimilarSessionPlan): void;
}) {
  // A tab opened from 出相似题 shows its candidates first and keeps the conversation to single lines under them.
  const similarPlan = useMemo(() => parseSimilarQuestionPrompt(turns[0]?.user?.text), [turns]);
  const slots = useMemo(() => similarPlan ? similarSlots(turns, similarPlan) : [], [turns, similarPlan]);
  const { scrollerRef, contentRef, barXRef, barYRef } = useOverlayScroll();
  const { stuck, toBottom } = useStickToBottom(scrollerRef, contentRef, scrollKey, loading);
  const lastUserId = turns.findLast(turn => turn.user)?.user?.id;
  const previousUserRef = useRef<{ key: string; userId: string | undefined }>({ key: scrollKey, userId: lastUserId });
  // A new question from the user in the same tab brings the view back to the bottom; switching tabs keeps where it was scrolled.
  useLayoutEffect(() => {
    const previous = previousUserRef.current;
    previousUserRef.current = { key: scrollKey, userId: lastUserId };
    if (previous.key === scrollKey && lastUserId && lastUserId !== previous.userId) toBottom();
  }, [scrollKey, lastUserId, toBottom]);
  return (
    <div className="sidebar-overlay-scroll-shell assistant-messages-shell">
      <div ref={scrollerRef} className="sidebar-overlay-scroll-area assistant-messages" role="log" aria-live="polite" aria-busy={running}>
        <div ref={contentRef} className="sidebar-overlay-scroll-content assistant-messages-content">
          {similarPlan ? <SimilarQuestionsBoard plan={similarPlan} slots={slots} running={running} canAsk={canAsk} callbacks={similarCallbacks}
            onReplace={onReplaceSimilar} onAdjust={similarPlan.location ? () => onAdjustSimilar(similarPlan) : null} /> : null}
          {turns.length ? turns.map((turn, index) => <AssistantTurnView key={turn.id} turn={turn} latest={index === turns.length - 1} approval={turn.active ? approval : null} activity={turn.active ? activity : null}
            since={turn.active ? Math.max(turn.startedAt ?? 0, requestedAt ?? 0) || null : null}
            onApprove={onApprove} onRetry={onRetry} retryWith={retryWith} onOpenSettings={onOpenSettings} onOpenDocument={onOpenDocument} onShowSearch={onShowSearch} onLink={onLink} organize={organize}
            runUndo={index === turns.length - 1 ? runUndo : null} similar={similarPlan ? (index === 0 ? "first" : "later") : null} />) : empty}
        </div>
      </div>
      <div ref={barYRef} className="sidebar-overlay-scrollbar sidebar-overlay-scrollbar-y" aria-hidden="true" />
      <div ref={barXRef} className="sidebar-overlay-scrollbar sidebar-overlay-scrollbar-x" aria-hidden="true" />
      {!stuck && turns.length ? <button type="button" className="assistant-to-bottom" title="回到底部" aria-label="回到底部" onClick={() => toBottom(true)}><ArrowDown size={14} /></button> : null}
    </div>
  );
}

function emptyGreeting() {
  const hour = new Date().getHours();
  if (hour < 5 || hour >= 23) return "夜深了";
  if (hour < 11) return "早上好";
  if (hour < 14) return "中午好";
  if (hour < 18) return "下午好";
  return "晚上好";
}

function AssistantEmpty({ suggestions, disabled, onPick }: { suggestions: AssistantSuggestion[]; disabled: boolean; onPick(text: string): void }) {
  return (
    <div className="assistant-empty">
      <span className="assistant-empty-icon" aria-hidden="true"><RailSectionIcon section="ai" size={40} /></span>
      <strong>{emptyGreeting()}</strong>
      <p>整理资料、修改文档、搜题组卷、调整排版，直接告诉我就行。</p>
      <div className="assistant-suggestions">
        {suggestions.map(item => <button key={item.text} type="button" disabled={disabled} onClick={() => onPick(item.text)}>
          <span className="assistant-suggestion-icon" aria-hidden="true"><item.icon size={14} /></span>
          <span>{item.text}</span>
        </button>)}
      </div>
    </div>
  );
}

const AssistantTurnView = memo(function AssistantTurnView({ turn, latest, approval, activity, since, onApprove, onRetry, retryWith, onOpenSettings, onOpenDocument, onShowSearch, onLink, organize, runUndo, similar }: {
  turn: AssistantTurn; latest: boolean; approval: AssistantApproval | null; activity: string | null;
  /** While the reply is under way, when it was asked for: the time so far counts up under it. */
  since: number | null;
  onApprove(id: string, allow: boolean): void; onRetry(): void; retryWith?: RetryWith; onOpenSettings(page?: "ai" | "search" | "mcp"): void; onOpenDocument(path: string, questionId?: string): void;
  onShowSearch(search: AssistantQuestionSearch): void; onLink(href: string): void; organize: OrganizeCards; runUndo: RunUndo | null;
  /** In a similar-question tab the cards above stand for the work: the first request becomes their top line, the rest are single lines. */
  similar: "first" | "later" | null;
}) {
  // An organisation's confirmation shows on its own card; other confirmations follow the reply.
  const cardApproval = approval && turn.blocks.some(block => block.kind === "organize" && block.step.id === approval.toolCallId) ? approval : null;
  const last = turn.blocks.at(-1);
  const waiting = turn.active && !approval && !activity && !(last?.kind === "text" && last.streaming)
    && !turn.blocks.some(block => block.kind === "steps" && block.steps.some(step => step.status === "running" || step.status === "waiting"));
  // A similar-question tab already leaves out the work; elsewhere a reply that has answered folds it into one line.
  const layout = useMemo(() => similar ? { fold: null, blocks: turn.blocks } : assistantTurnLayout(turn), [turn, similar]);
  return (
    <article className={`assistant-turn${similar ? " similar" : ""}`}>
      {turn.user && similar === "later" ? <p className="assistant-similar-line asked">{turn.user.text}</p>
        : turn.user && !similar ? <UserBubble message={turn.user} /> : null}
      <div className="assistant-reply">
        {layout.fold ? <WorkFold work={layout.fold.blocks} steps={layout.fold.steps} onOpenSettings={onOpenSettings} onOpenDocument={onOpenDocument} onShowSearch={onShowSearch} onLink={onLink} /> : null}
        {layout.blocks.map(block => block.kind === "organize"
          ? <OrganizeCard key={block.id} step={block.step} approval={cardApproval?.toolCallId === block.step.id ? cardApproval : null} organize={organize} onApprove={onApprove} />
          : block.kind === "similarQuestions" || similar && (block.kind === "thinking" || block.kind === "steps")
            ? null
            : similar && block.kind === "text"
              ? <div key={block.id} className="assistant-similar-line"><AssistantMarkdown text={block.text} streaming={block.streaming} onLink={onLink} /></div>
              : <AssistantBlockView key={block.id} block={block} foldSteps={!turn.active} onOpenSettings={onOpenSettings} onOpenDocument={onOpenDocument} onShowSearch={onShowSearch} onLink={onLink} />)}
        {approval && !cardApproval ? <ApprovalCard approval={approval} onDecide={allow => onApprove(approval.id, allow)} /> : null}
        {activity && !approval ? <div className="assistant-activity" role="status"><LoaderCircle size={13} className="assistant-spin" aria-hidden="true" /><span>{activity}</span></div> : null}
        {turn.active && (since || waiting) ? <div className="assistant-turn-progress">
          {waiting ? <span className="assistant-working" aria-label="正在处理"><i /><i /><i /></span> : null}
          {waiting && last?.kind === "steps" && afterQuestionSearch(turn.blocks) ? <span role="status">题库搜索完成，等待 AI 回复</span> : null}
          {since ? <TurnClock since={since} /> : null}
        </div> : null}
        {turn.stopped && !turn.active ? <div className="assistant-stopped">已停止</div> : null}
        {turn.error && !turn.active ? <TurnError message={turn.error} onRetry={onRetry} latest={latest ? turn : undefined} retryWith={retryWith} onOpenSettings={onOpenSettings} /> : null}
        {runUndo && !turn.active ? <RunUndoView undo={runUndo} /> : null}
        {!turn.active ? <TurnActions turn={turn} text={layout.blocks.flatMap(block => block.kind === "text" ? [block.text] : []).join("\n\n")} latest={latest} onRetry={onRetry} /> : null}
      </div>
    </article>
  );
});

interface RunUndo {
  /** Documents the latest run changed that can still be put back. */
  documents: string[];
  /** Documents just put back from this reply that can be restored again. */
  redoDocuments: string[];
  /** Outcome of the latest undo or restore action. */
  result: string | null;
  busy: boolean;
  undo(): void;
  redo(): void;
}

const documentName = (file: string) => `《${file.split("/").pop()!.replace(/\.chalklee$/i, "")}》`;
export function runUndoSummary(
  { restored, skipped }: { restored: string[]; skipped: Array<{ path: string; reason: string }> },
  mode: "undo" | "redo" = "undo"
) {
  const verb = mode === "undo" ? "撤销" : "恢复";
  if (!skipped.length) return `已${verb}`;
  return [restored.length ? `已${verb}对${restored.map(documentName).join("")}的修改` : "", ...skipped.map(item => `${documentName(item.path)}${item.reason}`)].filter(Boolean).join("；");
}

/** The latest run's changes to documents, put back or restored from its reply while nothing has changed them since. */
function useRunUndo(
  conversationId: string | null,
  undoable: string[] | null,
  redoable: string[] | null,
  running: boolean,
  undoRun: () => Promise<{ restored: string[]; skipped: Array<{ path: string; reason: string }> } | null>,
  redoRun: () => Promise<{ restored: string[]; skipped: Array<{ path: string; reason: string }> } | null>
): RunUndo | null {
  const [results, setResults] = useState<ReadonlyMap<string, string>>(new Map());
  const [busyId, setBusyId] = useState<string | null>(null);
  useEffect(() => {
    if (!conversationId || !running) return;
    setResults(current => {
      if (!current.has(conversationId)) return current;
      const updated = new Map(current);
      updated.delete(conversationId);
      return updated;
    });
  }, [conversationId, running]);
  const undo = useCallback(() => {
    if (!conversationId) return;
    const targetId = conversationId;
    setBusyId(targetId);
    void undoRun().then(done => {
      if (done) setResults(current => new Map(current).set(targetId, runUndoSummary(done, "undo")));
    }).finally(() => setBusyId(current => current === targetId ? null : current));
  }, [conversationId, undoRun]);
  const redo = useCallback(() => {
    if (!conversationId) return;
    const targetId = conversationId;
    setBusyId(targetId);
    void redoRun().then(done => {
      if (done) setResults(current => new Map(current).set(targetId, runUndoSummary(done, "redo")));
    }).finally(() => setBusyId(current => current === targetId ? null : current));
  }, [conversationId, redoRun]);
  const result = conversationId ? results.get(conversationId) ?? null : null;
  const busy = Boolean(conversationId && busyId === conversationId);
  return useMemo(() => undoable?.length || redoable?.length || result
    ? { documents: undoable ?? [], redoDocuments: redoable ?? [], result, busy, undo, redo }
    : null, [undoable, redoable, result, busy, undo, redo]);
}

function RunUndoView({ undo }: { undo: RunUndo }) {
  if (undo.redoDocuments.length) {
    const label = undo.redoDocuments.length > 1 ? `恢复对${undo.redoDocuments.map(documentName).join("")}的这次修改` : "恢复这次修改";
    return (
      <div className="assistant-undo-row">
        <button type="button" className="assistant-undo" disabled={undo.busy} title={label} onClick={undo.redo}>
          {undo.busy ? <LoaderCircle size={13} className="assistant-spin" aria-hidden="true" /> : <Redo2 size={13} aria-hidden="true" />}恢复这次修改
        </button>
        <span className="assistant-stopped" role="status">{undo.result ?? "已撤销"}</span>
      </div>
    );
  }
  if (!undo.documents.length) return undo.result ? <div className="assistant-stopped" role="status">{undo.result}</div> : null;
  const button = (
    <button type="button" className="assistant-undo" disabled={undo.busy}
      title={undo.documents.length > 1 ? `把${undo.documents.map(documentName).join("")}恢复到这次修改前` : "把文档恢复到这次修改前"} onClick={undo.undo}>
      {undo.busy ? <LoaderCircle size={13} className="assistant-spin" aria-hidden="true" /> : <Undo2 size={13} aria-hidden="true" />}撤销这次修改
    </button>
  );
  if (!undo.result) return button;
  return (
    <div className="assistant-undo-row">
      {button}
      <span className="assistant-stopped" role="status">{undo.result}</span>
    </div>
  );
}

const duration = (seconds: number) => seconds < 60 ? `${seconds} 秒` : `${Math.floor(seconds / 60)} 分${seconds % 60 ? ` ${seconds % 60} 秒` : ""}`;
const tookTime = (ms: number) => duration(Math.max(1, Math.round(ms / 1000)));

/** The time a reply has taken so far, ticking on each whole second; screen readers are not told every tick. */
function TurnClock({ since }: { since: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      const at = Date.now();
      setNow(at);
      timer = setTimeout(tick, 1000 - Math.max(0, at - since) % 1000);
    };
    tick();
    return () => clearTimeout(timer);
  }, [since]);
  return <span role="timer" aria-live="off">{`用时 ${duration(Math.max(0, Math.floor((now - since) / 1000)))}`}</span>;
}

/** Under a finished reply: copy what it says (not what was folded away), try the latest one again (a failure has its own retry), and the time it took. */
function TurnActions({ turn, text, latest, onRetry }: { turn: AssistantTurn; text: string; latest: boolean; onRetry(): void }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timer);
  }, [copied]);
  const retry = latest && !turn.error;
  const took = turn.startedAt && turn.endedAt && turn.endedAt >= turn.startedAt ? turn.endedAt - turn.startedAt : null;
  if (!text && !retry && took === null) return null;
  return (
    <div className={`assistant-turn-actions${latest ? " latest" : ""}`}>
      {text ? <button type="button" title={copied ? "已复制" : "复制"} aria-label={copied ? "已复制" : "复制回答"}
        onClick={() => void window.chalkLee.copyText(text).then(() => setCopied(true))}>{copied ? <Check size={14} /> : <Copy size={14} />}</button> : null}
      {retry ? <button type="button" title="重试" aria-label="重试" onClick={onRetry}><RotateCcw size={14} /></button> : null}
      {took !== null ? <span title={`完成于 ${new Date(turn.endedAt!).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })}`}>{`用时 ${tookTime(took)}`}</span> : null}
    </div>
  );
}

/** Another model added in settings, not the one that could not go on. */
interface RetryWith { name: string; retry(): void }

/**
 * Why the reply stopped, and what to do. When the model itself cannot be used now (its balance, Key, access or service),
 * the latest request can go on two other ways side by side: again with another model (the one already added, or one
 * chosen in settings), or handed to an AI app outside ChalkLee, which goes on with its own model from what was done.
 */
function TurnError({ message, onRetry, latest, retryWith, onOpenSettings }: {
  message: string; onRetry(): void;
  /** The turn, when it is the conversation's latest: only that one goes on elsewhere. */
  latest?: AssistantTurn;
  retryWith?: RetryWith; onOpenSettings(page?: "mcp"): void;
}) {
  const view = assistantErrorView(message);
  const [open, setOpen] = useState(false);
  const [failure, setFailure] = useState("");
  const elsewhere = latest && view.unavailable;
  const handOffText = elsewhere ? assistantHandOffText(latest, view.balance ? "模型余额或额度不足" : "模型暂时用不了") : undefined;
  const external = useExternalHandOff({
    ...windowConnectionActions,
    onCopyInstruction: () => window.chalkLee.copyText(handOffText ?? ""),
    onSetUpAgent: () => onOpenSettings("mcp")
  }, setFailure);
  // The prompt opens in the top layer, outside the row and its buttons' styles.
  return (<>
    <div className="assistant-error" role="alert">
      <CircleAlert size={14} aria-hidden="true" />
      <div className="assistant-error-copy">
        <span>{failure || (external.handedOff ? `已复制，粘贴到 WorkBuddy 等${EXTERNAL}中发送，由它接着做` : view.title)}</span>
        {view.detail ? <button type="button" className="assistant-error-detail-toggle" aria-expanded={open} onClick={() => setOpen(value => !value)}>{open ? "收起详情" : "查看详情"}</button> : null}
        {open && view.detail ? <small>{view.detail}</small> : null}
      </div>
      <span className="assistant-error-actions">
        {view.settings ? <button type="button" onClick={() => onOpenSettings()}><Settings size={13} aria-hidden="true" />去设置</button>
          : <button type="button" onClick={onRetry}><RotateCcw size={13} aria-hidden="true" />重试</button>}
        {/* Settings already lead to another model where they are offered. */}
        {elsewhere && retryWith ? <button type="button" onClick={retryWith.retry}>{textWithName("改用", retryWith.name, "重试")}</button>
          : elsewhere && !view.settings ? <button type="button" onClick={() => onOpenSettings()}>更换模型</button> : null}
        {handOffText ? <ExternalHandOffButton handOff={external} iconSize={13} title={`复制这次的请求，到 WorkBuddy、Codex 等${EXTERNAL}中粘贴发送，由它用自己的模型接着做`} /> : null}
      </span>
    </div>
    {external.prompt}
  </>
  );
}

function attachmentIcon(kind: AssistantAttachmentRef["kind"] | null | undefined) {
  if (kind === "directory") return <WorkspaceFolderIcon open={false} size={14} />;
  return kind ? <DocumentFileIcon kind={kind} size={14} /> : <FileText size={12} aria-hidden="true" />;
}

/** The message, and under it what went along with it, side by side while they fit. */
function UserBubble({ message }: { message: Extract<AssistantChatMessage, { role: "user" }> }) {
  const context = message.context;
  const items: Array<{ key: string; icon: ReactNode; text: string; title?: string }> = [
    ...context?.library !== undefined ? [{ key: "library", icon: <List size={11} aria-hidden="true" />, text: `题库${context.library ? ` · ${context.library}` : ""}${context.question ? ` · ${context.question}` : ""}` }]
      : context?.document ? [{ key: "document", icon: attachmentIcon(context.documentKind), text: `${context.document}${context.question ? ` · ${context.question}` : ""}` }] : [],
    ...context?.picked ? [{ key: "picked", icon: <SquareCheck size={11} aria-hidden="true" />, text: context.pickedKind === "knowledge" ? `已选 ${context.picked} 条知识` : context.pickedKind === "mixed" ? `已选 ${context.picked} 项` : `已选 ${context.picked} 题` }] : [],
    ...context?.files?.map((text, index) => ({ key: `file-${index}`, icon: attachmentIcon(context.fileKinds?.[index]), text })) ?? [],
    ...context?.skills?.map((path, index) => ({ key: path, icon: <WorkspaceSectionIcon section="skills" size={13} />, text: context.skillNames?.[index] ?? skillAt(path)?.name ?? path, title: `指定技能：${path}` })) ?? [],
    ...context?.folders?.length ? [{ key: "folders", icon: attachmentIcon("directory"), text: context.folders.map(folder => folder.split("/").pop()).join("、"), title: context.folders.join("\n") }] : [],
    ...context?.images ? [{ key: "images", icon: <ImageIcon size={11} aria-hidden="true" />, text: `${context.images} 张图片` }] : []
  ];
  return (
    <div className="assistant-user">
      <div className="assistant-user-bubble">{message.text}</div>
      {items.length ? <div className="assistant-user-context">
        {items.map(item => <span key={item.key} title={item.title ?? item.text}>{item.icon}<span>{item.text}</span></span>)}
      </div> : null}
    </div>
  );
}

function AssistantBlockView({ block, foldSteps, onOpenSettings, onOpenDocument, onShowSearch, onLink }: {
  block: Exclude<AssistantBlock, { kind: "organize" | "similarQuestions" }>; foldSteps: boolean; onOpenSettings(page?: "ai" | "search"): void;
  onOpenDocument(path: string, questionId?: string): void; onShowSearch(search: AssistantQuestionSearch): void; onLink(href: string): void;
}) {
  if (block.kind === "text") return <AssistantMarkdown text={block.text} streaming={block.streaming} onLink={onLink} />;
  if (block.kind === "thinking") return <ThinkingBlock text={block.text} streaming={block.streaming} />;
  return <StepList steps={block.steps} fold={foldSteps} onOpenSettings={onOpenSettings} onOpenDocument={onOpenDocument} onShowSearch={onShowSearch} />;
}

/** The work before a finished reply's answer, as one line that opens to show it. */
function WorkFold({ work, steps, onOpenSettings, onOpenDocument, onShowSearch, onLink }: {
  work: AssistantBlock[]; steps: number; onOpenSettings(page?: "ai" | "search"): void;
  onOpenDocument(path: string, questionId?: string): void; onShowSearch(search: AssistantQuestionSearch): void; onLink(href: string): void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className={`assistant-work${open ? " open" : ""}`}>
      <button type="button" className="assistant-steps-summary" aria-expanded={open} onClick={() => setOpen(value => !value)}>
        <Check size={13} aria-hidden="true" /><span>已完成 {steps} 个步骤</span><ChevronRight size={13} aria-hidden="true" />
      </button>
      {open ? <div className="assistant-work-body">
        {work.map(block => block.kind === "organize" || block.kind === "similarQuestions" ? null
          : <AssistantBlockView key={block.id} block={block} foldSteps={false} onOpenSettings={onOpenSettings} onOpenDocument={onOpenDocument} onShowSearch={onShowSearch} onLink={onLink} />)}
      </div> : null}
    </div>
  );
}

/**
 * One card for one organisation: the plan to confirm, then what moved with its undo, then what came back.
 * The undo runs from the record, not through the model.
 */
function OrganizeCard({ step, approval, organize, onApprove }: { step: AssistantStep; approval: AssistantApproval | null; organize: OrganizeCards; onApprove(id: string, allow: boolean): void }) {
  const [open, setOpen] = useState(false);
  const [undoing, setUndoing] = useState(false);
  const [error, setError] = useState("");
  if (approval) return <ApprovalCard approval={approval} onDecide={allow => onApprove(approval.id, allow)} />;
  const summary = organizeSummary(step);
  const record = summary ? organize.records.get(summary.id) : undefined;
  if (step.status === "running" || step.status === "waiting") {
    return <div className="assistant-organize" role="group" aria-label="目录整理">
      <div className="assistant-organize-head"><LoaderCircle size={14} className="assistant-spin" aria-hidden="true" /><strong>正在整理目录…</strong></div>
    </div>;
  }
  if (!summary) {
    const declined = /用户没有同意/.test(step.result ?? "");
    return <div className="assistant-organize muted" role="group" aria-label="目录整理">
      <div className="assistant-organize-head">{declined ? <X size={14} aria-hidden="true" /> : <CircleAlert size={14} aria-hidden="true" />}
        <strong>{declined ? "已取消整理" : step.status === "stopped" ? "整理已停止" : "整理没有完成"}</strong></div>
      {!declined && step.status === "error" && step.result ? <p>{step.result.slice(0, 200)}</p> : null}
    </div>;
  }
  const partial = step.status !== "done";
  const lines = record?.lines.length ? record.lines : summary.lines;
  const undo = async () => {
    setUndoing(true); setError("");
    try { await organize.undo(summary.id); }
    catch (cause) { setError((cause instanceof Error ? cause.message : String(cause)).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, "")); }
    finally { setUndoing(false); }
  };
  const title = record?.undone
    ? `已撤销，移回 ${record.undo?.restored ?? 0} 项`
    : partial ? `整理中断，已完成 ${summary.moved} 项` : `已整理 ${summary.moved} 项${summary.folders ? `，新建 ${summary.folders} 个文件夹` : ""}`;
  return <div className={`assistant-organize${record?.undone ? " undone" : ""}`} role="group" aria-label="目录整理">
    <div className="assistant-organize-head">
      {record?.undone ? <Undo2 size={14} aria-hidden="true" /> : partial ? <CircleAlert size={14} aria-hidden="true" /> : <Check size={14} aria-hidden="true" />}
      <strong>{title}</strong>
      {lines.length ? <button type="button" className="assistant-organize-toggle" aria-expanded={open} onClick={() => setOpen(value => !value)}>
        {open ? "收起" : "查看去向"}<ChevronRight size={12} aria-hidden="true" /></button> : null}
    </div>
    {open && lines.length ? <ul className="assistant-approval-lines">{lines.map((line, index) => <li key={index}>{line}</li>)}</ul> : null}
    {record?.undo?.skipped?.length ? <div className="assistant-organize-note"><span>以下项目之后有改动，保持不动：</span>
      <ul>{record.undo.skipped.map(item => <li key={item}>{item}</li>)}</ul></div> : null}
    {record?.undo?.keptFolders?.length ? <p className="assistant-organize-note">新建的 {record.undo.keptFolders.join("、")} 里还有其他内容，已保留。</p> : null}
    {error ? <p className="assistant-organize-error" role="alert">{error}</p> : null}
    {!record?.undone ? <div className="assistant-organize-actions">
      <button type="button" className="assistant-undo" disabled={undoing || organize.running} title={organize.running ? "ChalkLee AI完成当前操作后可撤销" : "把这次整理移动的项目移回原处"} onClick={() => void undo()}>
        {undoing ? <LoaderCircle size={13} className="assistant-spin" aria-hidden="true" /> : <Undo2 size={13} aria-hidden="true" />}{partial ? "撤销已完成的部分" : "撤销整理"}
      </button>
    </div> : null}
  </div>;
}

const AssistantMarkdown = memo(function AssistantMarkdown({ text, streaming, onLink }: { text: string; streaming: boolean; onLink(href: string): void }) {
  const html = useMemo(() => renderAssistantMarkdown(text, streaming), [text, streaming]);
  return <div className={`assistant-markdown${streaming ? " streaming" : ""}`} dangerouslySetInnerHTML={{ __html: html }}
    onClick={event => {
      const anchor = (event.target as HTMLElement).closest("a");
      if (!anchor) return;
      event.preventDefault();
      onLink(anchor.getAttribute("href") ?? "");
    }} />;
});

function ThinkingBlock({ text, streaming }: { text: string; streaming: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <div className={`assistant-thinking${open ? " open" : ""}`}>
      <button type="button" aria-expanded={open} onClick={() => setOpen(value => !value)}>
        <ChevronRight size={13} aria-hidden="true" /><span className={streaming ? "assistant-shimmer" : undefined}>{streaming ? "正在思考" : "思考过程"}</span>
      </button>
      {open ? <div className="assistant-thinking-text">{text}</div> : null}
    </div>
  );
}

function StepList({ steps, fold, onOpenSettings, onOpenDocument, onShowSearch }: { steps: AssistantStep[]; fold: boolean; onOpenSettings(page?: "ai" | "search"): void; onOpenDocument(path: string, questionId?: string): void; onShowSearch(search: AssistantQuestionSearch): void }) {
  // A reply that ended without answering (stopped, failed) folds its long lists of finished steps into one line each.
  const foldable = fold && steps.length > 3 && steps.every(step => step.status === "done" && !step.details?.webSearch);
  const [expanded, setExpanded] = useState(false);
  if (foldable && !expanded) {
    return <button type="button" className="assistant-steps-summary" onClick={() => setExpanded(true)}>
      <Check size={13} aria-hidden="true" /><span>已完成 {steps.length} 个步骤</span><ChevronRight size={13} aria-hidden="true" />
    </button>;
  }
  return <ol className="assistant-steps">{steps.map(step => <StepRow key={step.id} step={step} onOpenSettings={onOpenSettings} onOpenDocument={onOpenDocument} onShowSearch={onShowSearch} />)}</ol>;
}

function StepRow({ step, onOpenSettings, onOpenDocument, onShowSearch }: { step: AssistantStep; onOpenSettings(page?: "ai" | "search"): void; onOpenDocument(path: string, questionId?: string): void; onShowSearch(search: AssistantQuestionSearch): void }) {
  const [open, setOpen] = useState(false);
  const Icon = STEP_ICONS[step.name] ?? Sparkles;
  const document = step.details?.documents?.[0];
  const search = step.status === "done" ? step.details?.questionSearch : undefined;
  const web = step.details?.webSearch;
  const status = web?.message ? <CircleAlert size={13} aria-label="需要处理" /> : step.status === "running" ? <LoaderCircle size={13} className="assistant-spin" aria-label="进行中" />
    : step.status === "waiting" ? <ShieldAlert size={13} aria-label="等待确认" />
    : step.status === "error" ? <CircleAlert size={13} aria-label="未完成" />
    : step.status === "stopped" ? <Square size={11} aria-label="已停止" />
    : <Check size={13} aria-label="完成" />;
  const detail = useMemo(() => open ? stepDetail(step) : "", [open, step]);
  return (
    <li className={`assistant-step ${step.status}`}>
      <div className="assistant-step-row">
        <button type="button" className="assistant-step-toggle" aria-expanded={open} onClick={() => setOpen(value => !value)}>
          <Icon size={13} aria-hidden="true" />
          <span className="assistant-step-label">{step.label}</span>
          {step.details?.summary && step.status === "done" ? <small>{step.details.summary}</small> : null}
          <span className="assistant-step-status">{status}</span>
        </button>
        {document && step.status === "done" && step.name !== "document_show" ? <button type="button" className="assistant-step-open" title={`打开《${document.name}》`} aria-label={`打开《${document.name}》`}
          onClick={() => onOpenDocument(document.path, document.questionId)}><FileText size={12} aria-hidden="true" /></button> : null}
        {search?.total ? <button type="button" className="assistant-step-open" title="在题库中查看" aria-label="在题库中查看"
          onClick={() => onShowSearch(search)}><List size={12} aria-hidden="true" /></button> : null}
      </div>
      {step.status === "error" && step.result && !open ? <p className="assistant-step-error">{step.result.slice(0, 200)}</p> : null}
      {web ? <div className="assistant-web-results" role="group" aria-label="网页来源">
        {web.message ? <div className="assistant-web-guide"><p>{web.message}</p>
          {web.settings ? <button type="button" className="assistant-setup-action" onClick={() => onOpenSettings("search")}>设置联网搜索<ChevronRight size={13} aria-hidden="true" /></button> : null}
        </div> : null}
        {(open ? web.sources : web.sources.slice(0, 3)).filter(source => /^https?:\/\//i.test(source.url)).map((source, index) => <a key={`${source.url}-${index}`} className="assistant-web-source" href={source.url} target="_blank" rel="noreferrer noopener">
          <span><strong>{source.title}</strong><ExternalLink size={12} aria-hidden="true" /></span>
          <small>{(() => { try { return new URL(source.url).hostname; } catch { return source.url; } })()}</small>
        </a>)}
        {!open && web.sources.length > 3 ? <button type="button" className="assistant-web-more" onClick={() => setOpen(true)}>查看其余 {web.sources.length - 3} 个来源<ChevronRight size={12} /></button> : null}
      </div> : open ? <pre className="assistant-step-detail">{detail}</pre> : null}
    </li>
  );
}

function stepDetail(step: AssistantStep) {
  if (step.name === "codemode" && typeof step.args.code === "string") return `脚本\n${step.args.code}${step.result ? `\n\n结果\n${step.result.slice(0, 3000)}` : ""}`;
  const args = JSON.stringify(step.args, null, 1);
  const result = step.result ? (() => { try { return JSON.stringify(JSON.parse(step.result), null, 1); } catch { return step.result; } })() : "";
  const clip = (text: string) => text.length > 3000 ? `${text.slice(0, 3000)}…` : text;
  return `参数\n${clip(args)}${result ? `\n\n结果\n${clip(result)}` : ""}`;
}

/** Never takes focus: an Enter meant for the message box must not confirm a deletion. */
function ApprovalCard({ approval, onDecide }: { approval: AssistantApproval; onDecide(allow: boolean): void }) {
  return (
    <div className={`assistant-approval${approval.tone === "primary" ? " primary" : ""}`} role="alertdialog" aria-label="需要确认">
      <div className="assistant-approval-copy">
        {approval.tone === "primary" ? <ListChecks size={15} aria-hidden="true" /> : <ShieldAlert size={15} aria-hidden="true" />}
        <div><strong>{approval.title}</strong>{approval.detail ? <p>{approval.detail}</p> : null}</div>
      </div>
      {approval.lines?.length ? <ul className="assistant-approval-lines">{approval.lines.map((line, index) => <li key={index}>{line}</li>)}</ul> : null}
      <div className="assistant-approval-actions">
        <button type="button" onClick={() => onDecide(false)}>不同意</button>
        <button type="button" className={approval.tone === "primary" ? "primary" : "danger"} onClick={() => onDecide(true)}>{approval.action}</button>
      </div>
    </div>
  );
}

/* ---------- history ---------- */

function AssistantHistory({ conversations, currentId, activity, anchor, onSelect, onDelete, onClose }: {
  conversations: Array<{ id: string; title: string; updatedAt: number }>; currentId: string | null;
  activity: ReadonlyMap<string, AssistantConversationActivity>;
  anchor: React.RefObject<HTMLButtonElement | null>; onSelect(id: string): void; onDelete(id: string): void; onClose(): void;
}) {
  const menuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const outside = (event: PointerEvent) => {
      if (!menuRef.current?.contains(event.target as Node) && !anchor.current?.contains(event.target as Node)) onClose();
    };
    document.addEventListener("pointerdown", outside);
    (menuRef.current?.querySelector<HTMLElement>(".current > [data-history-item]") ?? menuRef.current?.querySelector<HTMLElement>("[data-history-item]"))?.focus();
    return () => document.removeEventListener("pointerdown", outside);
  }, [anchor, onClose]);
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const items = Array.from(menuRef.current?.querySelectorAll<HTMLElement>("[data-history-item]") ?? []);
    const index = items.indexOf(document.activeElement as HTMLElement);
    if (event.key === "Escape") { event.preventDefault(); onClose(); }
    else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      items[(index + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
    }
  };
  return (
    <div ref={menuRef} className="assistant-history" role="menu" aria-label="历史对话" onKeyDown={onKeyDown}>
      {conversations.length ? historyGroups(conversations).map(group => (
        <div key={group.label} className="assistant-history-group" role="group" aria-label={group.label}>
          <div className="assistant-history-label" aria-hidden="true">{group.label}</div>
          {group.items.map(item => {
            const state = activity.get(item.id);
            const itemRunning = Boolean(state?.running);
            const itemWaiting = Boolean(state?.waiting);
            return (
              <div key={item.id} className={`assistant-history-row${item.id === currentId ? " current" : ""}`}>
                <button type="button" role="menuitem" data-history-item className="assistant-history-item"
                  aria-current={item.id === currentId ? "true" : undefined} onClick={() => onSelect(item.id)}>
                  {itemRunning || itemWaiting ? (
                    <span className={`assistant-history-status${itemRunning ? " is-working" : ""}`} aria-label={itemWaiting ? "等待确认" : "正在处理"}>
                      {itemRunning ? <RailSectionIcon section="ai" size={13} /> : null}
                      {itemWaiting ? <span className="assistant-tab-dot" /> : null}
                    </span>
                  ) : null}
                  <span className="assistant-history-title">{item.title || NEW_ASSISTANT_TAB_TITLE}</span>
                </button>
                <button type="button" className="question-bank-icon-button assistant-history-delete" title="删除对话" aria-label={`删除对话“${item.title}”`} onClick={() => onDelete(item.id)}><Trash2 size={14} /></button>
              </div>
            );
          })}
        </div>
      )) : <p className="assistant-history-empty">还没有历史对话</p>}
    </div>
  );
}

/* ---------- composer ---------- */

interface ComposerHandle { focus(): void; focusEnd(position: number): void; attach(files: AssistantAttachmentRef[], images: File[]): void }
interface ComposerAttachments { files: AssistantAttachmentRef[]; images: AssistantImageAttachment[] }
/** What a request from elsewhere (a question's menu, a picture's 识别题目) named, kept with its words in the message box. */
type DraftScope = Pick<AssistantUiContext, "activeDocument" | "selectedQuestion" | "selection" | "pointedAt">;
/** The context the message box shows and sends: a request's own document and question, in place of what is in view now. */
function draftContext(context: AssistantUiContext, scope: DraftScope | undefined): AssistantUiContext {
  return scope ? { ...context, place: "documents", questionLibrary: null, ...scope } : context;
}
function includedContext(base: AssistantUiContext, include: ComposerInclude): AssistantUiContext {
  const library = base.questionLibrary;
  const pointing = include.document && include.question;
  return {
    ...base,
    pickedQuestions: include.picked ? base.pickedQuestions : [],
    pickedTotal: include.picked ? base.pickedTotal : undefined,
    activeDocument: include.document ? base.activeDocument : null,
    selectedQuestion: pointing ? base.selectedQuestion : null,
    pointedAt: pointing ? base.pointedAt : null,
    questionLibrary: library && include.document ? { ...library, selected: include.question ? library.selected : null } : null
  };
}
/** The open document a request names, as the context describes documents. */
function requestDocument(context: AssistantUiContext, path: string): AssistantUiContext["activeDocument"] {
  if (context.activeDocument?.path === path) return context.activeDocument;
  const document = context.openDocuments.find(item => item.path === path);
  return document ? { ...document, dirty: false } : context.activeDocument;
}
/** What the chips stand for, each by a key that changes when the teacher looks at something else, and which are left in. */
function composerTargets(draft: ComposerDraft, context: AssistantUiContext) {
  const library = context.place === "library" ? context.questionLibrary ?? null : null;
  const documentPath = library ? `\u0000library\u0000${library.conditions.join("\u0000")}` : context.activeDocument?.path;
  const pointed = context.pointedAt?.kind === "box" ? `box\u0000${context.pointedAt.id}` : context.pointedAt?.kind;
  const selection = context.selectedQuestion ? `question\u0000${context.selectedQuestion.id}` : pointed;
  const questionId = library ? library.selected && `${library.selected.path}\u0000${library.selected.questionId}`
    : selection && `${documentPath}\u0000${selection}`;
  const picked = context.pickedQuestions ?? [];
  const pickedSignature = picked.length ? [context.pickedTotal ?? picked.length, ...picked.map(item => `${item.kind ?? "q"}\u0000${item.path}\u0000${item.questionId}`)].join("\u0001") : undefined;
  const include: ComposerInclude = {
    document: !documentPath || draft.excludedDocument !== documentPath && !draft.attachments.files.some(file => file.skill && file.path === documentPath),
    question: !questionId || draft.excludedQuestion !== questionId,
    picked: !pickedSignature || draft.excludedPicks !== pickedSignature
  };
  return { library, documentPath, questionId, picked, pickedSignature, include };
}
interface ComposerDraft {
  text: string;
  attachments: ComposerAttachments;
  scope?: DraftScope;
  /** Document path or library marker the teacher removed on this tab; switching to another document includes it again. */
  excludedDocument?: string;
  /** Question or selection marker the teacher removed on this tab; selecting another question includes it again. */
  excludedQuestion?: string;
  /** The ticked questions the teacher removed on this tab; ticking or unticking another includes them again. */
  excludedPicks?: string;
}
interface ComposerInclude { document: boolean; question: boolean; picked: boolean }
const NO_ATTACHMENTS: ComposerAttachments = { files: [], images: [] };
/** The ticked questions or knowledge by document, as the chip's tooltip: “《期中卷》第 3、5 题”. */
function pickedChipTitle(picked: readonly NonNullable<AssistantUiContext["pickedQuestions"]>[number][], total: number) {
  const byDocument = new Map<string, string[]>();
  for (const item of picked) {
    const label = item.kind === "knowledge" ? `“${item.label || "未命名知识"}”` : assistantPickedLabel(item.label);
    byDocument.set(item.document, [...byDocument.get(item.document) ?? [], label]);
  }
  const hasKnowledge = picked.some(item => item.kind === "knowledge");
  const hasQuestions = picked.some(item => item.kind !== "knowledge");
  // “第 1、2 题” where every one is numbered; otherwise each as it is read, “例1、第 3 题、题组”.
  const lines = [...byDocument].map(([document, labels]) => {
    const numbers = labels.map(label => /^第 (.+) 题$/.exec(label)?.[1]);
    return `《${document}》${numbers.every(Boolean) ? `第 ${numbers.join("、")} 题` : labels.join("、")}`;
  });
  if (total > picked.length) lines.push(`另有 ${total - picked.length} ${hasKnowledge && !hasQuestions ? "条知识" : hasKnowledge ? "项" : "题"}`);
  return lines.join("\n");
}
const EMPTY_DRAFT: ComposerDraft = { text: "", attachments: NO_ATTACHMENTS };
const draftHasContent = (draft: ComposerDraft | undefined) => Boolean(draft && (draft.text.trim() || draft.attachments.files.length || draft.attachments.images.length));

/** The message box's height as the teacher dragged it; typing still grows it past this. */
const COMPOSER_HEIGHT_KEY = "chalklee.assistant-composer-height";
const COMPOSER_MIN_HEIGHT = 31;
const COMPOSER_AUTO_HEIGHT = 200;
/** At most half the panel, so the conversation stays in view. */
const composerLimit = (input: HTMLElement) => Math.max(COMPOSER_MIN_HEIGHT, Math.round((input.closest(".assistant-panel")?.clientHeight ?? 600) / 2));
const loadComposerHeight = () => {
  try { const value = Number(localStorage.getItem(COMPOSER_HEIGHT_KEY)); return value > COMPOSER_MIN_HEIGHT ? value : null; } catch { return null; }
};

const MANAGE_MODELS = "\u0000manage";
const modelValue = (serviceId: string, model: string) => `${serviceId}\u0000${model}`;
const THINKING = "\u0000thinking\u0000";
const thinkingValue = (level: AiReasoning) => `${THINKING}${level}`;

/**
 * One menu for how the AI panel answers: every configuration by name (as converting lists them in settings),
 * then how much the chosen model thinks, from the levels it accepts. Converting originals keeps its own choice in settings.
 */
function AssistantModelPicker({ services, onSelect, onSelectReasoning, onManage }: {
  services: AiServicesView; onSelect(serviceId: string, model: string): void; onSelectReasoning(level: AiReasoning): void; onManage(): void;
}) {
  const current = services.current;
  const service = services.services.find(item => item.id === current?.serviceId);
  // A configuration named after its model needs no second mention of it, nor a tool left to its own default.
  const providers = new Map<string, AiServiceView["provider"]>();
  const options: AppSelectOption[] = [
    ...services.services.flatMap(item => item.models.map(model => {
      providers.set(modelValue(item.id, model), item.provider);
      const label = aiModelLabel(item.provider, model);
      return {
        value: modelValue(item.id, model), label: item.name, meta: aiModelMeta(item.name, label), group: "", disabled: !aiServiceReady(item),
        title: aiServiceReady(item) ? (model === AI_CLI_DEFAULT_MODEL ? item.name : label) : "请先在设置中填写这个服务的 API Key"
      };
    })),
    ...services.reasoningLevels.map(level => ({ value: thinkingValue(level), label: AI_REASONING_LABELS[level], group: "思考程度" })),
    { value: MANAGE_MODELS, label: "管理模型…", group: "" }
  ];
  const chosen = current ? modelValue(current.serviceId, current.model) : "";
  const thinking = services.reasoning === "default" ? null : AI_REASONING_LABELS[services.reasoning];
  // The trigger names the configuration and, when one is chosen, the thinking level; the model shows in the tooltip.
  const modelLabel = aiModelLabel(service?.provider, current?.model ?? "");
  const shownModel = service && aiModelMeta(service.name, modelLabel) ? `${service.name}（${modelLabel}）` : modelLabel === AI_CLI_DEFAULT_MODEL && service ? service.name : modelLabel;
  const title = [current ? `模型：${shownModel}` : "选择模型",
    `思考程度：${AI_REASONING_LABELS[services.reasoning]}`].join("\n");
  return <AppSelect className="assistant-model-select" label="选择模型和思考程度" menuWidth={240}
    value={chosen} selectedValues={[chosen, thinkingValue(services.reasoning)]} title={title} options={options}
    renderOptionIcon={option => option.value === MANAGE_MODELS ? <Settings size={14} />
      : providers.has(option.value) ? <AiProviderLogo provider={providers.get(option.value)!} /> : null}
    triggerIcon={<>
      {service ? <AiProviderLogo provider={service.provider} /> : null}
      <span>{service?.name ?? "选择模型"}</span>
      {thinking ? <span className="assistant-model-thinking"><Brain size={12} aria-hidden="true" />{thinking}</span> : null}
      <ChevronDown size={12} aria-hidden="true" />
    </>}
    onChange={value => {
      if (value === MANAGE_MODELS) { onManage(); return; }
      if (value.startsWith(THINKING)) { onSelectReasoning(value.slice(THINKING.length) as AiReasoning); return; }
      const [serviceId, model] = value.split("\u0000");
      onSelect(serviceId, model);
    }} />;
}

const AssistantComposer = memo(forwardRef<ComposerHandle, {
  draft: ComposerDraft; onDraftChange(updater: (draft: ComposerDraft) => ComposerDraft): void;
  context: AssistantUiContext; running: boolean; modelPicker: ReactNode; disabledReason: string | null;
  /** Without a model, what is written goes to an AI app outside ChalkLee: copied, to paste there, in place of sending. */
  handOff?: ReturnType<typeof useExternalHandOff>;
  onSend(text: string, include: ComposerInclude, attachments: ComposerAttachments, scope?: DraftScope): void; onStop(): void; onNotice(text: string): void;
}>(function AssistantComposer({ draft, onDraftChange, context, running, modelPicker, disabledReason, handOff, onSend, onStop, onNotice }, ref) {
  const { text, attachments } = draft;
  const imageCountRef = useRef(0);
  imageCountRef.current = attachments.images.length;
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const composingRef = useRef(false);
  const [height, setHeight] = useState<number | null>(loadComposerHeight);
  const { library, documentPath, questionId, picked, pickedSignature, include } = composerTargets(draft, context);
  const pickedTotal = Math.max(picked.length, context.pickedTotal ?? 0);
  // The question picked in the library or the paper is already among the ticked ones: one chip says it.
  const selectedIsPicked = include.picked && picked.some(item => library
    ? library.selected && item.path === library.selected.path && item.questionId === library.selected.questionId
    : context.selectedQuestion && item.path === context.activeDocument?.path && item.questionId === context.selectedQuestion.id);
  const activePath = context.activeDocument?.path;
  const attach = useCallback((dropped: AssistantAttachmentRef[], images: File[]) => {
    // The open document already has its own chip: dropping it again just attaches that chip.
    if (dropped.some(file => !file.skill && file.path === activePath)) {
      onDraftChange(current => current.excludedDocument ? { ...current, excludedDocument: undefined } : current);
    }
    const seen = new Set(attachments.files.map(file => file.path));
    const files = dropped.filter(file => {
      if ((!file.skill && file.path === activePath) || seen.has(file.path)) return false;
      seen.add(file.path);
      return true;
    });
    if (seen.size > ASSISTANT_ATTACHMENT_LIMIT) onNotice(`每条消息最多附带 ${ASSISTANT_ATTACHMENT_LIMIT} 个文件或文件夹。`);
    if (files.length) {
      onDraftChange(current => ({
        ...current,
        attachments: {
          ...current.attachments,
          files: [...current.attachments.files, ...files].slice(0, ASSISTANT_ATTACHMENT_LIMIT)
        }
      }));
    }
    const room = ASSISTANT_IMAGE_LIMIT - imageCountRef.current;
    if (images.length > room) onNotice(`每条消息最多附带 ${ASSISTANT_IMAGE_LIMIT} 张图片。`);
    for (const image of images.slice(0, Math.max(0, room))) {
      void prepareAssistantImage(image).then(prepared => onDraftChange(current => current.attachments.images.length >= ASSISTANT_IMAGE_LIMIT
        ? current
        : { ...current, attachments: { ...current.attachments, images: [...current.attachments.images, prepared] } }))
        .catch(error => onNotice(error instanceof Error ? error.message : "无法读取这张图片。"));
    }
    inputRef.current?.focus();
  }, [onDraftChange, onNotice, activePath, attachments.files]);
  useImperativeHandle(ref, () => ({
    focus: () => inputRef.current?.focus(),
    focusEnd: position => {
      const input = inputRef.current;
      input?.focus();
      input?.setSelectionRange(position, position);
    },
    attach
  }), [attach]);
  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const images = assistantImageFiles(event.clipboardData);
    if (!images.length) return;
    event.preventDefault();
    attach([], images);
  };
  useLayoutEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.style.height = "auto";
    // Chromium counts a wrapped placeholder in scrollHeight; measured without it, the box keeps its height once typing starts.
    const placeholder = input.placeholder;
    if (!input.value) input.placeholder = "";
    const content = input.scrollHeight;
    input.placeholder = placeholder;
    const floor = Math.min(height ?? 0, composerLimit(input));
    input.style.height = `${Math.max(floor, Math.min(content, Math.max(COMPOSER_AUTO_HEIGHT, floor)))}px`;
  }, [text, height]);
  // Dragging the top edge up makes room to write; up to half the panel, double-click to go back.
  const resize = (next: number | null) => {
    const value = next === null || next <= COMPOSER_MIN_HEIGHT || !inputRef.current ? null : Math.min(Math.round(next), composerLimit(inputRef.current));
    setHeight(value);
    try { if (value === null) localStorage.removeItem(COMPOSER_HEIGHT_KEY); else localStorage.setItem(COMPOSER_HEIGHT_KEY, String(value)); } catch { /* kept for this session only */ }
  };
  const startResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !inputRef.current) return;
    event.preventDefault();
    const handle = event.currentTarget, startY = event.clientY, startHeight = inputRef.current.offsetHeight;
    handle.setPointerCapture(event.pointerId);
    handle.classList.add("dragging");
    // Followed on the window like the sidebar resizers: the release may land anywhere in the desktop host.
    const move = (moved: PointerEvent) => resize(startHeight + startY - moved.clientY);
    const end = () => {
      handle.classList.remove("dragging");
      window.removeEventListener("pointermove", move, true);
      window.removeEventListener("pointerup", end, true);
      window.removeEventListener("pointercancel", end, true);
      window.removeEventListener("blur", end);
    };
    window.addEventListener("pointermove", move, true);
    window.addEventListener("pointerup", end, true);
    window.addEventListener("pointercancel", end, true);
    window.addEventListener("blur", end);
  };
  const disabled = Boolean(disabledReason);
  const canSend = !disabled && (text.trim().length > 0 || attachments.images.length > 0);
  // Handing off is copying: the words are what tell the other app what to do.
  const canHandOff = !disabled && text.trim().length > 0;
  const submit = () => {
    if (handOff) { if (canHandOff) void handOff.handOff(); return; }
    if (!canSend) return;
    onSend(text.trim(), include, attachments, draft.scope);
    onDraftChange(() => EMPTY_DRAFT);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== "Enter" || event.shiftKey || composingRef.current || event.nativeEvent.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    submit();
  };
  const documentChip = include.document ? context.activeDocument : null;
  const excludeDocument = () => { if (documentPath) onDraftChange(current => ({ ...current, excludedDocument: documentPath })); };
  const excludeQuestion = () => { if (questionId) onDraftChange(current => ({ ...current, excludedQuestion: questionId })); };
  const excludePicks = () => { if (pickedSignature) onDraftChange(current => ({ ...current, excludedPicks: pickedSignature })); };
  const pickedKnowledgeCount = picked.filter(item => item.kind === "knowledge").length;
  const pickedHasQuestions = picked.length > pickedKnowledgeCount;
  const pickedChipLabel = pickedKnowledgeCount && !pickedHasQuestions ? `已选 ${pickedTotal} 条知识`
    : pickedKnowledgeCount ? (pickedTotal === picked.length ? `已选 ${pickedKnowledgeCount} 条知识和 ${picked.length - pickedKnowledgeCount} 题` : `已选 ${pickedTotal} 项`)
    : `已选 ${pickedTotal} 题`;
  const pickedExcludeLabel = pickedKnowledgeCount && !pickedHasQuestions ? "不附带勾选的知识" : pickedKnowledgeCount ? "不附带勾选的内容" : "不附带勾选的题目";
  const pickedChip = pickedSignature && include.picked ? <span className="assistant-context-chip" title={pickedChipTitle(picked, pickedTotal)}>
    <SquareCheck size={12} aria-hidden="true" /><span>{pickedChipLabel}</span>
    <button type="button" aria-label={pickedExcludeLabel} title={pickedExcludeLabel} onClick={excludePicks}><X size={11} /></button>
  </span> : null;
  return (
    <div className={`assistant-composer${disabled ? " disabled" : ""}`} onClick={event => { if (event.target === event.currentTarget) inputRef.current?.focus(); }}>
      <div className="assistant-composer-resize" role="separator" aria-orientation="horizontal" aria-label="调整输入框高度" title="拖动调整高度，双击恢复" tabIndex={0}
        onPointerDown={startResize} onDoubleClick={() => resize(null)}
        onKeyDown={event => {
          if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
          event.preventDefault();
          resize((inputRef.current?.offsetHeight ?? COMPOSER_MIN_HEIGHT) + (event.key === "ArrowUp" ? 12 : -12));
        }}><span aria-hidden="true" /></div>
      {library && include.document || documentChip || pickedChip || attachments.files.length ? <div className="assistant-context-chips">
        {library && include.document ? <><span className="assistant-context-chip" title={library.conditions.length ? library.conditions.join("；") : "全部题目"}>
          <List size={12} aria-hidden="true" /><span>{`题库 · ${library.conditions.length ? library.conditions.join(" · ") : "全部题目"}${library.total != null ? `（${library.total} 题）` : ""}`}</span>
          <button type="button" aria-label="不附带题库条件" title="不附带题库条件" onClick={excludeDocument}><X size={11} /></button>
        </span>
        {library.selected && include.question && !selectedIsPicked ? <span className="assistant-context-chip" title={`《${library.selected.document}》`}>
          <span>{library.selected.number ? chalkLeeQuestionNumberName(library.selected.number) : "选中的题目"}</span>
          <button type="button" aria-label="不附带选中的题目" title="不附带选中的题目" onClick={excludeQuestion}><X size={11} /></button>
        </span> : null}</> : null}
        {documentChip ? <><span className="assistant-context-chip" title={documentChip.template ? (documentChip.template.isNew ? "正在新建模板" : `正在编辑模板“${documentChip.template.name}”`) : documentChip.path}>
          {documentChip.template ? <PencilRuler size={12} aria-hidden="true" /> : attachmentIcon(documentChip.kind)}<span>{documentChip.name.replace(/\.(chalklee|pdf|docx?|wsd|tex|md|markdown|html?)$/i, "")}</span>
          <button type="button" aria-label={documentChip.template ? "不附带当前模板" : "不附带当前文档"} title={documentChip.template ? "不附带当前模板" : "不附带当前文档"} onClick={excludeDocument}><X size={11} /></button>
        </span>
        {context.selectedQuestion && include.question && !selectedIsPicked ? <span className="assistant-context-chip">
          <span>{context.selectedQuestion.label ? assistantQuestionLabel(context.selectedQuestion.label) : "选中的题目"}</span>
          <button type="button" aria-label="不附带选中的题目" title="不附带选中的题目" onClick={excludeQuestion}><X size={11} /></button>
        </span> : !context.selectedQuestion && context.pointedAt && include.question ? <span className="assistant-context-chip">
          <span>{context.pointedAt.kind === "box" ? context.pointedAt.label ? `“${context.pointedAt.label}”` : "选中的框" : "选中的内容"}</span>
          <button type="button" aria-label="不附带选中的内容" title="不附带选中的内容" onClick={excludeQuestion}><X size={11} /></button>
        </span> : null}</> : null}
        {pickedChip}
        {attachments.files.map(file => <span key={file.path} className="assistant-context-chip" title={file.skill ? `指定技能：${file.path}` : file.path}>
          {file.skill ? <WorkspaceSectionIcon section="skills" /> : attachmentIcon(file.kind)}
          <span>{file.skill ?? (file.kind === "directory" ? file.name : file.name.replace(/\.(chalklee|pdf|docx?|wsd|tex|md|markdown|html?)$/i, ""))}</span>
          <button type="button" aria-label={file.skill ? `不使用技能《${file.skill}》` : `不附带${file.name}`} title={file.skill ? "不使用此技能" : file.kind === "directory" ? "不附带这个文件夹" : "不附带这个文件"} onClick={() => onDraftChange(current => ({ ...current, attachments: { ...current.attachments, files: current.attachments.files.filter(item => item.path !== file.path) } }))}><X size={11} /></button>
        </span>)}
      </div> : null}
      {attachments.images.length ? <div className="assistant-context-chips">
        {attachments.images.map((image, index) => <span key={image.id} className="assistant-image-chip">
          <img src={image.url} alt={`图片 ${index + 1}`} />
          <button type="button" aria-label={`移除图片 ${index + 1}`} title="移除图片" onClick={() => onDraftChange(current => ({ ...current, attachments: { ...current.attachments, images: current.attachments.images.filter(item => item.id !== image.id) } }))}><X size={11} /></button>
        </span>)}
      </div> : null}
      <textarea ref={inputRef} rows={1} value={text} disabled={disabled} aria-label="给 ChalkLee AI发消息" onPaste={onPaste}
        placeholder={disabledReason ?? (running ? "补充说明，AI 会在当前步骤后处理" : "让 AI 帮你整理资料、搜题组卷、调整排版…")}
        onChange={event => { const value = event.target.value; onDraftChange(current => ({ ...current, text: value })); }} onKeyDown={onKeyDown}
        onCompositionStart={() => { composingRef.current = true; }} onCompositionEnd={() => { composingRef.current = false; }} />
      <div className="assistant-composer-bar">
        <div className="assistant-model">{modelPicker}</div>
        {/* A browser on a phone or tablet has no easy drag and paste of photos: pick or take one here. */}
        {window.chalkLee.browser && !handOff ? <label className="assistant-attach" title="添加图片" aria-disabled={disabled || undefined}>
          <ImagePlus size={16} aria-hidden="true" />
          <input type="file" accept="image/*" multiple disabled={disabled} aria-label="添加图片"
            onChange={event => { const files = Array.from(event.currentTarget.files ?? []); event.currentTarget.value = ""; if (files.length) attach([], files); }} />
        </label> : null}
        {handOff ? <ExternalHandOffButton handOff={handOff} className="assistant-handoff" disabled={!canHandOff} iconSize={13}
          title={`复制这段话和附带的文档、题目，到 WorkBuddy、Codex 等${EXTERNAL}中粘贴发送，由它用自己的模型来做（Enter）`} />
        : running && !canSend
          ? <button type="button" className="assistant-send stop" title="停止" aria-label="停止" onClick={onStop}><Square size={11} fill="currentColor" /></button>
          : <button type="button" className="assistant-send" title="发送（Enter）" aria-label="发送" disabled={!canSend} onClick={submit}><ArrowUp size={15} /></button>}
      </div>
    </div>
  );
}));
