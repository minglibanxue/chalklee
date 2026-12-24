import type { AgentEditorRequest } from "../../../shared/agent/editing";

/** Document tabs, standalone papers and Markdown share one subscription and heartbeat protocol. */
export function connectAgentEditor(editorId: string, path: string, handle: (request: AgentEditorRequest) => Promise<void>, dispose: () => void) {
  const api = window.chalkLee;
  let stopped = false;
  // Either delivery can arrive first. Keep only ids, never a copy of a document or its pictures.
  const reads = new Set<string>();
  const receive = async (request: AgentEditorRequest) => {
    if (stopped || request.editorId !== editorId) return;
    if (request.action === "read") {
      if (reads.has(request.requestId)) return;
      reads.add(request.requestId);
      if (reads.size > 64) reads.delete(reads.values().next().value!);
    }
    try { await handle(request); }
    catch (error) {
      if (stopped) return;
      await api.reportAgentEditorReply({ editorId, requestId: request.requestId, error: error instanceof Error ? error.message : String(error) })
        .catch(() => reads.delete(request.requestId));
    }
  };
  const off = api.onAgentEditorRequest(request => { void receive(request); });
  const register = () => {
    void api.registerAgentEditor(editorId, path).then(pending => {
      if (pending) for (const request of pending) if (request.action === "read") void receive(request);
    }).catch(() => undefined);
  };
  register();
  const heartbeat = setInterval(register, 5_000);
  const stop = () => {
    if (stopped) return;
    stopped = true;
    window.removeEventListener("pagehide", stop);
    clearInterval(heartbeat);
    off();
    dispose();
    void api.unregisterAgentEditor(editorId).catch(() => undefined);
  };
  window.addEventListener("pagehide", stop);
  return stop;
}
