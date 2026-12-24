import { randomUUID } from "node:crypto";
import type { AgentEditorReply, AgentEditorRequest, AgentEditorSnapshot, AgentTextSnapshot } from "../../shared/agent/editing";
import { isMarkdownKind } from "../../shared/document/kinds";
import { appLog } from "../diagnostics/log";
import { resolveDesktopDocumentTarget } from "../workspace/documentLinks";

interface EditorClient { id: string; owner: string; path: string; registeredAt: number; lastReply?: string; send(request: AgentEditorRequest): void }
const EDITOR_CHANGED = "文档已关闭或重新打开，请重新读取。";

/** Consecutive failures of different read tools can be waiting on the same editor. */
export class EditorReadTimeout extends Error {
  constructor(message: string, readonly lastReplyOrEditorId: string) { super(message); }
}

/** Desktop IPC and authenticated browser editors share the same request protocol. */
export class AgentEditorBridge {
  private closed = false;
  private editors = new Map<string, EditorClient>();
  private registering = new Set<{ owner: string; id: string; path: string }>();
  private pending = new Map<string, { editor: EditorClient; read?: AgentEditorRequest; timer: ReturnType<typeof setTimeout>; resolve(reply: AgentEditorReply): void; reject(error: Error): void }>();
  constructor(private readonly timeoutMs = 12_000) {}
  /** Record the registration before checking the file. A close or a newer tab can arrive during any filesystem await. */
  async registerFile(owner: string, id: string, candidate: string, workspace: string | Promise<string>, send: (request: AgentEditorRequest, root: string) => void) {
    const check = { owner, id, path: candidate };
    for (const prior of this.registering) {
      if (prior.owner !== owner) continue;
      // On a slow volume a heartbeat can arrive before the previous check has finished.
      if (prior.id === id && prior.path === candidate) continue;
      if (prior.id === id || prior.path === candidate) this.registering.delete(prior);
    }
    this.registering.add(check);
    try {
      const root = await workspace;
      const target = await resolveDesktopDocumentTarget(root, { path: candidate });
      if (!this.registering.has(check)) return;
      if (target.file.extension !== "chalklee" && !isMarkdownKind(target.file.extension)) throw new Error("仅 ChalkLee 和 Markdown 可注册编辑。");
      return this.register(owner, id, target.file.path, request => send(request, root));
    } finally { this.registering.delete(check); }
  }
  register(owner: string, id: string, path: string, send: EditorClient["send"]) {
    if (this.closed) throw new Error("ChalkLee 已关闭。");
    if (!/^[\da-f-]{36}$/i.test(id)) throw new Error("编辑器 ID 无效。");
    const previous = this.editors.get(id);
    if (previous && previous.owner !== owner) throw new Error("编辑器不属于当前连接。");
    if (previous?.path === path) {
      previous.send = send;
      previous.registeredAt = Date.now();
      // A page may still be calling us even when a notification never reached it. Let this same
      // editor pick up outstanding reads in the heartbeat response, with the original deadline and id.
      if (this.pending.size) {
        const reads = [...this.pending.values()].flatMap(entry => entry.editor === previous && entry.read ? [entry.read] : []);
        if (reads.length) return reads;
      }
      return;
    }
    if (previous) this.remove(previous);
    // A refreshed page replaces its own old editor, without losing another tab.
    for (const editor of this.editors.values()) if (editor.owner === owner && editor.path === path) this.remove(editor);
    this.editors.set(id, { id, owner, path, send, registeredAt: Date.now() });
  }
  private remove(editor: EditorClient) {
    this.editors.delete(editor.id);
    for (const [id, pending] of this.pending) if (pending.editor === editor) {
      this.pending.delete(id);
      clearTimeout(pending.timer);
      pending.reject(new Error(EDITOR_CHANGED));
    }
  }
  unregister(owner: string, id: string) {
    for (const check of this.registering) if (check.owner === owner && check.id === id) this.registering.delete(check);
    const editor = this.editors.get(id);
    if (editor?.owner === owner) this.remove(editor);
  }
  unregisterOwner(owner: string) {
    for (const check of this.registering) if (check.owner === owner) this.registering.delete(check);
    for (const editor of this.editors.values()) if (editor.owner === owner) this.remove(editor);
  }
  reply(owner: string, reply: AgentEditorReply) {
    const pending = this.pending.get(reply.requestId);
    if (!pending || pending.editor.owner !== owner || pending.editor.id !== reply.editorId) return;
    pending.editor.lastReply = reply.requestId;
    this.pending.delete(reply.requestId); clearTimeout(pending.timer);
    if (reply.error) pending.reject(new Error(reply.error)); else pending.resolve(reply);
  }
  /** Documents open in an editor, which may hold unsaved content the index has not seen. */
  paths() { return [...new Set([...this.editors.values()].map(editor => editor.path))]; }
  private clients(path: string) {
    // Background browsers throttle timers. Missing heartbeats never authorize
    // overwriting a possibly unsaved editor; an unresponsive client must fail.
    return [...this.editors.values()].filter(editor => editor.path === path);
  }
  private request(editor: EditorClient, input: Omit<AgentEditorRequest, "editorId" | "requestId">) {
    if (this.closed) return Promise.reject<AgentEditorReply>(new Error("ChalkLee 已关闭。"));
    if (this.editors.get(editor.id) !== editor) return Promise.reject<AgentEditorReply>(new Error(EDITOR_CHANGED));
    const request = { ...input, editorId: editor.id, requestId: randomUUID() };
    return new Promise<AgentEditorReply>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(request.requestId);
        const browser = editor.owner.startsWith("browser:");
        appLog.warn(`[agent-editor] ${browser ? "浏览器" : "桌面窗口"}未响应，操作 ${input.action}，距上次登记 ${Date.now() - editor.registeredAt} ms，同一文档打开 ${this.clients(editor.path).length} 份`);
        const message = browser
          ? "浏览器或远程窗口中的文档未响应。请回到打开这份文档的页面，恢复连接并保存修改后重试。"
          : "ChalkLee 窗口中的文档未响应。请先保存修改，再关闭这份文档并重试。";
        reject(input.action === "read" ? new EditorReadTimeout(message, editor.lastReply ?? editor.id) : new Error(message));
      }, this.timeoutMs);
      this.pending.set(request.requestId, { editor, timer, resolve, reject, read: request.action === "read" ? request : undefined });
      try { editor.send(request); } catch (error) { clearTimeout(timer); this.pending.delete(request.requestId); reject(error); }
    });
  }
  private async readClient(editor: EditorClient, includeResources?: boolean) {
    const input = { action: "read" as const, includeResources };
    try { return await this.request(editor, input); }
    catch (error) {
      // A reload can replace the listener mid-read. Only a read may follow its replacement, and only once.
      const replacement = this.clients(editor.path).find(next => next.owner === editor.owner && next !== editor);
      if (!replacement) throw error;
      return this.request(replacement, input);
    }
  }
  async read(path: string, includeResources = false): Promise<AgentEditorSnapshot[]> {
    return Promise.all(this.clients(path).map(async editor => {
      const reply = await this.readClient(editor, includeResources);
      if (!reply.snapshot) throw new Error("编辑器未返回文档内容。");
      return reply.snapshot;
    }));
  }
  async readText(path: string): Promise<AgentTextSnapshot[]> {
    return Promise.all(this.clients(path).map(async editor => {
      const reply = await this.readClient(editor);
      if (!reply.textSnapshot) throw new Error("编辑器未返回 Markdown 内容。");
      return reply.textSnapshot;
    }));
  }
  private async prepareSession<T extends { dirty: boolean; modifiedAt: number | null }>(path: string, snapshot: (reply: AgentEditorReply) => T | undefined) {
    if (this.closed) throw new Error("ChalkLee 已关闭。");
    const clients = this.clients(path), lockId = randomUUID();
    const release = async () => { await Promise.allSettled(clients.map(editor => this.request(editor, { action: "release", lockId }))); };
    const prepared = await Promise.allSettled(clients.map(async editor => {
      const reply = await this.request(editor, { action: "prepare", lockId });
      const value = snapshot(reply);
      if (!value) throw new Error("编辑器未返回文档内容。");
      return { editor, snapshot: value };
    }));
    const failed = prepared.find(result => result.status === "rejected");
    if (failed?.status === "rejected") { await release(); throw failed.reason; }
    const snapshots = prepared.map(result => (result as PromiseFulfilledResult<{ editor: EditorClient; snapshot: T }>).value);
    let leaseError: unknown;
    const heartbeat = setInterval(() => {
      void Promise.all(clients.map(editor => this.request(editor, { action: "renew", lockId }))).catch(error => { leaseError = error; });
    }, 10_000);
    return {
      snapshots: snapshots.map(entry => entry.snapshot),
      assertLease: () => {
        if (this.closed) throw new Error("ChalkLee 已关闭。");
        if (leaseError) throw leaseError;
        if (clients.length !== this.clients(path).length || clients.some(editor => this.editors.get(editor.id) !== editor)) throw new Error(EDITOR_CHANGED);
      },
      save: async () => {
        const entry = snapshots.find(entry => entry.snapshot.dirty) ?? snapshots[0];
        if (!entry) return undefined;
        const reply = await this.request(entry.editor, { action: "save", lockId });
        return snapshot(reply)?.modifiedAt ?? undefined;
      },
      commit: async (change: Partial<AgentEditorRequest>) => {
        const results = await Promise.allSettled(clients.map(editor => this.request(editor, { ...change, action: "commit", lockId })));
        return results.flatMap(result => result.status === "rejected" ? [String(result.reason)] : []);
      },
      release: async () => { clearInterval(heartbeat); await release(); }
    };
  }
  async prepare(path: string) {
    const session = await this.prepareSession(path, reply => reply.snapshot);
    return { ...session,
      commit: (document: NonNullable<AgentEditorRequest["document"]>, saved: NonNullable<AgentEditorRequest["saved"]>, questionIds: string[], mutation?: AgentEditorRequest["mutation"], extra: Pick<AgentEditorRequest, "assets" | "notice" | "historyGroup"> = {}) => session.commit({ document, saved, questionIds, mutation, ...extra })
    };
  }
  async prepareText(path: string) {
    const session = await this.prepareSession(path, reply => reply.textSnapshot);
    return { ...session, commit: (text: string, saved: NonNullable<AgentEditorRequest["saved"]>) => session.commit({ text, saved }) };
  }
  close() {
    this.closed = true;
    this.registering.clear();
    this.editors.clear();
    for (const pending of this.pending.values()) { clearTimeout(pending.timer); pending.reject(new Error("ChalkLee 已关闭。")); }
    this.pending.clear();
  }
}
