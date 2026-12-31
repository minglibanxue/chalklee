import type { WindowAppearance } from "./windowAppearance";
import type { WorkspaceListing } from "./workspaceListing";
import type { SkillDraft, SkillInfo } from "./skills";
import type { AiSettings, ImportHistory, ImportProgress, ImportResult, PreparedImport } from "./conversion/types";
import type { AiCliInstallation, AiReasoning, AiServiceDraft, AiServicesView, AiServiceTestResult } from "./settings/aiProviders";
import type { SearchConfigDraft, SearchSettingsView, SearchConnectionTest } from "./settings/webSearch";
import type { OcrConfigDraft, OcrConnectionTest, OcrKeyField, OcrSettingsView, OcrSwitched } from "./settings/ocr";
import type { AboutInfo, AppUpdateState, McpSettingsView, RemoteAccessView } from "./settings/app";
import type { ConversionBatchAction, ConversionPreparationReply, ConversionPreparationRequest, ConversionTask, StartConversionRequest } from "./conversion/tasks";
import type { MarkerRuleSet, RulePreview } from "./conversion/markerRules";
import type { ChalkLeeTypeAnswer, ChalkLeeTypeAskRequest } from "./ai/blockTypes";
import type { AgentEditorReply, AgentEditorRequest } from "./agent/editing";
import type { QuestionTagTree } from "./questionBank/tagTree";
import type { TagBackfillResult, TaggingChange, TaggingPreferences } from "./questionBank/taggingScope";
import type { QuestionCardPicture, QuestionContentNode, QuestionContentSaveResult, QuestionForEdit } from "./questionBank/contentEdit";
import type { FigureStep } from "./redraw/figureHistory";
import type { PictureOriginal, PictureQuestionsRequest, PictureQuestionsResult } from "./recognize/pictureQuestions";
import type { FigureHandOffItem, FigureRedrawRequest, FigureRedrawResult } from "./redraw/figureRedraw";
import type { SourceFrameHandOff } from "./agent/sourceFrameHandOff";
import type { KnowledgeSearchRequest, KnowledgeSearchResponse, KnowledgeSnapshot } from "./questionBank/knowledge";
import type { KnowledgeUndoResult } from "./questionBank/knowledgeMarks";
import type { KnowledgeForEdit } from "./questionBank/knowledgeEdit";
import type { ArchivePreview, DeletedQuestionCopy, KeptQuestions, LastQuestionCopy, QuestionAttributePatch, QuestionAttributeSaveResult, QuestionAttributeUndoResult, QuestionsEditResult, QuestionTarget, QuestionBankChange, QuestionBankEntry, QuestionBankOverview, QuestionBankRemovals, QuestionBankSearchRequest, QuestionBankSearchResponse, QuestionBasketItem, QuestionBasketReference, QuestionSnapshot, QuestionThumbnail, QuestionWhereabouts, ReplacementQuestion } from "./questionBank/search";
import type { DocumentVersions, OpenPaperHistory } from "./document/versions";
import type { InstalledPlugin, PluginManifest, PluginReview } from "./plugins/manifest";
import type { DocumentOutputOptions } from "./document/output";
import type { AssistantConversation, AssistantConversationSummary, AssistantEvent, AssistantSendRequest, AssistantStatus, AssistantUiReply, AssistantUiRequest, OrganizeRecord } from "./agent/assistant";
import type { WhiteboardBlobData, WhiteboardBlobResult, WhiteboardData, WhiteboardExportPdfRequest, WhiteboardExportPngRequest, WhiteboardExportResult } from "./whiteboard/types";




import type { DocumentKind } from "./document/kinds";
import type { ChalkLeeNamedBoxStyle } from "./document/boxStyleCheck";
import type { SavedBoxStyle } from "./document/savedBoxStyle";
import type { ChalkLeeNamedPartStyle, SavedPartStyle } from "./document/savedPartStyle";
import type { ChalkLeeLayout } from "./document/layouts";
import type { FindPreset, FindPresetInput } from "./settings/findPresets";
import type { BackupApi } from "./settings/backup";
export type { DocumentKind } from "./document/kinds";

export interface WorkspaceDirectoryNode {
  kind: "directory";
  id: string;
  name: string;
  path: string;
  modifiedAt?: number;
  children: WorkspaceNode[];
}

export interface WorkspaceFileNode {
  kind: "file";
  id: string;
  fileId: string;
  name: string;
  path: string;
  extension: DocumentKind;
  size: number;
  modifiedAt: number;
  /** Filesystem creation time supplied by the workspace scan for ChalkLee archives. */
  createdAt?: number;
  status: "unparsed" | "editable";
  /**
   * Readable same-folder ChalkLee results for this exact source content, which hide it in the tree and take it along when
   * they move: set on originals, and on Markdown outside the skills folder. Hidden files stay in the snapshot.
   */
  convertedTo?: string[];
  /**
   * Same-folder ChalkLee converted from this file before it changed: they record its name, and the content they were
   * converted from is no longer in the folder. The original stays visible; it counts as converted, not as new work.
   */
  earlierConversions?: string[];
  /** For a PDF converted in parts and not yet whole: the ChalkLee beside it and how far it has got. It doesn't hide the PDF. */
  partConversion?: { path: string; count: number; parts: { from: number; to: number }[] };
  /**
   * ChalkLee converted from this Markdown, in its folder: by its content (as in `convertedTo`, but for a skill too), or by
   * its recorded name once the Markdown was edited afterwards (`edited`), when it is in view again.
   */
  markdownConversions?: Array<{ path: string; edited?: true }>;
  /** A skill in the workspace's "技能" folder (shared/skills.ts), with what it says it is for. */
  skill?: SkillInfo;
  /** A ChalkLee that failed archive, content or image validation during this scan. */
  unreadable?: boolean;
  /** An original the teacher keeps for reading, such as a textbook: left out of conversion counts and batches. */
  noConversion?: boolean;
  /** Teacher-selected originals beside this paper. An empty list disables automatic matching. */
  answerPaths?: string[];
  /** Device and inode, to recognise the same file after it is moved or renamed outside ChalkLee. */
  identity?: string;
}

export type WorkspaceNode = WorkspaceDirectoryNode | WorkspaceFileNode;

export interface WorkspaceSnapshot {
  /** Present after moving the legacy archive, including when no names collided. */
  archiveRenames?: import("./questionBank/archivePaths").ArchiveRenames;
  root: WorkspaceDirectoryNode;
  scannedAt: number;
  fileCount: number;
}

export interface WorkspaceFileClipboard {
  operation: "copy" | "cut";
  path: string;
  name: string;
  kind: WorkspaceNode["kind"];
}

export interface WorkspaceFileMutation {
  kind: "copy" | "move" | "rename" | "trash";
  sourcePath: string;
  targetPath?: string;
  /** Originals that moved along with the ChalkLee hiding them, keeping their names. */
  attached?: Array<{ sourcePath: string; targetPath: string }>;
  /** Originals that could not go along, e.g. because the target folder has a file of the same name; they stay put. */
  kept?: string[];
  clipboard: WorkspaceFileClipboard | null;
  snapshot?: WorkspaceSnapshot;
}

/** Files and folders dropped into the tree from outside; the first imported item is `targetPath`. */
export interface WorkspaceImportResult extends WorkspaceFileMutation {
  kind: "copy";
  imported: string[];
  /** Names left out: unsupported files, links, or folders without documents. */
  skipped: string[];
}

/**
 * A part of a split: pages of a PDF (from 1, in order), or the top-level blocks of a ChalkLee from `firstId` to
 * `lastId`; without `lastId`, up to where the next part starts, or to the end.
 */
export type WorkspaceSplitPart = { name: string; pages: number[] } | { name: string; firstId: string; lastId?: string };

/** New files a merge or split made beside its source, in order; `targetPath` is the first. */
export interface WorkspaceCombineResult extends WorkspaceFileMutation {
  kind: "copy";
  created: string[];
}

export type WorkspaceChangeKind = "added" | "changed" | "removed" | "directory-added" | "directory-removed";

export interface WorkspaceChange {
  kind: WorkspaceChangeKind;
  path: string;
  at: number;
}

/** A folder opened before, most recent first; the current workspace is among them. */
export interface RecentWorkspace {
  path: string;
  name: string;
}

/** Another computer's ChalkLee opened from here, most recent first; `name` is its address without the scheme. */
export interface RemoteConnection {
  url: string;
  name: string;
}

export interface DocumentBytes {
  /** Present when a large paper was unchanged throughout its read. */
  fingerprint?: string;
  data: ArrayBuffer;
  modifiedAt: number;
  size: number;
  identity?: string;
}

/** Large desktop files are read in bounded ranges, all from the same revision. */
export type DocumentRanges = Omit<DocumentBytes, "data"> & { fingerprint: string };
export type DocumentRead = DocumentBytes | DocumentRanges;

export interface WriteDocumentResult {
  /** Identifies the saved bytes for a preview of a large paper. */
  fingerprint?: string;
  modifiedAt: number;
  size: number;
  /** A save replaces the file, so its identity changes with it. */
  identity?: string;
  /** A saved skill's use, as the next scan would read it. */
  skill?: SkillInfo;
}

export interface OpenDocumentInAppRequest {
  path: string;
  page?: number;
}

export interface DesktopDocumentOpenRequest {
  requestId: string;
  workspaceRoot: string;
  file: WorkspaceFileNode;
  page?: number;
  source?: "system";
}

export type ChooseChalkLeeImageResult =
  | { canceled: true }
  | {
      canceled: false;
      fileName: string;
      mediaType: string;
      data: ArrayBuffer;
    };

export interface ExportChalkLeePdfRequest {
  sourcePath: string;
  suggestedName: string;
  view?: DocumentOutputOptions;
  /** A matching desktop editor has mounted exactly these sheets, including any page selection. */
  preparedPages?: number;
  /** How much the printer shrinks those sheets, laid out larger than the paper. */
  printScale?: number;
  /** Includes unsaved edits for a separate rendering or a paired student copy. */
  data?: ArrayBuffer;
  page: {
    size: "A4" | "A3" | "Letter" | "slide" | "custom";
    orientation: "portrait" | "landscape";
    widthPt?: number;
    heightPt?: number;
    marginsPt: { top: number; right: number; bottom: number; left: number };
    printBackground: boolean;
  };
}

export type ExportChalkLeePdfResult =
  | { canceled: true }
  | { canceled: false; filePath: string; byteLength: number; studentPath?: string };

/** The browser editor receives exports as downloads on its own device instead of saving through this computer's dialog. */
export type BrowserConnection = "connected" | "reconnecting" | "expired" | "workspace-unavailable";

export type BrowserDownloadRequest =
  | { format: "pdf"; request: ExportChalkLeePdfRequest }
  | { format: "docx" | "wsd"; request: ExportChalkLeeEditableRequest }
  | { format: "md"; request: ExportChalkLeeMdRequest }
  | { format: "whiteboard-pdf"; request: WhiteboardExportPdfRequest };

export interface BrowserDownloadFile {
  name: string;
  mediaType: string;
  data: ArrayBuffer;
}

export interface ExportChalkLeeEditableRequest extends DocumentOutputOptions {
  sourcePath: string;
  suggestedName: string;
  /** Current editor content and resources, including changes not yet saved. */
  data: ArrayBuffer;
  answers: boolean;
  analysis: boolean;
}

export interface ExportChalkLeeMdRequest extends DocumentOutputOptions {
  sourcePath: string;
  suggestedName: string;
  /** Current editor content and resources, including changes not yet saved. */
  data: ArrayBuffer;
}

export type ExportChalkLeeMdResult =
  | { canceled: true }
  | { canceled: false; filePath: string; byteLength: number; imageCount: number };

export interface ChalkLeePluginApi {
  list(): Promise<InstalledPlugin[]>;
  /** Built-in plugins the teacher removed, which can be brought back. */
  removedBuiltins(): Promise<PluginManifest[]>;
  restoreBuiltin(id: string): Promise<InstalledPlugin>;
  /** A package read and checked, or null when the file dialog was cancelled. */
  choosePackage(): Promise<PluginReview | null>;
  reviewFile(path: string): Promise<PluginReview>;
  chooseFolder(): Promise<PluginReview | null>;
  /** Reads a plugin in development again, when it asks for more than was allowed. */
  reviewFolder(id: string): Promise<PluginReview>;
  discardReview(ticket: string): Promise<void>;
  install(ticket: string): Promise<InstalledPlugin>;
  remove(id: string): Promise<void>;
  /** Asks where to save; false when cancelled. */
  exportPackage(id: string): Promise<boolean>;
  call(id: string, method: string, params: unknown, context: { documentPath?: string | null }): Promise<unknown>;
  onChange(listener: () => void): () => void;
}

export type WindowControlAction = "minimize" | "maximize" | "close";

export interface WindowControlState {
  maximized: boolean;
  fullScreen: boolean;
}

/** Windows draws no caption bar, so the title bar carries the window's own minimize, maximize and close buttons. */
export interface WindowControlsApi {
  /** "maximize" toggles between maximized and restored, and leaves full screen first. */
  act(action: WindowControlAction): void;
  state(): Promise<WindowControlState>;
  onState(listener: (state: WindowControlState) => void): () => void;
}

/** Only a desktop window can confirm that the file was saved to disk. */
export interface WorkspaceDownloadNotice {
  name: string;
  state: "sent" | "interrupted" | "completed" | "cancelled";
}

export interface ChalkLeeDesktopApi extends BackupApi {
  platform: string;
  /** Present only in a browser; `remote` on another device, which cannot act on this computer's screen or files. */
  browser?: {
    /** A paired desktop window can direct this computer's external apps to its workspace. */
    externalAi?: boolean;
    remote: boolean;
    /** ChalkLee runs without a window there (`--headless`): its models and devices are set up from this page. */
    server: boolean;
    /** Whether this computer's ChalkLee can be reached; "expired" when the link's credential no longer works. */
    connection(): BrowserConnection;
    onConnectionChange(listener: (state: BrowserConnection) => void): () => void;
    /** Files from the device showing the page, copied into a workspace folder as files dropped from Finder are. */
    uploadFiles(files: File[], directoryPath: string): Promise<WorkspaceImportResult>;
    /** On another device: saves workspace files there as they are, one file as itself and folders or several as a ZIP. */
    downloadEntries(paths: string[]): Promise<string>;
    onDownload(listener: (notice: WorkspaceDownloadNotice) => void): () => void;
  };
  /** Present only on Windows. */
  windowControls?: WindowControlsApi;
  /** Includes native full screen, even when the page itself is not presenting. */
  onWindowFullScreen?(listener: (fullScreen: boolean) => void): () => void;
  /** A heartbeat may also deliver pending reads if the page missed the original notifications. */
  registerAgentEditor(editorId: string, path: string): Promise<AgentEditorRequest[] | void>;
  unregisterAgentEditor(editorId: string): Promise<void>;
  onAgentEditorRequest(listener: (request: AgentEditorRequest) => void): () => void;
  reportAgentEditorReply(reply: AgentEditorReply): Promise<void>;
  /**
   * Whether any open document has unsaved edits, so closing the window or quitting asks first; and whether an editor
   * lies over the documents, so closing the window closes that instead.
   */
  reportUnsavedChanges(unsaved: boolean, inEditor: boolean): void;
  /** The window is closing or the app quitting; answer whether to go on. */
  onCloseRequest(listener: (kind: "close" | "quit" | "update" | "restore") => void): () => void;
  answerCloseRequest(proceed: boolean): void;
  getConversionTasks(): Promise<ConversionTask[]>;
  startConversion(request: StartConversionRequest): Promise<ConversionTask>;
  stopConversion(id: string): Promise<void>;
  /** Stops, continues or decides proofreading for every task of one batch. */
  conversionBatch(batchId: string, action: ConversionBatchAction): Promise<void>;
  copyConversionInstruction(sourcePath: string, resume?: boolean): Promise<void>;
  resumeConversion(id: string): Promise<ConversionTask>;
  /** Has the finished first draft proofread against the original; the corrections go into that document. */
  proofreadConversion(id: string): Promise<ConversionTask>;
  /** Keeps the first draft as the finished conversion. */
  skipProofread(id: string): Promise<ConversionTask>;
  /** The teacher has read the summary of a finished proofread. */
  acknowledgeProofread(id: string): Promise<void>;
  acknowledgeUnfinishedConversion(id: string): Promise<void>;
  reviewConversionFollowUp(id: string, key: string, checked?: boolean): Promise<void>;
  reopenConversionFollowUp(id: string): Promise<void>;
  dismissConversionTasks(workspaceRoot: string): Promise<void>;
  /** The document a conversion that did not finish left behind, which deleting it takes along; null when there is none. */
  unfinishedConversionDocument(id: string): Promise<string | null>;
  /** Forgets a conversion that did not finish, as though the original was never converted. */
  deleteConversion(id: string): Promise<void>;
  openConversionTask(id: string, target: "source" | "result"): Promise<{ snapshot: WorkspaceSnapshot; file: WorkspaceFileNode }>;
  onConversionTasks(listener: (tasks: ConversionTask[]) => void): () => void;
  /** A click on the system notification of an ended conversion: its task, or null for several. */
  onConversionReveal(listener: (taskId: string | null) => void): () => void;
  onConversionPreparation(listener: (request: ConversionPreparationRequest) => void): () => void;
  reportConversionPreparation(reply: ConversionPreparationReply): void;
  /** Conversion worker only: one picture a Markdown original names by its web address. */
  /** The markers converting by rules follows in this workspace. */
  getConversionRules(): Promise<MarkerRuleSet>;
  saveConversionRules(rules: MarkerRuleSet): Promise<MarkerRuleSet>;
  /** 问 AI 这些段在纸上是什么类型：只回来标记，不动字；没认出来的段照实说不出来几段。 */
  classifyBlocks(request: ChalkLeeTypeAskRequest): Promise<ChalkLeeTypeAnswer>;
  /** What converting by rules would make of the whole original with these markers, nothing saved; null when newer markers came first. */
  previewRuleConversion(sourcePath: string, rules: MarkerRuleSet, joined?: string[]): Promise<RulePreview | null>;
  /** Done trying markers: the PDF pages read for it are let go. */
  endRuleConversionPreview(): Promise<void>;
  /** How far reading a PDF for trying markers has got. */
  onRuleConversionPreviewProgress(listener: (progress: { sourcePath: string; message: string }) => void): () => void;
  fetchRemoteImage(url: string): Promise<{ ok: true; mediaType: string; data: Uint8Array } | { ok: false; reason: string }>;
  conversionPreparationReady(): void;
  getAiSettings(): Promise<AiSettings>;
  testAiConnection(): Promise<string>;
  /** Only the assistant's thinking selector needs to start a CLI to discover uncached levels. */
  listAiServices(purpose?: "settings" | "assistant"): Promise<AiServicesView>;
  getSearchSettings(): Promise<SearchSettingsView>;
  /** Off, DeepSeek or an added service's id. */
  chooseSearch(choice: string): Promise<SearchSettingsView>;
  saveSearchConfig(draft: SearchConfigDraft): Promise<SearchSettingsView>;
  deleteSearchConfig(id: string): Promise<SearchSettingsView>;
  revealSearchKey(id: string): Promise<string>;
  testSearchConnection(draft: SearchConfigDraft): Promise<SearchConnectionTest>;
  /** Who recognizes scanned originals for conversion: the conversion model, DeepSeek OCR or an added OCR model. */
  getOcrSettings(): Promise<OcrSettingsView>;
  /** The conversion model, DeepSeek OCR or an added model's id. */
  chooseOcr(choice: string): Promise<OcrSettingsView>;
  /** What external AI applications may read scanned pages with. */
  chooseExternalOcr(choice: string): Promise<OcrSettingsView>;
  setExternalOcrFallback(enabled: boolean): Promise<OcrSettingsView>;
  /** The balance of the OCR external AI applications read with ran out, and another added one went on. */
  onOcrSwitched(listener: (switched: OcrSwitched) => void): () => void;
  saveOcrConfig(draft: OcrConfigDraft): Promise<OcrSettingsView>;
  deleteOcrConfig(id: string): Promise<OcrSettingsView>;
  revealOcrKey(id: string, field: OcrKeyField): Promise<string>;
  testOcrConnection(draft: OcrConfigDraft): Promise<OcrConnectionTest>;
  saveAiService(draft: AiServiceDraft): Promise<AiServicesView & { savedId: string }>;
  deleteAiService(id: string): Promise<AiServicesView>;
  /** Decrypts a saved key when the person asks to view it. */
  revealAiKey(id: string): Promise<string>;
  /** The model the AI panel converses with. */
  selectAiModel(serviceId: string, model: string): Promise<AiServicesView>;
  setAssistantUsageLimit(enabled: boolean): Promise<AiServicesView>;
  /** The model chosen in settings for converting originals. */
  selectConversionModel(serviceId: string, model: string): Promise<AiServicesView>;
  setConversionFallback(enabled: boolean): Promise<AiServicesView>;
  /** The 转换要求 each converted paper is tidied by; empty text clears them. */
  setConversionRequirements(text: string): Promise<AiServicesView>;
  /** The model chosen in settings for redrawing pictures; without one, the conversion model redraws them. */
  selectRedrawModel(choice: { serviceId: string; model: string } | null): Promise<AiServicesView>;
  /** The 重画要求 every picture drawn anew keeps to; empty text clears them. */
  setRedrawRequirements(text: string): Promise<AiServicesView>;
  /** How much the AI panel's model thinks before answering. */
  setAiReasoning(level: AiReasoning): Promise<AiServicesView>;
  testAiService(draft: AiServiceDraft): Promise<AiServiceTestResult>;
  listAiModels(draft: AiServiceDraft): Promise<string[]>;
  /** Command-line tools found on this computer, to offer when adding a configuration. */
  detectAiClis(): Promise<AiCliInstallation[]>;
  useLocalWorkspaceForMcp?(): Promise<McpSettingsView>;
  /** Which workspace external AI apps use, or whether they may connect, changed; possibly from another window. */
  onMcpSettingsChanged?(listener: () => void): () => void;
  /** From a window on another computer's workspace: shows 外部 AI 连接 in this computer's own window. */
  openLocalMcpSettings?(): Promise<void>;
  /** The other end of it: this window is asked to show 外部 AI 连接. */
  onOpenMcpSettings?(listener: () => void): () => void;
  getMcpSettings(): Promise<McpSettingsView>;
  setMcpEnabled(enabled: boolean): Promise<McpSettingsView>;
  getRemoteAccess(): Promise<RemoteAccessView>;
  setRemoteWorkspaceShared(path: string, shared: boolean): Promise<RemoteAccessView>;
  setRemoteAccessEnabled(enabled: boolean): Promise<RemoteAccessView>;
  removeRemoteDevice(id: string): Promise<RemoteAccessView>;
  /** A device paired, or the pairing code changed. */
  onRemoteAccessChanged(listener: (view: RemoteAccessView) => void): () => void;
  /** Whether closing the window hides it in the notification area rather than quitting. */
  getCloseToTray(): Promise<boolean>;
  setCloseToTray(enabled: boolean): Promise<boolean>;
  /** This computer's default document faces (设置“文档默认字体”), for Word exported without the window: ChalkLee AI, external AI. */
  reportDocumentFonts(fonts: { latin: string; chinese: string }): Promise<void>;
  getAboutInfo(): Promise<AboutInfo>;
  getAppUpdateState(): Promise<AppUpdateState>;
  checkAppUpdate(): Promise<AppUpdateState>;
  dismissAppUpdate(version: string): Promise<AppUpdateState>;
  manageAppUpdate(action: "download" | "cancel" | "install", version: string): Promise<void>;
  openAppUpdateDownload(target?: "installer" | "release"): Promise<void>;
  onAppUpdateState(listener: (state: AppUpdateState) => void): () => void;
  revealAppData(): Promise<void>;
  /** The folder with ChalkLee's log, for sending along with a problem report. */
  revealLogs(): Promise<void>;
  /** Opens the license text that ships with the app in the system's text viewer. */
  openLicense(): Promise<void>;
  /** Opens the upstream project page (source repository) in the browser. */
  openProjectHome(): Promise<void>;
  copyText(text: string): Promise<void>;
  readText(): Promise<string>;
  /** 我的样式: box styles saved from 盒子属性, shared by every workspace. */
  listBoxStyles(): Promise<SavedBoxStyle[]>;
  saveBoxStyle(style: ChalkLeeNamedBoxStyle): Promise<SavedBoxStyle[]>;
  renameBoxStyle(id: string, name: string): Promise<SavedBoxStyle[]>;
  deleteBoxStyle(id: string): Promise<SavedBoxStyle[]>;
  listPartStyles(): Promise<SavedPartStyle[]>;
  savePartStyle(style: ChalkLeeNamedPartStyle): Promise<SavedPartStyle[]>;
  renamePartStyle(id: string, name: string): Promise<SavedPartStyle[]>;
  deletePartStyle(id: string): Promise<SavedPartStyle[]>;
  /** 我的模板: whole looks saved from a document, shared by every workspace; built-in ones ship with the app. */
  listLayouts(): Promise<ChalkLeeLayout[]>;
  saveLayout(layout: ChalkLeeLayout): Promise<ChalkLeeLayout[]>;
  renameLayout(name: string, next: string): Promise<ChalkLeeLayout[]>;
  deleteLayout(name: string): Promise<ChalkLeeLayout[]>;
  /** 常用搜索: conditions saved from the find bar, shared by every document and both editors. */
  listFindPresets(): Promise<FindPreset[]>;
  saveFindPreset(input: FindPresetInput): Promise<FindPreset[]>;
  deleteFindPreset(id: string): Promise<FindPreset[]>;
  /** The layout new documents start in; null for the standard look. */
  importDocument(input: PreparedImport): Promise<ImportResult>;
  cancelImport(sourcePath: string): Promise<void>;
  onImportProgress(listener: (progress: ImportProgress) => void): () => void;
  readImportHistory(documentPath: string): Promise<ImportHistory | null>;
  /** The desktop tab associates the record's warnings with its verified copy of the paper. */
  readOpenPaperImportRecord?(documentPath: string, paper: OpenPaperHistory): Promise<ImportHistory | null>;
  /** Automatic versions of a ChalkLee, newest first, with its first conversion when it has one. */
  listDocumentVersions(documentPath: string, paper?: OpenPaperHistory): Promise<DocumentVersions>;
  /** A version (or "initial") as a new ChalkLee beside the document. */
  copyDocumentVersion(documentPath: string, versionId: string): Promise<WorkspaceFileNode>;
  /** Puts a version back in place; the current content is kept as a version first. */
  restoreDocumentVersion(documentPath: string, versionId: string, expectedModifiedAt: number | null): Promise<WriteDocumentResult>;
  /** Asks for a folder and returns it, or null when the teacher cancels; nothing is opened yet. */
  chooseWorkspaceFolder(): Promise<string | null>;
  /** Folders opened before that are there now, most recent first. */
  listRecentWorkspaces(): Promise<RecentWorkspace[]>;
  /** Takes a folder off that list, leaving the folder itself alone, and returns the list as it is now. */
  forgetRecentWorkspace(path: string): Promise<RecentWorkspace[]>;
  /** Other computers' ChalkLee opened before. */
  listRemoteConnections(): Promise<RemoteConnection[]>;
  /**
   * Opens another computer's ChalkLee, at the address its remote access shows, in a window of its own; throws, in
   * words for the teacher, when it does not answer there. Returns the list with it first.
   */
  connectRemote(address: string, appearance?: WindowAppearance): Promise<RemoteConnection[]>;
  forgetRemoteConnection(url: string): Promise<RemoteConnection[]>;
  /** Opens a folder from `listRecentWorkspaces`, or the one `chooseWorkspaceFolder` just returned, as the workspace. */
  openWorkspaceFolder(path: string): Promise<WorkspaceListing>;
  restoreWorkspace(): Promise<WorkspaceListing | null>;
  refreshWorkspace(): Promise<WorkspaceListing>;
  revealWorkspaceEntry(path: string): Promise<void>;
  /** Opens a document other than a ChalkLee in the app this computer uses for its type, such as Word or WPS. */
  openInDefaultApp(path: string): Promise<void>;
  /** Marks an original as kept for reading (`needed` false) or brings it back to conversion; returns the new scan. */
  setAnswerLinks(paper: string, answers: string[]): Promise<WorkspaceSnapshot>;
  setOriginalConversionNeeded(path: string, needed: boolean): Promise<WorkspaceSnapshot>;
  copyWorkspacePath(path: string, relative?: boolean): Promise<void>;
  /** Folders and files kept in 收藏夹 above the tree, as absolute paths; some may no longer be there. */
  listWorkspaceFavorites(): Promise<string[]>;
  /** Adds entries or removes them; returns the new list. */
  setWorkspaceFavorites(paths: string[], favorite: boolean): Promise<string[]>;
  getWorkspaceFileClipboard(): Promise<WorkspaceFileClipboard | null>;
  setWorkspaceFileClipboard(path: string, operation: "copy" | "cut"): Promise<WorkspaceFileClipboard>;
  clearWorkspaceFileClipboard(): Promise<void>;
  pasteWorkspaceEntry(directoryPath: string): Promise<WorkspaceFileMutation>;
  duplicateWorkspaceEntry(path: string): Promise<WorkspaceFileMutation>;
  renameWorkspaceEntry(path: string, name: string): Promise<WorkspaceFileMutation>;
  trashWorkspaceEntry(path: string): Promise<WorkspaceFileMutation>;
  /**
   * Copy or move without the shared file clipboard. `withOriginals`: a moved ChalkLee takes the originals it hides along,
   * as a move in the tree does; the organize tool plans those moves itself.
   */
  transferWorkspaceEntry(path: string, directoryPath: string, operation: "copy" | "cut", withOriginals?: boolean): Promise<WorkspaceFileMutation>;
  /** Copies files dropped from outside the app into a workspace folder. */
  importWorkspaceEntries(paths: string[], directoryPath: string): Promise<WorkspaceImportResult>;
  /** Several PDFs, or several ChalkLee, as one new file beside the first; the files themselves stay. */
  mergeWorkspaceEntries(paths: string[], name: string): Promise<WorkspaceCombineResult>;
  /** A PDF or ChalkLee as several new files beside it; the file itself stays. */
  splitWorkspaceEntry(path: string, parts: WorkspaceSplitPart[]): Promise<WorkspaceCombineResult>;
  /** The disk path of a dropped file; empty for content that is not a file on disk. */
  pathForFile(file: File): string;
  readDocument(path: string): Promise<DocumentRead>;
  readDocumentRange?(path: string, fingerprint: string, offset: number, length: number): Promise<ArrayBuffer>;
  matchesOpenPaper?(path: string, fingerprint: string): Promise<boolean>;
  /** A picture a Markdown note shows from its folder, by its address in the note; null when the workspace has no such picture. */
  readMarkdownImage(path: string, src: string): Promise<{ data: ArrayBuffer; mediaType: string } | null>;
  /** Where the desktop app serves a workspace HTML page; null where pages run from their bytes instead. */
  htmlPageUrl(path: string): Promise<string | null>;
  openDocumentInApp(request: OpenDocumentInAppRequest): Promise<void>;
  activateDocumentWorkspace(requestId: string): Promise<WorkspaceSnapshot>;
  onDocumentOpenRequest(listener: (request: DesktopDocumentOpenRequest) => void): () => void;
  reportDocumentOpened(requestId: string, error?: string): void;
  writeDocument(path: string, data: ArrayBuffer, expectedModifiedAt: number | null): Promise<WriteDocumentResult>;
  createChalkLee(directoryPath: string, fileName: string, data: ArrayBuffer): Promise<WorkspaceFileNode>;
  createSkill(root: string, draft: SkillDraft): Promise<{ directory: WorkspaceDirectoryNode; packageDirectory: WorkspaceDirectoryNode; file: WorkspaceFileNode }>;
  createDirectory(directoryPath: string, name: string): Promise<WorkspaceDirectoryNode>;
  chooseChalkLeeImage(): Promise<ChooseChalkLeeImageResult>;
  exportChalkLeePdf(request: ExportChalkLeePdfRequest, onProgress?: (message: string) => void): Promise<ExportChalkLeePdfResult>;
  exportChalkLeeDocx(request: ExportChalkLeeEditableRequest): Promise<ExportChalkLeePdfResult>;
  exportChalkLeeWsd(request: ExportChalkLeeEditableRequest): Promise<ExportChalkLeePdfResult>;
  exportChalkLeeMd(request: ExportChalkLeeMdRequest): Promise<ExportChalkLeeMdResult>;
  /** Reads persisted whiteboard strokes and layout for one question in one workspace document. */
  readWhiteboard(filePath: string, documentId: string, questionId: string): Promise<WhiteboardData | null>;
  /** Saves persisted whiteboard data under `.chalklee/whiteboard/`, isolated per document path. */
  writeWhiteboard(filePath: string, data: WhiteboardData): Promise<WhiteboardData>;
  exportWhiteboardPng(request: WhiteboardExportPngRequest): Promise<WhiteboardExportResult>;
  exportWhiteboardPdf(request: WhiteboardExportPdfRequest): Promise<WhiteboardExportResult>;
  /** Saves a pasted image as a content-addressed file under `.chalklee/whiteboard/blobs/`. */
  saveWhiteboardBlob?(bytes: ArrayBuffer, mimeType: string): Promise<WhiteboardBlobResult>;
  /** Reads a content-addressed image from `.chalklee/whiteboard/blobs/`. */
  readWhiteboardBlob?(blobId: string): Promise<WhiteboardBlobData | null>;
  /** Copies a rendered whiteboard PNG image directly to the system clipboard. */
  copyWhiteboardPng?(png: ArrayBuffer): Promise<void>;
  /** Captures a region of the current window (CSS pixels relative to viewport) as PNG bytes. */
  captureWindowRect?(rect: { x: number; y: number; width: number; height: number }): Promise<ArrayBuffer>;
  /** Copies PNG bytes directly to the system clipboard. */
  copyImagePng?(png: ArrayBuffer): Promise<void>;
  /** Redraws a picture, or changes its redrawing, with the model that converts documents. Only in the desktop window. */
  redrawFigure?(request: FigureRedrawRequest): Promise<FigureRedrawResult>;
  cancelFigureRedraw?(id: string): Promise<void>;
  /** Turns the questions in a picture of a document into editable ones in its place. Only in the desktop window. */
  recognizePictureQuestions?(request: PictureQuestionsRequest): Promise<PictureQuestionsResult>;
  cancelPictureQuestions?(imageId: string): Promise<void>;
  /** The pictures a document's questions were recognized from that can still be shown, the latest last. */
  listPictureOriginals?(documentId: string): Promise<PictureOriginal[]>;
  /** One of them as a data URL; null when it has been cleared away. */
  readPictureOriginal?(documentId: string, id: string): Promise<string | null>;
  /** Copies what to tell an AI app outside ChalkLee to draw these pictures of a document, or change one as `said`. */
  copyFigureInstruction?(path: string, figures: FigureHandOffItem[], said?: string): Promise<void>;
  /** Copies what to tell an AI app outside ChalkLee to put right the places framed beside a document, against its original. */
  copySourceFrameInstruction?(path: string, sourcePath: string | null, handOff: SourceFrameHandOff): Promise<void>;
  /** What was done to a document's picture, oldest first, and adding to it. */
  readFigureSteps?(path: string, documentId: string, imageId: string): Promise<FigureStep[]>;
  /** The ids of a document's pictures something was done to. */
  figuresWithSteps?(documentId: string): Promise<string[]>;
  addFigureStep?(path: string, documentId: string, imageId: string, step: FigureStep): Promise<void>;
  onWorkspaceChange(listener: (change: WorkspaceChange) => void): () => void;
  searchQuestionBank(request: QuestionBankSearchRequest): Promise<QuestionBankSearchResponse>;
  /** Revalidate a result for the same request. Null means the index and its tag groups are unchanged. */
  searchQuestionBankIfChanged?(request: QuestionBankSearchRequest, version: string): Promise<QuestionBankSearchResponse | null>;
  readQuestionBankOverview(): Promise<QuestionBankOverview>;
  /** Saved ChalkLee documents with a note, so the file tree can find a document by it. */
  readDocumentNotes?(): Promise<Array<{ path: string; note: string }>>;
  /** `part` reads subquestion `questionId` by itself with its group's material, as a basket item with `groupId`. */
  readQuestionSnapshot(path: string, questionId: string, includeSolutionAssets?: boolean, part?: boolean): Promise<QuestionSnapshot>;
  /** Explanations under headings and in boxes of the saved ChalkLee documents, for the library's 知识. */
  searchKnowledge?(request: KnowledgeSearchRequest): Promise<KnowledgeSearchResponse>;
  readKnowledgeSnapshot?(path: string, knowledgeId: string): Promise<KnowledgeSnapshot>;
  dismissKnowledge?(path: string | ReadonlyArray<{ path: string; knowledgeId: string }>, knowledgeId?: string): Promise<{ undoId: string | null }>;
  /** Renames a piece of knowledge or gives it other knowledge points, in every document holding it; an empty name or none goes back to its own. */
  editKnowledge?(path: string, knowledgeId: string, patch: { title?: string | null; tags?: string[]; grade?: number | null }): Promise<{ undoId: string | null; papers: number }>;
  undoKnowledgeChange?(undoId: string): Promise<KnowledgeUndoResult>;
  /** A piece of knowledge as its document holds it now, unsaved edits included, for editing on its library card. */
  readKnowledgeForEdit?(path: string, knowledgeId: string): Promise<KnowledgeForEdit>;
  /**
   * Saves a card's edit of a piece of knowledge to its document and to the copies that read the same; `key` is what it
   * said when opened. `pictures` are the ones made on the card. Says the piece's first block, which an edit can change.
   */
  saveKnowledgeContent?(path: string, knowledgeId: string, key: string, after: QuestionContentNode[], pictures?: QuestionCardPicture[]): Promise<QuestionContentSaveResult & { knowledgeId: string }>;
  undoKnowledgeContent?(undoId: string): Promise<KnowledgeUndoResult>;
  /** The question's first figure (stem first), for compact basket rows; null when it has none. */
  readQuestionThumbnail(path: string, questionId: string): Promise<QuestionThumbnail | null>;
  /** Re-reads the saved document; null when the question is not in its saved content. */
  readQuestionBankEntry(path: string, questionId: string): Promise<QuestionBankEntry | null>;
  /** The documents a saved question belongs to and those it was put into, as the library index knows them; null when it is not in the index. */
  readQuestionWhereabouts?(path: string, questionId: string): Promise<QuestionWhereabouts | null>;
  readQuestionBasket(): Promise<QuestionBasketItem[]>;
  writeQuestionBasket(items: QuestionBasketReference[]): Promise<QuestionBasketItem[]>;
  /** Keeps a ready-made question at the end of this month's 归档题目 document (made on first use), keeping its ID when free, and indexes it. */
  collectQuestion?(node: { type: "question" | "questionGroup"; attrs: Record<string, unknown>; content: unknown[] }): Promise<{ path: string; relativePath: string; documentTitle: string; questionId: string }>;
  /** Check the live question before replacing it. Only an explicit choice saves its latest revision. */
  isLastQuestionCopy(question: ReplacementQuestion): Promise<LastQuestionCopy>;
  keepReplacedQuestion(path: string, questionId: string, modifiedAt: number): Promise<KeptQuestions>;
  /** How many questions only these files or folders hold, which leave the library with them; `ready` is false while the library is still being read. */
  countOrphanQuestions?(paths: string[]): Promise<ArchivePreview>;
  readArchiveSummary?(path: string): Promise<{ total: number; saved: number } | null>;
  archiveDeletedQuestion?(copy: DeletedQuestionCopy): Promise<KeptQuestions>;
  archiveQuestions?(paths: string[], targets?: QuestionTarget[]): Promise<KeptQuestions>;
  /** Copies those questions to the end of this month's 归档题目 document, made on first use; the documents are saved first. */
  keepOrphanQuestions?(paths: string[]): Promise<KeptQuestions>;
  /** Where questions with these IDs are saved in the workspace, as the library index knows them. */
  locateQuestions?(questionIds: string[]): Promise<Array<{ path: string; relativePath: string; documentTitle: string; questionId: string }>>;
  /**
   * Changes tags, difficulty or score of a saved question from the library. An open paper
   * is saved first and updates in place (undoable); the paper before the change is kept as a version.
   */
  /** Saves on every copy of the question that disagrees; several papers changed come back with an undo. */
  updateQuestionAttributes(path: string, questionId: string, attrs: QuestionAttributePatch): Promise<QuestionAttributeSaveResult>;
  /** The kind called `name` (null for 普通题) given to questions of any number of documents, each document written once; they come back with one undo. */
  setQuestionsCategory(targets: QuestionTarget[], name: string | null): Promise<QuestionsEditResult>;
  /** `tag` added to questions of any number of documents, after the tags each holds; they come back with one undo. */
  tagQuestions(targets: QuestionTarget[], tag: string): Promise<QuestionsEditResult>;
  undoQuestionAttributes(undoId: string): Promise<QuestionAttributeUndoResult>;
  /** A question as its document holds it now, unsaved edits included, for editing on its library card. */
  readQuestionForEdit(path: string, questionId: string): Promise<QuestionForEdit>;
  /**
   * Saves a card's edit to its document and to the copies that read the same; `before` is what was opened. `pictures`
   * are the ones made on the card (cropped, replaced or put in), which the documents do not have yet.
   */
  saveQuestionContent(path: string, questionId: string, before: QuestionContentNode, after: QuestionContentNode, pictures?: QuestionCardPicture[]): Promise<QuestionContentSaveResult>;
  /** Clears `origin: "ai"` on the question's answers/analyses and on matching copies, returning an undo id. */
  confirmQuestionAiSolutions(path: string, questionId: string): Promise<QuestionContentSaveResult>;
  undoQuestionContent(undoId: string): Promise<QuestionAttributeUndoResult>;
  /** Every saved copy of the questions the teacher took out of the library. */
  readRemovedQuestions?(): Promise<QuestionBankRemovals>;
  /**
   * Takes questions out of the library or puts them back, each with every copy the library shows as the same
   * question. The documents keep their questions; only the library's record in the workspace changes.
   */
  setQuestionsRemoved?(questions: Array<{ path: string; questionId: string }>, removed: boolean): Promise<QuestionBankRemovals>;
  /** The question library's tag groups for the open workspace. */
  readQuestionTagTree(): Promise<QuestionTagTree>;
  /** Saves the tag groups; resolves with the tree as stored (normalized). */
  writeQuestionTagTree(tree: QuestionTagTree, workspaceRoot?: string): Promise<QuestionTagTree>;
  /** The workspace's choices about tagging: selected classifications by subject, and which groups came from a preset. Desktop window only. */
  readQuestionTagging?(): Promise<TaggingPreferences>;
  /** Changes them; `addPresets` records groups just added from a preset, `removePresets` forgets those of an add undone. Resolves with them as stored. Desktop window only. */
  updateQuestionTagging?(change: TaggingChange, workspaceRoot: string): Promise<TaggingPreferences>;
  backfillQuestionTags?(root: string, course: string, groupIds: string[]): Promise<TagBackfillResult>;
  stopTagBackfill?(root: string): Promise<void>;
  undoTagBackfill?(root: string, id: string): Promise<QuestionAttributeUndoResult>;
  onQuestionBankChange(listener: (change: QuestionBankChange) => void): () => void;
  /** Tag groups changed by ChalkLee AI; the window's own edits do not come back here. Desktop window only. */
  onQuestionTagTreeChange?(listener: (tree: QuestionTagTree) => void): () => void;
  /** Built-in assistant; available in the desktop window only. */
  assistant?: ChalkLeeAssistantApi;
  /** Directory organisations and their undo; desktop window only. */
  organize?: ChalkLeeOrganizeApi;
  /** Absent where plugins cannot run, such as the browser editor. */
  plugins?: ChalkLeePluginApi;
}

export interface ChalkLeeOrganizeApi {
  /** Records for these organisation ids in the current workspace; unknown ids are left out. */
  records(ids: string[]): Promise<OrganizeRecord[]>;
  /** Puts an organisation back exactly as recorded, without a model. */
  undo(id: string): Promise<OrganizeRecord>;
  /** An organisation in the current workspace was saved or undone, by anyone. */
  onChange(listener: (record: OrganizeRecord) => void): () => void;
}

export interface ChalkLeeAssistantApi {
  status(): Promise<AssistantStatus>;
  list(): Promise<AssistantConversationSummary[]>;
  open(id: string): Promise<AssistantConversation>;
  send(request: AssistantSendRequest): Promise<{ conversationId: string }>;
  abort(id: string): Promise<void>;
  retry(id: string): Promise<void>;
  /** Puts back what the latest run changed in documents; names what was put back and what could not be. */
  undoRun(id: string): Promise<{ restored: string[]; skipped: Array<{ path: string; reason: string }> }>;
  /** Restores what was just put back from the latest reply; names what was restored and what could not be. */
  redoRun(id: string): Promise<{ restored: string[]; skipped: Array<{ path: string; reason: string }> }>;
  approve(id: string, approvalId: string, allow: boolean): Promise<void>;
  remove(id: string): Promise<void>;
  onEvent(listener: (event: AssistantEvent) => void): () => void;
  onUiRequest(listener: (request: AssistantUiRequest) => void): () => void;
  replyUiRequest(reply: AssistantUiReply): Promise<void>;
}
