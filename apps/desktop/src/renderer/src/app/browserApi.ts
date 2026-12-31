import { HOST_OUTDATED, UNSUPPORTED_REQUEST } from "../../../shared/remoteAi";
import type { BrowserConnection, BrowserDownloadFile, BrowserDownloadRequest, ChalkLeeAssistantApi, ChalkLeeDesktopApi, ChooseChalkLeeImageResult, RecentWorkspace } from "../../../shared/contracts";
import type { AssistantEvent, AssistantUiRequest } from "../../../shared/agent/assistant";
import { decodeBrowserWire, encodeBrowserWire } from "../../../shared/browserWire";
import { readWorkspaceListing } from "../../../shared/workspaceListing";
import { sha256Subtle } from "./sha256";

/**
 * How this page reaches ChalkLee: this computer's own browser (with the link's credential, or opened without one),
 * a paired device, or a device still to pair.
 */
export type BrowserAccess = "local" | "local-unlinked" | "remote" | "remote-unpaired";
/** A paired device keeps its credential until it is removed in ChalkLee's settings. */
export const REMOTE_DEVICE_KEY = "chalklee-remote-device";
/** Set when ChalkLee no longer knows this device, so the pairing page can say why it is shown. */
export const REMOTE_REMOVED_KEY = "chalklee-remote-removed";

/** Served by remote access, which marks its page; this computer's own browser editor has no mark. */
export const isRemotePage = () => globalThis.document?.querySelector('meta[name="chalklee-access"]')?.getAttribute("content") === "remote";
/** Served by ChalkLee running without a window, where its paired devices set it up. */
export const isServerPage = () => isRemotePage() && globalThis.document?.querySelector('meta[name="chalklee-server"]')?.getAttribute("content") === "headless";

export function installBrowserApi(): BrowserAccess | undefined {
  if (window.chalkLee || !/^https?:$/.test(location.protocol)) return;
  installInsecureContextFallbacks();
  const remote = isRemotePage();
  const fragment = new URLSearchParams(location.hash.slice(1));
  let token: string | null;
  if (remote) {
    token = localStorage.getItem(REMOTE_DEVICE_KEY);
    if (!token) return "remote-unpaired";
  } else {
    token = fragment.get("token") ?? sessionStorage.getItem("chalklee-local-token");
    if (token) sessionStorage.setItem("chalklee-local-token", token);
    if (fragment.has("token")) history.replaceState(null, "", location.pathname + location.search);
    if (!token) return "local-unlinked";
  }
  const editorClientId = sessionStorage.getItem("chalklee-editor-client") ?? crypto.randomUUID();
  sessionStorage.setItem("chalklee-editor-client", editorClientId);
  // This load of the page, for ChalkLee AI: a step asked of a page before it reloaded must not run again after.
  const pageId = crypto.randomUUID();
  // Each page keeps its own choice. A request already sent stays bound to its original workspace.
  const headers = (root?: string) => ({ Authorization: `Bearer ${token}`, "X-ChalkLee-Page": pageId,
    ...(root ? { "X-ChalkLee-Workspace": encodeURIComponent(root) } : {}) });
  const selectionKey = "chalklee-remote-workspace";
  let selected: string | undefined;
  let generation = 0;
  const listeners = new Map<string, Set<(value: any) => void>>();
  // Removed in settings: back to the pairing page, once.
  const forgotten = () => {
    if (!remote || !localStorage.getItem(REMOTE_DEVICE_KEY)) return;
    localStorage.removeItem(REMOTE_DEVICE_KEY);
    localStorage.removeItem(selectionKey);
    sessionStorage.removeItem(selectionKey);
    sessionStorage.setItem(REMOTE_REMOVED_KEY, "1");
    location.reload();
  };
  const request = async (root: string | undefined, channel: string, args: unknown[]) => {
    if (!token) throw new Error("请使用 ChalkLee MCP 返回的编辑器链接打开文档。");
    let response: Response;
    try { response = await fetch("/api/invoke", { method: "POST", keepalive: channel === "agent-editor:unregister", headers: { "Content-Type": "application/json", ...headers(root) }, body: JSON.stringify({ channel, args: encodeBrowserWire(args) }) }); }
    catch { throw new Error(CONNECTION_LOST); }
    const reply = await response.json().catch(() => ({ error: response.status === 401 ? CREDENTIAL_EXPIRED : CONNECTION_LOST }));
    if (response.status === 401 && !remote) setConnection("expired");
    if (response.status === 401 && reply.unpaired) forgotten();
    if (reply.workspaceUnavailable && root === selected) setConnection("workspace-unavailable");
    if (!response.ok || reply.error) throw new Error(shell && reply.error === UNSUPPORTED_REQUEST ? HOST_OUTDATED : reply.error ?? "ChalkLee 连接失败。");
    return decodeBrowserWire(reply.value);
  };
  const listFolders = async (): Promise<RecentWorkspace[]> => {
    if (!remote) return [];
    // A desktop can also connect to an older host which only offers its current workspace.
    return request(undefined, "workspace:remote-list", []).catch(error => {
      if (error.message === UNSUPPORTED_REQUEST || error.message === HOST_OUTDATED) return [];
      throw error;
    });
  };
  const shell = remote && window.chalkLeeRemoteWindow?.ai || undefined;
  const address = () => ({ root: selected ?? "", page: pageId, token: token! });
  const externalConnection = async (enabled?: boolean) => {
    await ready;
    if (!shell || enabled && !selected) throw new Error("还未获取当前工作区，请刷新文件目录后重试。");
    const started = generation;
    const state = enabled === undefined ? await shell.control(address(), "status") : await shell.control(address(), "external", enabled);
    if (started !== generation) throw new Error("工作区已切换。");
    return {
      externalAiUse: state.use, enabled: state.external, running: state.external, url: "", launch: { command: "", args: [], env: {} },
      activeAgentConversions: 0, platform: "browser"
    };
  };
  const leave = async () => {
    if (shell && selected) await shell.control(address(), "leave");
  };
  const invoke = async (channel: string, ...args: unknown[]) => {
    if (remote) await ready;
    const started = generation;
    const result = await request(selected, channel, args);
    if (started !== generation) throw new Error("工作区已切换。");
    // A host can restore its default folder even when the initial folder list was unavailable.
    // Pin the returned path so the desktop can check that exact folder before enabling AI.
    if (remote && !selected && result && (channel === "workspace:restore" || channel === "workspace:refresh")) {
      const snapshot = readWorkspaceListing(result);
      selected = snapshot.root.path;
      sessionStorage.setItem(selectionKey, selected);
      return snapshot;
    }
    return result;
  };
  const download = async (request: BrowserDownloadRequest) => {
    const files = await invoke("chalklee:download", request) as BrowserDownloadFile[];
    files.forEach(saveDownload);
    return files;
  };
  const desktopOnly = () => Promise.reject(new Error("请在 ChalkLee 桌面应用中打开设置。"));
  // A server without a window is set up from its paired devices: services and their keys, which are sent but never
  // shown back, and the devices themselves.
  const server = remote && isServerPage();
  const serverSetting = <T extends unknown[]>(channel: string) => server ? (...args: T) => invoke(channel, ...args) as Promise<any> : desktopOnly;
  const on = (channel: string, listener: (value: any) => void) => {
    const entries = listeners.get(channel) ?? new Set();
    entries.add(listener); listeners.set(channel, entries);
    return () => { entries.delete(listener); };
  };
  const emit = (channel: string, value: unknown) => { for (const listener of listeners.get(channel) ?? []) listener(value); };
  // Whether ChalkLee can be reached, for the notice the page shows while it cannot.
  let connection: BrowserConnection = "connected";
  const connectionListeners = new Set<(state: BrowserConnection) => void>();
  const setConnection = (next: BrowserConnection) => {
    if (connection === next || connection === "expired") return;
    connection = next;
    // After sleep or a dropped network the same folder is taken up again; any other choice stays with the person.
    if (shell && selected) void shell.control(address(), next === "connected" ? "resume" : "pause").catch(() => {});
    for (const listener of connectionListeners) listener(next);
  };
  const ready = remote ? listFolders().then(folders => {
    const saved = sessionStorage.getItem(selectionKey) ?? localStorage.getItem(selectionKey);
    selected = folders.find(folder => folder.path === saved)?.path ?? folders[0]?.path;
    if (selected) sessionStorage.setItem(selectionKey, selected);
  }).catch(() => { /* Restore and the event stream handle connection errors. */ }) : undefined;
  let sequence = 0, instance = "", stopped = false, failures = 0;
  let polling: AbortController | undefined;
  // Each request waits until something happens, so a reply being written shows as it is written.
  const poll = async (started = generation) => {
    if (remote) await ready;
    if (started !== generation || stopped) return;
    polling = new AbortController();
    let nextDelay = 0;
    try {
      const response = await fetch(`/api/events?since=${sequence}&wait=1${instance ? `&instance=${instance}` : ""}`, { headers: headers(selected), signal: polling.signal });
      if (started !== generation) return;
      if (response.status === 401) { stopped = true; if (remote) forgotten(); else setConnection("expired"); return; }
      if (response.status === 409 && remote) {
        setConnection("workspace-unavailable");
        setTimeout(() => void poll(started), 5000);
        return;
      }
      if (!response.ok) throw new Error(String(response.status));
      const reply = await response.json();
      if (started !== generation) return;
      const restarted = Boolean(reply.reset) || connection === "workspace-unavailable";
      instance = reply.instance; sequence = reply.sequence; failures = 0;
      setConnection("connected");
      for (const event of reply.events) emit(event.channel, decodeBrowserWire(event.value));
      // ChalkLee started again while the page stayed open: read the workspace, the tasks and the conversations anew (the question bank's state comes with the reply).
      if (restarted) void resync();
    } catch {
      if (started !== generation) return;
      failures++;
      if (failures >= 3) setConnection("reconnecting");
      nextDelay = Math.min(5000, 500 * 2 ** Math.min(failures - 1, 4));
    }
    if (!stopped) setTimeout(() => void poll(started), nextDelay);
  };
  const resync = async (refresh = true) => {
    if (refresh) emit("workspace:changed", { kind: "changed", path: "", at: Date.now() });
    await invoke("conversion:list").then(tasks => emit("conversion:changed", tasks), () => undefined);
    await invoke("assistant:list").then(conversations => emit("assistant:event", { type: "list", conversations } satisfies AssistantEvent), () => undefined);
  };
  const openRemoteFolder = async (root: string) => {
    if (!remote) throw new Error("请在 ChalkLee 桌面应用中切换工作区。");
    await ready;
    const snapshot = readWorkspaceListing(await request(root, "workspace:restore", []));
    if (snapshot.root.path !== root) throw new Error("这个工作区已无法访问，请重新选择。");
    if (selected !== root) await leave();
    localStorage.setItem(selectionKey, root);
    sessionStorage.setItem(selectionKey, root);
    selected = root;
    generation++;
    setConnection("connected");
    polling?.abort();
    void poll();
    void resync(false);
    return snapshot;
  };
  window.addEventListener("pagehide", () => { stopped = true; polling?.abort(); void leave().catch(() => {}); }, { once: true });
  const assistant: ChalkLeeAssistantApi = {
    status: () => invoke("assistant:status"), list: () => invoke("assistant:list"), open: id => invoke("assistant:open", id),
    send: request => invoke("assistant:send", request), abort: id => invoke("assistant:abort", id), retry: id => invoke("assistant:retry", id),
    undoRun: id => invoke("assistant:undo-run", id), redoRun: id => invoke("assistant:redo-run", id),
    approve: (id, approvalId, allow) => invoke("assistant:approve", id, approvalId, allow), remove: id => invoke("assistant:delete", id),
    onEvent: listener => on("assistant:event", listener),
    // Only the steps of messages this page sent: they open documents and ask here.
    onUiRequest: listener => on("assistant:ui-request", (value: { page: string; request: AssistantUiRequest }) => { if (value.page === pageId) listener(value.request); }),
    replyUiRequest: reply => invoke("assistant:ui-reply", reply)
  };
  window.chalkLee = {
    platform: navigator.platform.toLowerCase().includes("mac") ? "darwin" : "browser",
    browser: {
      remote, server, externalAi: !!shell,
      connection: () => connection,
      onConnectionChange: listener => { connectionListeners.add(listener); return () => { connectionListeners.delete(listener); }; },
      uploadFiles: async (files, directoryPath) => invoke("workspace:upload-entries", directoryPath, await uploadPayload(files)),
      // The browser saves it as it arrives, to its downloads or where it asks, without holding it in the page.
      downloadEntries: async paths => {
        const { url, name } = await invoke("workspace:download", paths) as { url: string; name: string };
        const link = document.createElement("a");
        link.href = url; link.download = name; link.style.display = "none";
        document.body.append(link); link.click(); link.remove();
        return name;
      },
      // A desktop save dialog can still be cancelled after the server finishes sending.
      onDownload: listener => window.chalkLeeRemoteWindow?.onDownload?.(listener)
        ?? on("workspace:download-status", notice => {
          if (notice.state === "sent" || notice.state === "interrupted") listener(notice);
        })
    },
    assistant,
    registerAgentEditor: (id, path) => invoke("agent-editor:register", id, path, editorClientId),
    unregisterAgentEditor: id => invoke("agent-editor:unregister", id, editorClientId),
    reportAgentEditorReply: reply => invoke("agent-editor:reply", reply, editorClientId),
    onAgentEditorRequest: listener => on("agent-editor:request", listener),
    getConversionTasks: () => invoke("conversion:list"), startConversion: request => invoke("conversion:start", request),
    stopConversion: id => invoke("conversion:stop", id), conversionBatch: (batchId, action) => invoke("conversion:batch", batchId, action), resumeConversion: id => invoke("conversion:resume", id),
    proofreadConversion: id => invoke("conversion:proofread", id), skipProofread: id => invoke("conversion:skip-proofread", id),
    acknowledgeProofread: id => invoke("conversion:acknowledge-proofread", id),
    acknowledgeUnfinishedConversion: id => invoke("conversion:acknowledge-unfinished", id),
    reviewConversionFollowUp: (id, key, checked) => invoke("conversion:review-follow-up", id, key, checked),
    reopenConversionFollowUp: id => invoke("conversion:reopen-follow-up", id),
    copyConversionInstruction: shell ? async (sourcePath, resume) => {
      if (!(await externalConnection()).enabled) throw new Error("请先在设置的“外部 AI 连接”中连接这个远程工作区。");
      await copyBrowserText(await invoke("remote-ai:instruction", sourcePath, resume));
    } : (sourcePath, resume) => invoke("conversion:copy-instruction", sourcePath, resume),
    dismissConversionTasks: workspaceRoot => invoke("conversion:dismiss", workspaceRoot), unfinishedConversionDocument: id => invoke("conversion:unfinished-document", id), deleteConversion: id => invoke("conversion:delete", id), openConversionTask: (id, target) => invoke("conversion:open", id, target),
    onConversionTasks: listener => on("conversion:changed", listener), onConversionReveal: () => () => {},
    onConversionPreparation: () => () => {}, reportConversionPreparation: () => {}, conversionPreparationReady: () => {},
    fetchRemoteImage: async () => ({ ok: false, reason: "浏览器中不能转换原稿。" }),
    getConversionRules: () => invoke("conversion:rules"), saveConversionRules: rules => invoke("conversion:save-rules", rules),
    // 浏览器里没有模型通道：段落类型清单在这一步只能靠规则，别的话照实说。
    classifyBlocks: () => Promise.reject(new Error("识别段落类型要在 ChalkLee 桌面应用里用，浏览器中只能用规则。")),
    previewRuleConversion: (sourcePath, rules, joined) => invoke("conversion:rule-preview", sourcePath, rules, joined),
    endRuleConversionPreview: () => invoke("conversion:rule-preview-end"), onRuleConversionPreviewProgress: () => () => {},
    // The browser asks before leaving a page with unsaved edits by itself.
    reportUnsavedChanges: () => {}, onCloseRequest: () => () => {}, answerCloseRequest: () => {},
    getAiSettings: () => invoke("ai:settings"),
    // Settings change keys and agent access; the browser editor cannot reach them.
    // ChalkLee AI's model and thinking can be chosen here: the list names services and models, never keys.
    listAiServices: purpose => invoke("ai:services", purpose), selectAiModel: (serviceId, model) => invoke("ai:select-model", serviceId, model), setAiReasoning: level => invoke("ai:set-reasoning", level),
    saveAiService: serverSetting("ai:save-service"), deleteAiService: serverSetting("ai:delete-service"), revealAiKey: desktopOnly,
    setAssistantUsageLimit: serverSetting("ai:set-assistant-usage-limit"),
    selectConversionModel: serverSetting("ai:select-conversion-model"), setConversionFallback: serverSetting("ai:set-conversion-fallback"),
    setConversionRequirements: serverSetting("ai:set-conversion-requirements"),
    selectRedrawModel: serverSetting("ai:select-redraw-model"), setRedrawRequirements: serverSetting("ai:set-redraw-requirements"),
    getSearchSettings: serverSetting("search:settings"), chooseSearch: serverSetting("search:choose"), saveSearchConfig: serverSetting("search:save"),
    deleteSearchConfig: serverSetting("search:delete"), revealSearchKey: desktopOnly, testSearchConnection: serverSetting("search:test"),
    getOcrSettings: serverSetting("ocr:settings"), chooseOcr: serverSetting("ocr:choose"), chooseExternalOcr: serverSetting("ocr:choose-external"),
    setExternalOcrFallback: serverSetting("ocr:external-fallback"), onOcrSwitched: () => () => undefined, saveOcrConfig: serverSetting("ocr:save"),
    deleteOcrConfig: serverSetting("ocr:delete"), revealOcrKey: desktopOnly, testOcrConnection: serverSetting("ocr:test"),
    testAiService: serverSetting("ai:test-service"), listAiModels: serverSetting("ai:list-models"), detectAiClis: serverSetting("ai:detect-clis"),
    getMcpSettings: shell ? () => externalConnection() : desktopOnly,
    setMcpEnabled: shell ? enabled => externalConnection(enabled) : desktopOnly,
    onMcpSettingsChanged: listener => shell?.onChange(listener) ?? (() => {}),
    openLocalMcpSettings: shell ? () => shell.openSettings() : desktopOnly,
    // Without a window the server always listens; its devices are listed and removed here.
    getRemoteAccess: serverSetting("settings:remote"), setRemoteAccessEnabled: desktopOnly, setRemoteWorkspaceShared: desktopOnly, removeRemoteDevice: serverSetting("settings:remove-remote-device"),
    onRemoteAccessChanged: listener => server ? on("settings:remote-changed", listener) : () => {},
    getCloseToTray: desktopOnly, setCloseToTray: desktopOnly,
    // Word is exported by the desktop app only.
    reportDocumentFonts: () => Promise.resolve(),
    getAboutInfo: desktopOnly, getAppUpdateState: desktopOnly, checkAppUpdate: desktopOnly, dismissAppUpdate: desktopOnly, manageAppUpdate: desktopOnly, openAppUpdateDownload: desktopOnly, onAppUpdateState: () => () => {},
    revealAppData: desktopOnly, revealLogs: desktopOnly, openLicense: desktopOnly, openProjectHome: desktopOnly, copyText: copyBrowserText, readText: readBrowserText,
    listBoxStyles: () => invoke("box-styles:list"), saveBoxStyle: style => invoke("box-styles:save", style),
    renameBoxStyle: (id, name) => invoke("box-styles:rename", id, name), deleteBoxStyle: id => invoke("box-styles:delete", id),
    listPartStyles: () => invoke("part-styles:list"), savePartStyle: style => invoke("part-styles:save", style),
    renamePartStyle: (id, name) => invoke("part-styles:rename", id, name), deletePartStyle: id => invoke("part-styles:delete", id),
    listLayouts: () => invoke("layouts:list"), saveLayout: layout => invoke("layouts:save", layout),
    renameLayout: (name, next) => invoke("layouts:rename", name, next), deleteLayout: name => invoke("layouts:delete", name),
    listFindPresets: () => invoke("find-presets:list"), saveFindPreset: input => invoke("find-presets:save", input), deleteFindPreset: id => invoke("find-presets:delete", id),
    settingsBackupSummary: desktopOnly, exportSettingsBackup: desktopOnly, chooseSettingsBackup: desktopOnly,
    unlockSettingsBackup: desktopOnly, applySettingsBackup: desktopOnly, canUndoSettingsBackup: desktopOnly, undoSettingsBackup: desktopOnly,
    testAiConnection: () => invoke("ai:test"), importDocument: () => Promise.reject(new Error("请通过转换任务或 MCP 转换文档。")),
    cancelImport: source => invoke("ai:cancel-import", source), onImportProgress: listener => on("ai:import-progress", listener),
    readImportHistory: file => invoke("ai:import-history", file),
    listDocumentVersions: file => invoke("document-versions:list", file), copyDocumentVersion: (file, versionId) => invoke("document-versions:copy", file, versionId),
    restoreDocumentVersion: (file, versionId, expectedModifiedAt) => invoke("document-versions:restore", file, versionId, expectedModifiedAt),
    chooseWorkspaceFolder: () => Promise.reject(new Error("请在 ChalkLee 桌面应用中切换工作区。")),
    listRecentWorkspaces: listFolders, forgetRecentWorkspace: async () => [],
    listRemoteConnections: async () => [], forgetRemoteConnection: async () => [], connectRemote: () => Promise.reject(new Error("请在 ChalkLee 桌面应用中连接其他电脑。")), openWorkspaceFolder: openRemoteFolder, restoreWorkspace: () => invoke("workspace:restore"), refreshWorkspace: () => invoke("workspace:refresh"),
    setAnswerLinks: (paper, answers) => invoke("workspace:set-answer-links", paper, answers),
    revealWorkspaceEntry: file => invoke("workspace:reveal-entry", file), openInDefaultApp: () => Promise.reject(new Error("请在 ChalkLee 桌面应用中打开。")), setOriginalConversionNeeded: (file, needed) => invoke("workspace:set-conversion-needed", file, needed), copyWorkspacePath: (file, relative) => invoke("workspace:copy-path", file, relative),
    listWorkspaceFavorites: () => invoke("workspace:favorites"), setWorkspaceFavorites: (paths, favorite) => invoke("workspace:set-favorites", paths, favorite),
    getWorkspaceFileClipboard: () => invoke("workspace:file-clipboard"), setWorkspaceFileClipboard: (file, operation) => invoke("workspace:set-file-clipboard", file, operation),
    clearWorkspaceFileClipboard: () => invoke("workspace:clear-file-clipboard"), pasteWorkspaceEntry: directory => invoke("workspace:paste-entry", directory),
    duplicateWorkspaceEntry: file => invoke("workspace:duplicate-entry", file), renameWorkspaceEntry: (file, name) => invoke("workspace:rename-entry", file, name),
    trashWorkspaceEntry: file => invoke("workspace:trash-entry", file), readDocument: file => invoke("document:read", file), readMarkdownImage: (file, src) => invoke("document:read-image", file, src), htmlPageUrl: file => invoke("document:html-page-url", file).then(url => String(url).replace(/^chalklee-page:\/\//, `${location.origin}/pages/`)),
    transferWorkspaceEntry: (file, directory, operation, withOriginals) => invoke("workspace:transfer-entry", file, directory, operation, withOriginals),
    importWorkspaceEntries: () => Promise.reject(new Error("请在 ChalkLee 桌面应用中导入文件。")), pathForFile: () => "",
    mergeWorkspaceEntries: (paths, name) => invoke("workspace:merge-entries", paths, name),
    splitWorkspaceEntry: (file, parts) => invoke("workspace:split-entry", file, parts),
    openDocumentInApp: request => invoke("document:open-in-app", request),
    activateDocumentWorkspace: () => Promise.reject(new Error("请在 ChalkLee 桌面应用中打开文件。")),
    onDocumentOpenRequest: () => () => {}, reportDocumentOpened: () => {},
    writeDocument: (file, data, expected) => invoke("document:write", file, data, expected), createChalkLee: (directory, name, data) => invoke("document:create-chalklee", directory, name, data),
    createSkill: (root, draft) => invoke("workspace:create-skill", root, draft),
    createDirectory: (directory, name) => invoke("workspace:create-directory", directory, name), chooseChalkLeeImage: chooseBrowserImage,
    // Exports download on the device showing the page, as a browser does, not into this computer's folders.
    exportChalkLeePdf: async request => {
      const [teacher, student] = await download({ format: "pdf", request });
      return { canceled: false, filePath: teacher.name, byteLength: teacher.data.byteLength, ...(student ? { studentPath: student.name } : {}) };
    },
    exportChalkLeeDocx: async request => {
      const [teacher, student] = await download({ format: "docx", request });
      return { canceled: false, filePath: teacher.name, byteLength: teacher.data.byteLength, ...(student ? { studentPath: student.name } : {}) };
    },
    exportChalkLeeWsd: async request => {
      const [teacher, student] = await download({ format: "wsd", request });
      return { canceled: false, filePath: teacher.name, byteLength: teacher.data.byteLength, ...(student ? { studentPath: student.name } : {}) };
    },
    exportChalkLeeMd: async request => {
      const [file] = await download({ format: "md", request });
      return { canceled: false, filePath: file.name, byteLength: file.data.byteLength, imageCount: 0 };
    },
    readWhiteboard: (filePath, documentId, questionId) => invoke("whiteboard:read", filePath, documentId, questionId),
    writeWhiteboard: (filePath, data) => invoke("whiteboard:write", filePath, data),
    // The page already drew the picture; the PDF is put together by ChalkLee and downloaded here.
    exportWhiteboardPng: async request => {
      const name = request.suggestedName.endsWith(".png") ? request.suggestedName : `${request.suggestedName}.png`;
      saveDownload({ name, mediaType: "image/png", data: request.png });
      return { canceled: false, filePath: name, byteLength: request.png.byteLength };
    },
    exportWhiteboardPdf: async request => {
      const [file] = await download({ format: "whiteboard-pdf", request });
      return { canceled: false, filePath: file.name, byteLength: file.data.byteLength };
    },
    saveWhiteboardBlob: (bytes, mimeType) => invoke("whiteboard:save-blob", bytes, mimeType),
    readWhiteboardBlob: blobId => invoke("whiteboard:read-blob", blobId),
    copyWhiteboardPng: copyBrowserPng,
    copyImagePng: copyBrowserPng,
    onWorkspaceChange: listener => on("workspace:changed", listener),
    searchQuestionBank: request => invoke("question-bank:search", request), readQuestionBankOverview: () => invoke("question-bank:overview"), readDocumentNotes: () => invoke("question-bank:document-notes"), readQuestionSnapshot: (file, questionId, includeSolutionAssets, part) => invoke("question-bank:snapshot", file, questionId, includeSolutionAssets, part), searchKnowledge: request => invoke("question-bank:search-knowledge", request), readKnowledgeSnapshot: (file, knowledgeId) => invoke("question-bank:knowledge-snapshot", file, knowledgeId), dismissKnowledge: (file, knowledgeId) => invoke("question-bank:dismiss-knowledge", file, knowledgeId), editKnowledge: (file, knowledgeId, patch) => invoke("question-bank:edit-knowledge", file, knowledgeId, patch), undoKnowledgeChange: undoId => invoke("question-bank:undo-knowledge", undoId), readKnowledgeForEdit: (file, knowledgeId) => invoke("question-bank:knowledge-for-edit", file, knowledgeId), saveKnowledgeContent: (file, knowledgeId, key, after, pictures) => invoke("question-bank:update-knowledge-content", file, knowledgeId, key, after, pictures), undoKnowledgeContent: undoId => invoke("question-bank:undo-knowledge-content", undoId), readQuestionThumbnail: (file, questionId) => invoke("question-bank:thumbnail", file, questionId), readQuestionBankEntry: (file, questionId) => invoke("question-bank:entry", file, questionId),
    readQuestionBasket: () => invoke("question-basket:read"), writeQuestionBasket: items => invoke("question-basket:write", items),
    readQuestionWhereabouts: (file, questionId) => invoke("question-bank:whereabouts", file, questionId),
    collectQuestion: node => invoke("question-bank:collect", node),
    isLastQuestionCopy: question => invoke("question-bank:last-copy", question),
    keepReplacedQuestion: (path, id, modifiedAt) => invoke("question-bank:keep-replaced", path, id, modifiedAt),
    countOrphanQuestions: paths => invoke("question-bank:orphans", paths),
    readArchiveSummary: file => invoke("question-bank:archive-summary", file),
    archiveDeletedQuestion: copy => invoke("question-bank:archive-deleted", copy),
    archiveQuestions: (paths, targets) => invoke("question-bank:archive", paths, targets),
    keepOrphanQuestions: paths => invoke("question-bank:keep-orphans", paths),
    locateQuestions: questionIds => invoke("question-bank:locate", questionIds),
    updateQuestionAttributes: (file, questionId, attrs) => invoke("question-bank:update-question", file, questionId, attrs),
    setQuestionsCategory: (targets, name) => invoke("question-bank:set-questions-category", targets, name),
    tagQuestions: (targets, tag) => invoke("question-bank:tag-questions", targets, tag),
    undoQuestionAttributes: undoId => invoke("question-bank:undo-question-edit", undoId),
    readQuestionForEdit: (file, questionId) => invoke("question-bank:read-for-edit", file, questionId),
    saveQuestionContent: (file, questionId, before, after, pictures) => invoke("question-bank:update-content", file, questionId, before, after, pictures),
    confirmQuestionAiSolutions: (file, questionId) => invoke("question-bank:confirm-ai-solutions", file, questionId),
    undoQuestionContent: undoId => invoke("question-bank:undo-content-edit", undoId),
    readRemovedQuestions: () => invoke("question-bank:removed"), setQuestionsRemoved: (questions, removed) => invoke("question-bank:set-removed", questions, removed),
    readQuestionTagging: () => invoke("question-tagging:read"),
    updateQuestionTagging: (change, root) => remote && selected ? request(root, "question-tagging:update", [change, root]) : invoke("question-tagging:update", change, root),
    readQuestionTagTree: () => invoke("question-tags:read"), writeQuestionTagTree: (tree, root) => remote && selected && root ? request(root, "question-tags:write", [tree]) : invoke("question-tags:write", tree),
    onQuestionTagTreeChange: listener => on("question-tags:changed", listener),
    onQuestionBankChange: listener => on("question-bank:changed", listener)
  } satisfies ChalkLeeDesktopApi;
  if (token) void poll();
  return remote ? "remote" : "local";
}

/**
 * A browser opening an address other than this computer's own (another device on the LAN) is not a secure
 * context: it has no crypto.randomUUID, which the editor uses for every new node, nor crypto.subtle, with which it
 * hashes documents and revisions.
 */
function installInsecureContextFallbacks() {
  if (!crypto.subtle) Object.defineProperty(crypto, "subtle", { configurable: true, value: sha256Subtle });
  if (typeof crypto.randomUUID === "function") return;
  Object.defineProperty(crypto, "randomUUID", {
    configurable: true,
    value: () => {
      const bytes = crypto.getRandomValues(new Uint8Array(16));
      bytes[6] = bytes[6] & 0x0f | 0x40; bytes[8] = bytes[8] & 0x3f | 0x80;
      const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
      return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
    }
  });
}

const CONNECTION_LOST = "连接不到 ChalkLee，请确认这台电脑上的 ChalkLee 仍然打开。";
const CREDENTIAL_EXPIRED = "链接已失效，请从 ChalkLee 重新打开。";

/** A picture goes to the clipboard only where the browser allows it: on this computer, or over HTTPS. */
async function copyBrowserPng(png: ArrayBuffer) {
  if (!navigator.clipboard?.write || typeof ClipboardItem === "undefined") throw new Error("浏览器不允许在这个地址复制图片，可以改用导出。");
  await navigator.clipboard.write([new ClipboardItem({ "image/png": new Blob([png], { type: "image/png" }) })]);
}

/** At most what one request carries, with room for encoding. */
const UPLOAD_LIMIT = 100 * 1024 * 1024;
async function uploadPayload(files: File[]) {
  if (files.reduce((total, file) => total + file.size, 0) > UPLOAD_LIMIT) throw new Error("一次最多上传 100 MB，请分几次上传，或在这台电脑上导入。");
  return Promise.all(files.map(async file => ({ name: file.name, data: await file.arrayBuffer() })));
}

/** The clipboard API needs a secure context; elsewhere the older copy command still works from a click. */
async function copyBrowserText(text: string) {
  if (navigator.clipboard?.writeText) {
    try { await navigator.clipboard.writeText(text); return; } catch { /* fall back to the copy command */ }
  }
  const previous = document.activeElement as HTMLElement | null;
  const area = document.createElement("textarea");
  area.value = text; area.readOnly = true;
  area.style.cssText = "position:fixed;top:0;left:0;opacity:0;pointer-events:none";
  document.body.append(area); area.select();
  const copied = document.execCommand("copy");
  area.remove(); previous?.focus({ preventScroll: true });
  if (!copied) throw new Error("浏览器不允许复制，请选中文字后手动复制。");
}

async function readBrowserText() {
  if (!navigator.clipboard?.readText) throw new Error(`浏览器不允许读取剪贴板，请按 ${/Mac|iPhone|iPad/.test(navigator.userAgent) ? "⌘V" : "Ctrl+V"} 粘贴。`);
  return navigator.clipboard.readText();
}

const IMAGE_TYPES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif", svg: "image/svg+xml" };

/** Pictures come from the device showing the page, picked in its own browser. */
function chooseBrowserImage() {
  return new Promise<ChooseChalkLeeImageResult>((resolve, reject) => {
    const input = document.createElement("input");
    input.type = "file"; input.accept = [...new Set(Object.values(IMAGE_TYPES))].join(",");
    input.style.display = "none";
    let settled = false, left = false, focusTimer = 0;
    const finish = (result: ChooseChalkLeeImageResult | Error) => {
      if (settled) return;
      settled = true; input.remove(); window.removeEventListener("blur", onBlur); window.removeEventListener("focus", onFocus); window.clearTimeout(focusTimer);
      if (result instanceof Error) reject(result); else resolve(result);
    };
    // Browsers without the cancel event: the picker took focus, it came back, and no file arrived.
    const onBlur = () => { left = true; };
    const onFocus = () => { if (left) focusTimer = window.setTimeout(() => { if (!input.files?.length) finish({ canceled: true }); }, 1000); };
    input.addEventListener("cancel", () => finish({ canceled: true }));
    input.addEventListener("change", () => {
      const file = input.files?.[0];
      if (!file) { finish({ canceled: true }); return; }
      const mediaType = IMAGE_TYPES[file.name.split(".").pop()?.toLowerCase() ?? ""] ?? (Object.values(IMAGE_TYPES).includes(file.type) ? file.type : "");
      if (!mediaType) { finish(new Error("仅支持 PNG、JPEG、WebP、GIF 和 SVG 图片。")); return; }
      if (file.size > 25 * 1024 * 1024) { finish(new Error("图片不能超过 25 MB。")); return; }
      file.arrayBuffer().then(data => finish({ canceled: false, fileName: file.name, mediaType, data }), () => finish(new Error("无法读取这张图片。")));
    });
    document.body.append(input);
    window.addEventListener("blur", onBlur);
    window.addEventListener("focus", onFocus);
    input.click();
  });
}

function saveDownload(file: BrowserDownloadFile) {
  const url = URL.createObjectURL(new Blob([file.data], { type: file.mediaType }));
  const link = document.createElement("a");
  link.href = url; link.download = file.name; link.style.display = "none";
  document.body.append(link); link.click(); link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
