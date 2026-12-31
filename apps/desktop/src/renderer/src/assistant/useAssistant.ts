import { useCallback, useEffect, useRef, useState } from "react";
import type { AssistantConversation, AssistantConversationSummary, AssistantImage, AssistantStatus, AssistantUiContext } from "../../../shared/agent/assistant";
import type { AiReasoning, AiServicesView } from "../../../shared/settings/aiProviders";

const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, "");

export interface AssistantConversationActivity {
  running: boolean;
  waiting: boolean;
}

/** Tracks all loaded conversations in open tabs plus live running/waiting status across the workspace. */
export function useAssistant(workspaceRoot: string | null, active: boolean, settingsRevision: number) {
  const api = window.chalkLee.assistant;
  const [status, setStatus] = useState<AssistantStatus | null>(null);
  const [models, setModels] = useState<AiServicesView | null>(null);
  const [conversations, setConversations] = useState<AssistantConversationSummary[]>([]);
  const [listLoaded, setListLoaded] = useState(false);
  const [loaded, setLoaded] = useState<ReadonlyMap<string, AssistantConversation>>(new Map());
  const [activity, setActivity] = useState<ReadonlyMap<string, AssistantConversationActivity>>(new Map());
  const [notice, setNotice] = useState<string | null>(null);
  const loadingRef = useRef<Set<string>>(new Set());
  const workspaceRef = useRef(workspaceRoot);
  workspaceRef.current = workspaceRoot;

  const refreshList = useCallback(() => {
    if (!api || !workspaceRoot) {
      setConversations([]);
      setListLoaded(true);
      return;
    }
    const targetRoot = workspaceRoot;
    void api.list()
      .then(items => {
        if (workspaceRef.current !== targetRoot) return;
        setConversations(items);
        setListLoaded(true);
      })
      .catch(() => {
        if (workspaceRef.current === targetRoot) setListLoaded(true);
      });
  }, [api, workspaceRoot]);

  useEffect(() => {
    loadingRef.current.clear();
    setLoaded(new Map());
    setActivity(new Map());
    setConversations([]);
    setListLoaded(false);
    setNotice(null);
    refreshList();
  }, [workspaceRoot, refreshList]);

  // A slow CLI may answer after the teacher has already switched models in settings.
  const modelRevision = useRef(0);
  const refreshStatus = useCallback(() => {
    if (!api) return;
    const revision = ++modelRevision.current;
    void api.status().then(setStatus).catch(() => setStatus({ configured: false, model: null }));
    void Promise.resolve().then(() => window.chalkLee.listAiServices("assistant")).catch(() => null).then(view => {
      if (revision === modelRevision.current) setModels(view);
    });
  }, [api]);
  useEffect(() => { if (active) refreshStatus(); }, [active, settingsRevision, refreshStatus]);

  /** The next message (and new conversions) use the chosen model; false when it could not be chosen, as the notice says. */
  const selectModel = useCallback(async (serviceId: string, model: string) => {
    try {
      setModels(await window.chalkLee.selectAiModel(serviceId, model));
      refreshStatus();
      return true;
    } catch (error) { setNotice(errorMessage(error)); return false; }
  }, [refreshStatus]);

  /** The next message thinks as much as chosen. */
  const selectReasoning = useCallback(async (level: AiReasoning) => {
    try {
      const view = await window.chalkLee.setAiReasoning(level);
      ++modelRevision.current;
      setModels(view);
    }
    catch (error) { setNotice(errorMessage(error)); }
  }, []);

  useEffect(() => api?.onEvent(event => {
    if (event.type === "list") {
      setConversations(event.conversations);
      setListLoaded(true);
      return;
    }
    const id = event.type === "conversation" ? event.conversation.id : event.conversationId;
    setActivity(current => {
      const previous = current.get(id) ?? { running: false, waiting: false };
      const next = event.type === "conversation"
        ? { running: event.conversation.running, waiting: Boolean(event.conversation.approval) }
        : event.type === "status"
          ? { running: event.running, waiting: event.running ? previous.waiting : false }
          : event.type === "approval"
            ? { running: previous.running, waiting: Boolean(event.approval) }
            : previous;
      if (next.running === previous.running && next.waiting === previous.waiting) return current;
      const updated = new Map(current);
      if (next.running || next.waiting) updated.set(id, next);
      else updated.delete(id);
      return updated;
    });
    if (event.type === "conversation") {
      setLoaded(current => {
        if (!current.has(event.conversation.id)) return current;
        const updated = new Map(current);
        updated.set(event.conversation.id, event.conversation);
        return updated;
      });
      return;
    }
    setLoaded(current => {
      const target = current.get(event.conversationId);
      if (!target) return current;
      let next: AssistantConversation;
      // A new run replaces what the last one's reply could undo or restore.
      if (event.type === "status") {
        next = {
          ...target,
          running: event.running,
          error: event.error,
          activity: event.activity,
          requestedAt: event.requestedAt ?? null,
          undoable: event.running ? null : target.undoable,
          redoable: event.running ? null : target.redoable
        };
      } else if (event.type === "approval") {
        next = { ...target, approval: event.approval };
      } else {
        const index = target.messages.findIndex(message => message.id === event.message.id);
        const messages = index < 0
          ? [...target.messages, event.message]
          : target.messages.map((message, position) => position === index ? event.message : message);
        next = { ...target, messages, updatedAt: Date.now() };
      }
      const updated = new Map(current);
      updated.set(event.conversationId, next);
      return updated;
    });
  }), [api]);

  const send = useCallback(async (
    conversationId: string | null,
    text: string,
    context: AssistantUiContext,
    images: AssistantImage[] = [],
    onAssigned?: (id: string, title: string) => void
  ) => {
    if (!api) return null;
    setNotice(null);
    const create = !conversationId;
    const id = conversationId ?? crypto.randomUUID();
    const title = (text || "请看图片。").split("\n")[0].slice(0, 28);
    if (create) {
      const now = Date.now();
      const fresh: AssistantConversation = { id, title, createdAt: now, updatedAt: now, messages: [], running: true, approval: null, error: null, activity: null };
      onAssigned?.(id, title);
      setLoaded(current => new Map(current).set(id, fresh));
    } else {
      setLoaded(current => {
        const existing = current.get(id);
        if (!existing) return current;
        return new Map(current).set(id, { ...existing, running: true, error: null, activity: null, undoable: null, redoable: null, requestedAt: null });
      });
    }
    setActivity(current => {
      const previous = current.get(id);
      if (previous?.running) return current;
      return new Map(current).set(id, { running: true, waiting: previous?.waiting ?? false });
    });
    try {
      await api.send({ conversationId: id, create, text, context, ...(images.length ? { images: images.map(({ data, mimeType }) => ({ data, mimeType })) } : {}) });
      return id;
    } catch (error) {
      setNotice(errorMessage(error));
      setLoaded(current => {
        const existing = current.get(id);
        if (!existing) return current;
        return new Map(current).set(id, { ...existing, running: false });
      });
      setActivity(current => {
        const previous = current.get(id);
        if (!previous) return current;
        const updated = new Map(current);
        if (previous.waiting) updated.set(id, { running: false, waiting: true });
        else updated.delete(id);
        return updated;
      });
      return null;
    }
  }, [api]);

  const load = useCallback(async (id: string, options?: { silent?: boolean }) => {
    if (!api || loadingRef.current.has(id)) return null;
    const targetRoot = workspaceRef.current;
    loadingRef.current.add(id);
    try {
      const conversation = await api.open(id);
      if (workspaceRef.current !== targetRoot) return null;
      setLoaded(current => new Map(current).set(conversation.id, conversation));
      setActivity(current => {
        const updated = new Map(current);
        if (conversation.running || conversation.approval) updated.set(conversation.id, { running: conversation.running, waiting: Boolean(conversation.approval) });
        else updated.delete(conversation.id);
        return updated;
      });
      return conversation;
    } catch (error) {
      if (!options?.silent) setNotice(errorMessage(error));
      return null;
    } finally {
      loadingRef.current.delete(id);
    }
  }, [api]);

  const unload = useCallback((ids: readonly string[]) => {
    setLoaded(current => {
      if (!ids.some(id => current.has(id))) return current;
      const updated = new Map(current);
      for (const id of ids) updated.delete(id);
      return updated;
    });
  }, []);

  const remove = useCallback(async (id: string) => {
    if (!api) return false;
    try {
      await api.remove(id);
      setLoaded(current => {
        if (!current.has(id)) return current;
        const updated = new Map(current);
        updated.delete(id);
        return updated;
      });
      setActivity(current => {
        if (!current.has(id)) return current;
        const updated = new Map(current);
        updated.delete(id);
        return updated;
      });
      return true;
    } catch (error) {
      setNotice(errorMessage(error));
      return false;
    }
  }, [api]);

  /** Puts back what the latest run changed; the conversation event that follows updates the action. */
  const undoRun = useCallback(async (id: string) => {
    if (!api) return null;
    try { return await api.undoRun(id); }
    catch (error) { setNotice(errorMessage(error)); return null; }
  }, [api]);

  /** Restores what was just put back from the latest reply. */
  const redoRun = useCallback(async (id: string) => {
    if (!api) return null;
    try { return await api.redoRun(id); }
    catch (error) { setNotice(errorMessage(error)); return null; }
  }, [api]);

  const act = useCallback((id: string | null, action: (conversationId: string) => Promise<void> | undefined) => {
    if (!id) return;
    void Promise.resolve(action(id)).catch(error => setNotice(errorMessage(error)));
  }, []);

  return {
    available: Boolean(api),
    status, models, conversations, listLoaded, loaded, activity, notice,
    send, load, unload, remove, selectModel, selectReasoning, undoRun, redoRun,
    clearNotice: () => setNotice(null),
    showNotice: setNotice,
    stop: (id: string | null) => act(id, conversationId => api?.abort(conversationId)),
    retry: (id: string | null) => act(id, conversationId => api?.retry(conversationId)),
    approve: (id: string | null, approvalId: string, allow: boolean) => act(id, conversationId => api?.approve(conversationId, approvalId, allow))
  };
}

/** Whether any conversation is still working or waiting for a confirmation, for the rail while the panel is out of sight. */
export function useAssistantActivity(workspaceRoot: string | null) {
  const [states, setStates] = useState<ReadonlyMap<string, AssistantConversationActivity>>(new Map());
  useEffect(() => setStates(new Map()), [workspaceRoot]);
  useEffect(() => window.chalkLee.assistant?.onEvent(event => {
    const change = event.type === "status" ? { id: event.conversationId, running: event.running, waiting: event.running ? undefined : false }
      : event.type === "approval" ? { id: event.conversationId, running: undefined, waiting: Boolean(event.approval) }
      : event.type === "conversation" ? { id: event.conversation.id, running: event.conversation.running, waiting: Boolean(event.conversation.approval) }
      : null;
    if (!change) return;
    setStates(current => {
      const previous = current.get(change.id) ?? { running: false, waiting: false };
      const next = { running: change.running ?? previous.running, waiting: change.waiting ?? previous.waiting };
      if (next.running === previous.running && next.waiting === previous.waiting) return current;
      const updated = new Map(current);
      if (next.running || next.waiting) updated.set(change.id, next); else updated.delete(change.id);
      return updated;
    });
  }), []);
  const values = [...states.values()];
  return { running: values.some(state => state.running), waiting: values.some(state => state.waiting) };
}
