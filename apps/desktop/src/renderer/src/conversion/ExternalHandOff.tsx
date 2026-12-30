import { hideManualPopover, showManualPopover } from "../ui/manualPopover";
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { Check, Copy, Unplug } from "lucide-react";
import type { McpSettingsView } from "../../../shared/settings/app";
import { useCopiedFlag } from "./hooks";

/** Teachers know other AI apps, not "agents"; "外部" keeps them apart from ChalkLee's own conversion. */
export const EXTERNAL = "外部 AI 应用";

/** Whether an AI app outside ChalkLee can reach it now: the MCP switch is on and its server started. */
export type ExternalConnection = "ready" | "off" | "failed" | "remote";
export const externalConnectionOf = (view: Pick<McpSettingsView, "enabled" | "error" | "remoteTarget">): ExternalConnection => view.remoteTarget ? "remote" : !view.enabled ? "off" : view.error ? "failed" : "ready";

/** Checking and turning on the window's MCP connection, the same for every hand-off; the copying and its settings page vary. */
export const windowConnectionActions = {
  onCheckConnection: async () => externalConnectionOf(await window.chalkLee.getMcpSettings()),
  onEnableConnection: async () => externalConnectionOf(await window.chalkLee.setMcpEnabled(true))
} satisfies Pick<ExternalHandOffActions, "onCheckConnection" | "onEnableConnection">;

/** What handing a conversion to an AI app outside ChalkLee needs from the window. */
export interface ExternalHandOffActions {
  /** Whether an outside AI app could reach ChalkLee now; asked before copying. */
  onCheckConnection(): Promise<ExternalConnection>;
  /** Copies a sentence for the person's own AI app, which converts through ChalkLee MCP. */
  onCopyInstruction(): Promise<void>;
  /** Turns the MCP connection on, when the person agrees to before copying. */
  onEnableConnection(): Promise<ExternalConnection>;
  /** Opens the MCP settings that explain connecting an AI app. */
  onSetUpAgent(): void;
}

/**
 * Copying the instruction for an AI app outside ChalkLee. An instruction cannot reach ChalkLee while outside connections
 * are off, so copying stops and asks first, under the button. `handedOff` says where to paste until the caller clears it.
 * `onError` is told what went wrong, and an empty message as the teacher tries again.
 */
export function useExternalHandOff(actions: ExternalHandOffActions, onError: (message: string) => void) {
  const latest = useRef({ actions, onError });
  latest.current = { actions, onError };
  const [copied, flashCopied] = useCopiedFlag();
  const [handedOff, setHandedOff] = useState(false);
  const [prompt, setPrompt] = useState<Exclude<ExternalConnection, "ready"> | null>(null);
  const ref = useRef<HTMLButtonElement>(null);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const copy = () => {
    latest.current.actions.onCopyInstruction().then(() => { if (mounted.current) { flashCopied(); setHandedOff(true); } },
      cause => { if (mounted.current) latest.current.onError(handOffErrorText(cause, "未能复制指令，请重试。")); });
  };
  const closePrompt = (refocus: boolean) => {
    setPrompt(null);
    if (refocus) ref.current?.focus({ preventScroll: true });
  };
  const handOff = async () => {
    if (prompt) { closePrompt(true); return; }
    latest.current.onError("");
    // A failed check copies anyway: the instruction still helps once the connection works.
    const connection = await latest.current.actions.onCheckConnection().catch((): ExternalConnection => window.chalkLee?.browser?.externalAi ? "off" : "ready");
    if (!mounted.current) return;
    if (connection === "ready") copy();
    // An earlier "已复制" would contradict the prompt.
    else { setHandedOff(false); setPrompt(connection); }
  };
  const enable = async () => {
    const connection = prompt === "remote" ? externalConnectionOf(await window.chalkLee.useLocalWorkspaceForMcp!())
      : await latest.current.actions.onEnableConnection();
    if (!mounted.current) return;
    if (connection === "ready") { closePrompt(true); copy(); } else setPrompt(connection);
  };
  const promptShown = prompt ? <ConnectionPrompt anchor={ref} connection={prompt} onEnable={enable} onCopyAnyway={() => { closePrompt(true); copy(); }}
    onSetUp={() => { closePrompt(false); latest.current.actions.onSetUpAgent(); }} onClose={closePrompt} /> : null;
  return { ref, copied: !!copied, handedOff, setHandedOff, asking: !!prompt, handOff, prompt: promptShown };
}

/** The button that copies the instruction: a copy symbol, a check once copied. */
export function ExternalHandOffButton({ handOff, label = `交给${EXTERNAL}`, title, primary = false, disabled = false, iconSize = 14, className }: {
  handOff: ReturnType<typeof useExternalHandOff>; label?: string; title: string; primary?: boolean; disabled?: boolean; iconSize?: number;
  /** In place of the plain "primary" look, where the button keeps the styles of the place it stands in. */
  className?: string;
}) {
  return <button ref={handOff.ref} type="button" className={className ?? (primary ? "primary" : undefined)} disabled={disabled} aria-haspopup="dialog" aria-expanded={handOff.asking ? true : undefined}
    title={title} onClick={() => void handOff.handOff()}>{handOff.copied ? <Check size={iconSize} aria-hidden="true" /> : <Copy size={iconSize} aria-hidden="true" />}{label}</button>;
}

/** Asked under the hand-off button, where the teacher is looking, before an instruction is copied that could not get through. */
function ConnectionPrompt({ anchor, connection, onEnable, onCopyAnyway, onSetUp, onClose }: {
  anchor: RefObject<HTMLButtonElement>; connection: Exclude<ExternalConnection, "ready">;
  onEnable(): Promise<void>; onCopyAnyway(): void; onSetUp(): void;
  /** `refocus`: give focus back to the button, unless the person clicked somewhere else. */
  onClose(refocus: boolean): void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const close = useRef(onClose);
  close.current = onClose;
  useLayoutEffect(() => {
    const panel = ref.current, target = anchor.current;
    if (!panel || !target) return;
    // The top layer keeps the prompt above the document and outside any clipping container.
    showManualPopover(panel);
    const place = () => {
      const rect = target.getBoundingClientRect();
      const left = Math.max(8, Math.min(rect.right - panel.offsetWidth, window.innerWidth - panel.offsetWidth - 8));
      // Under the button, or above it where the button sits at the bottom of the window, as the message box does.
      const below = rect.bottom + 6 + panel.offsetHeight <= window.innerHeight - 8 || rect.top - 6 - panel.offsetHeight < 8;
      Object.assign(panel.style, { left: `${left}px`, top: `${below ? rect.bottom + 6 : rect.top - 6 - panel.offsetHeight}px` });
    };
    place();
    panel.querySelector<HTMLElement>(".primary")?.focus({ preventScroll: true });
    const outside = (event: PointerEvent) => { if (!panel.contains(event.target as Node) && !target.contains(event.target as Node)) close.current(false); };
    document.addEventListener("pointerdown", outside, true);
    window.addEventListener("resize", place);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("resize", place);
      hideManualPopover(panel);
    };
  }, [anchor]);
  const enable = () => {
    setBusy(true); setError("");
    onEnable().catch(cause => setError(handOffErrorText(cause, "没能打开连接，请在设置中重试。"))).finally(() => setBusy(false));
  };
  const off = connection === "off", remote = connection === "remote";
  return <div ref={ref} className="source-conversion-prompt" role="alertdialog" aria-labelledby="source-conversion-prompt-title" aria-describedby="source-conversion-prompt-text"
    onKeyDown={event => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); onClose(true); } }}>
    <strong id="source-conversion-prompt-title"><Unplug size={15} aria-hidden="true" />{remote ? "让外部 AI 切回本地工作区？" : off && window.chalkLee?.browser?.externalAi ? "让本机外部 AI 改用这个工作区？" : off ? `${EXTERNAL}现在连不上 ChalkLee` : `${EXTERNAL}的连接没能启动`}</strong>
    {/* One sentence per line, so lines break at the punctuation rather than mid-phrase. */}
    <p id="source-conversion-prompt-text">{remote ? "外部 AI 当前选择了远程工作区。切回本地后，所有已连接的应用都会改用本地工作区。"
      : off && window.chalkLee?.browser?.externalAi
      ? "本机所有已添加的外部 AI 应用会一起改用这个远程工作区。"
      : off
      ? <>连接已在设置中关闭，打开后它才能在 ChalkLee 里做事。<br />打开后可随时在“设置 → 外部 AI 连接”中关闭。</>
      : <>ChalkLee 的连接服务没有启动，<br />WorkBuddy 等外部 AI 应用暂时连不上。</>}</p>
    {error ? <p className="source-conversion-prompt-error" role="alert">{error}</p> : null}
    <footer>
      {off || remote ? <>
        <button type="button" disabled={busy} onClick={() => onClose(true)}>取消</button>
        <button type="button" className="primary" disabled={busy} onClick={enable}>{busy ? remote || window.chalkLee?.browser?.externalAi ? "正在切换…" : "正在打开…" : remote ? "切回本地并复制" : window.chalkLee?.browser?.externalAi ? "改用并复制" : "打开连接并复制"}</button>
      </> : <>
        <button type="button" onClick={onCopyAnyway}>仍然复制</button>
        <button type="button" className="primary" onClick={onSetUp}>查看原因</button>
      </>}
    </footer>
  </div>;
}

export const handOffErrorText = (cause: unknown, fallback: string) => (cause instanceof Error ? cause.message : fallback).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, "");
