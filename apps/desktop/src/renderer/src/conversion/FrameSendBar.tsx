import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { ChevronUp, Sparkles, X } from "lucide-react";
import { externalConnectionOf, type ExternalConnection } from "./SourceConversionBanner";
import type { PreviewController, SourceFrameArea, SourceFrameOffer, SourceFrameShot } from "../viewers/types";
import type { SourceFrameHandOff } from "../../../shared/agent/sourceFrameHandOff";

/** References to the side-by-side document and original cards, so floating framing controls center across both. */
export interface FrameDockRefs {
  document: RefObject<HTMLElement>;
  source: RefObject<HTMLElement>;
}

/** One framed place listed in the expandable popover above the send dock. */
export interface FramePlaceItem {
  key: string;
  number: number;
  note: string;
  active: boolean;
  onFocus(): void;
  onRemove(): void;
}

interface DualDockBounds {
  centerX: number;
  top: number;
  bottom: number;
  maxWidth: number;
}

/** Computes the combined center and vertical bounds of the side-by-side document and original cards. */
export function measureDualDockBounds(doc: HTMLElement | null, source: HTMLElement | null, viewportHeight: number): DualDockBounds | null {
  if (!doc || !source) return null;
  const docRect = doc.getBoundingClientRect();
  const sourceRect = source.getBoundingClientRect();
  if (docRect.width <= 0 || sourceRect.width <= 0) return null;
  const left = Math.min(docRect.left, sourceRect.left);
  const right = Math.max(docRect.right, sourceRect.right);
  const topEdge = Math.max(docRect.top, sourceRect.top);
  const bottomEdge = Math.min(docRect.bottom, sourceRect.bottom);
  return {
    centerX: Math.round((left + right) / 2),
    // Sit neatly below the shared 43px toolbar/header row, and clear of the 32px bottom view-controls bar (12px + 32px + 14px gap).
    top: Math.round(topEdge + 43 + 12),
    bottom: Math.max(58, Math.round(viewportHeight - bottomEdge + 58)),
    maxWidth: Math.max(320, Math.round(right - left - 32))
  };
}

function useDualDockBounds(dockRefs?: FrameDockRefs | null): DualDockBounds | null {
  const [bounds, setBounds] = useState<DualDockBounds | null>(null);
  useLayoutEffect(() => {
    const doc = dockRefs?.document.current ?? null;
    const source = dockRefs?.source.current ?? null;
    if (!doc || !source) {
      setBounds(null);
      return;
    }
    const update = () => {
      const next = measureDualDockBounds(doc, source, window.innerHeight);
      setBounds(prev => prev && next && prev.centerX === next.centerX && prev.top === next.top && prev.bottom === next.bottom && prev.maxWidth === next.maxWidth ? prev : next);
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(doc);
    observer.observe(source);
    if (doc.parentElement) observer.observe(doc.parentElement);
    window.addEventListener("resize", update);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", update);
    };
  }, [dockRefs]);
  return bounds;
}

/** Top framing guidance pill; centers across the document + original pair when dockRefs are provided. */
export function FrameHint({ dockRefs, children }: { dockRefs?: FrameDockRefs | null; children: ReactNode }) {
  const dock = useDualDockBounds(dockRefs);
  const node = (
    <div
      className={`source-capture-hint${dock ? " is-dual-dock" : ""}`}
      style={dock ? { left: dock.centerX, top: dock.top, maxWidth: dock.maxWidth } : undefined}
      aria-live="polite"
    >
      {children}
    </div>
  );
  return dock ? createPortal(node, document.body) : node;
}

/** What the window lends framing to hand the places to an AI app outside ChalkLee, where no model service is set up. */
export interface FrameHandOffApi {
  /** Copies what to paste into the outside app. */
  copy(handOff: SourceFrameHandOff): Promise<void>;
  /** Opens the settings page that tells how an outside app connects. */
  setUp?(): void;
  /** Opens ChalkLee AI's settings, to add a model service. */
  addModel?(): void;
}

/**
 * Puts the pictures of the places framed in the document and copies what to tell an AI app outside ChalkLee; the pictures
 * are taken out again where it cannot be copied.
 */
export async function handOffFrames(document: PreviewController, shots: SourceFrameShot[], area: SourceFrameArea, api: FrameHandOffApi): Promise<"copied" | "failed" | "none"> {
  const made = document.handOffSourceFrame?.(shots, area);
  if (!made) return "none";
  try {
    await api.copy(made);
    return "copied";
  } catch {
    if (made.frames.some(frame => frame.screenshot)) document.undo?.();
    return "failed";
  }
}

/** What sending the places framed does, place by place, as the send button's title. */
export function frameOfferTitle(offer: SourceFrameOffer): string {
  if (offer.reason) return offer.reason;
  if (offer.places) return `对照原稿修改框出的 ${offer.places.length} 处：${offer.places.join("；")}，可撤销`;
  if (offer.fix) return offer.ids.length ? `对照原稿修改文档里框出的${offer.replacing}，可撤销` : `对照原稿，在${offer.place ?? "框出的地方"}补上漏掉的内容，可撤销`;
  if (offer.unplaced) return `对照原稿改正${offer.where ? `原稿${offer.where}` : "框里"}对应的内容，可撤销`;
  return offer.replacing ? `照原稿重新识别框里的内容，替换${offer.replacing}，可撤销` : `照原稿把框里的内容识别成题目，放在${offer.place ?? "文档里"}，可撤销`;
}

type Stage = "offered" | "off" | "failed" | "error" | "remote";
const EXTERNAL = "外部 AI 应用";

export interface FrameSendBarProps {
  /** What the places framed would do; null while it is not known. */
  offer: SourceFrameOffer | null;
  /** Framed places shown in the expandable list above the dock, with click-to-jump and per-place delete. */
  places?: readonly FramePlaceItem[];
  /** What the teacher writes for all the places together. */
  said: string;
  onSaid(value: string): void;
  busy: boolean;
  /** Hidden temporarily while taking a screen capture so the bar is never captured into an image. */
  hidden?: boolean;
  /** Centers the floating bar across both the document and original cards when present. */
  dockRefs?: FrameDockRefs | null;
  onClear(): void;
  /** Has ChalkLee AI put the places right. */
  onSend(): void;
  /**
   * Puts the pictures in the document and copies what to tell an outside app: "copied", the places then done with;
   * "failed" where it could not be copied, nothing kept in the document; "none" where nothing was done.
   */
  onHandOff(): Promise<"copied" | "failed" | "none">;
  /** Absent where no outside app can be told. */
  handOff: FrameHandOffApi | null;
}

/** Sends what is framed, or closes the open places list on Escape before dismissing a box. */
export interface FrameSendBarHandle {
  send(): void;
  closeList(): boolean;
}

/**
 * Floating dock centered beneath the document + original pair while places are framed: shows how many places are framed
 * (clickable to inspect and jump to any box), an optional shared note, clearing all frames, and sending them to
 * ChalkLee AI at once. Without a model service the places go to an AI app outside ChalkLee instead, as with redrawing a
 * picture: the connection is looked at first, the pictures put in the document, and what to paste copied.
 */
export const FrameSendBar = forwardRef<FrameSendBarHandle, FrameSendBarProps>(function FrameSendBar({ offer, places, said, onSaid, busy, hidden = false, dockRefs, onClear, onSend, onHandOff, handOff }, ref) {
  // Not knowing, it offers ChalkLee AI, which tells how to add a model where there is none.
  const [model, setModel] = useState(true);
  const [stage, setStage] = useState<Stage>("offered");
  const [working, setWorking] = useState(false);
  const [listOpen, setListOpen] = useState(false);
  const mounted = useRef(true);
  const barRef = useRef<HTMLDivElement>(null);
  const countTriggerRef = useRef<HTMLButtonElement>(null);
  const dock = useDualDockBounds(dockRefs);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  // Looked at as framing starts, and again as the pointer comes to the bar, as a model may have been added meanwhile.
  const refresh = useCallback(() => {
    const status = window.chalkLee?.assistant?.status;
    if (status) void status().then(view => { if (mounted.current) setModel(view.configured); }, () => undefined);
  }, []);
  useEffect(refresh, [refresh]);
  // What is framed changing starts the offer over.
  useEffect(() => setStage("offered"), [offer]);
  useEffect(() => {
    if (!places?.length || stage !== "offered" || busy) setListOpen(false);
  }, [places?.length, stage, busy]);
  // Close the list popover when clicking anywhere outside the dock.
  useEffect(() => {
    if (!listOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!barRef.current?.contains(event.target as Node)) setListOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, [listOpen]);
  const external = !model && Boolean(handOff);

  const copy = useCallback(async () => {
    const result = await onHandOff();
    if (mounted.current) setStage(result === "failed" ? "error" : "offered");
  }, [onHandOff]);
  const settle = useCallback(async (connection: Promise<ExternalConnection>) => {
    if (working) return;
    setWorking(true);
    try {
      // Not knowing, it copies anyway: what is pasted still helps once the connection works.
      const now = await connection.catch((): ExternalConnection => window.chalkLee?.browser?.externalAi ? "failed" : "ready");
      if (!mounted.current) return;
      if (now === "ready") await copy(); else setStage(now);
    } finally {
      if (mounted.current) setWorking(false);
    }
  }, [copy, working]);
  const handOn = useCallback(() => void settle(window.chalkLee.getMcpSettings().then(externalConnectionOf)), [settle]);
  const enable = () => void settle(window.chalkLee.setMcpEnabled(true).then(externalConnectionOf));

  const ready = Boolean(offer && !offer.reason) && !busy && !working;
  const send = useCallback(() => {
    if (!ready) return;
    setListOpen(false);
    if (external) handOn(); else onSend();
  }, [external, handOn, onSend, ready]);
  const closeList = useCallback(() => {
    if (!listOpen) return false;
    setListOpen(false);
    countTriggerRef.current?.focus({ preventScroll: true });
    return true;
  }, [listOpen]);
  useImperativeHandle(ref, () => ({ send, closeList }), [send, closeList]);

  const count = places?.length || offer?.places?.length || 1;
  const hasList = Boolean(places?.length);
  const label = external ? `交给${EXTERNAL}` : "ChalkLee AI 修改";
  const title = offer ? `${external ? `交给${EXTERNAL}：` : ""}${frameOfferTitle(offer)}` : undefined;
  const node = (
    <div
      ref={barRef}
      className={`frame-send-bar${dock ? " is-dual-dock" : ""}${hidden ? " is-capturing" : ""}`}
      style={dock ? { left: dock.centerX, bottom: dock.bottom, maxWidth: dock.maxWidth } : undefined}
      role="group"
      aria-label="发送框出的地方"
      onPointerDown={event => event.stopPropagation()}
      onPointerEnter={refresh}
    >
      {stage === "offered" && listOpen && places?.length ? (
        <div className="frame-send-list" role="region" aria-label="已框出的位置列表">
          {places.map(item => (
            <div key={item.key} className={`frame-send-list-row${item.active ? " is-active" : ""}`}>
              <button
                type="button"
                className="frame-send-list-item"
                title={item.note || `第 ${item.number} 处（未写说明）`}
                onClick={() => {
                  setListOpen(false);
                  item.onFocus();
                }}
              >
                <span className="frame-send-list-num" aria-hidden="true">{item.number}</span>
                <span className={`frame-send-list-label${item.note ? "" : " is-empty"}`}>{item.note || "未写说明"}</span>
              </button>
              <button
                type="button"
                className="frame-send-list-remove"
                title="删除这一处"
                aria-label={`删除第 ${item.number} 处`}
                disabled={busy || working}
                onClick={event => {
                  event.stopPropagation();
                  item.onRemove();
                }}
              >
                <X size={13} aria-hidden="true" />
              </button>
            </div>
          ))}
        </div>
      ) : null}
      {stage === "offered" ? <>
        {hasList ? (
          <button
            ref={countTriggerRef}
            type="button"
            className="frame-send-count frame-send-count-trigger"
            aria-expanded={listOpen}
            aria-haspopup="true"
            disabled={busy || working}
            title={listOpen ? "收起已框列表" : "查看已框出的位置，点击可跳转"}
            onClick={() => setListOpen(open => !open)}
          >
            <span className="frame-send-count-dot" aria-hidden="true" />
            <span>已框 <strong>{count}</strong> 处</span>
            <ChevronUp size={13} className="frame-send-count-chevron" aria-hidden="true" />
          </button>
        ) : (
          <span className="frame-send-count" aria-live="polite">
            <span className="frame-send-count-dot" aria-hidden="true" />
            <span>已框 <strong>{count}</strong> 处</span>
          </span>
        )}
        <input className="frame-send-note" placeholder="总的说明（可选）" aria-label="总的说明（可选）" value={said} disabled={busy || working}
          onChange={event => onSaid(event.target.value)}
          onKeyDown={event => {
            if (event.key !== "Enter" || event.nativeEvent.isComposing || event.shiftKey) return;
            event.preventDefault();
            send();
          }} />
        <button type="button" className="frame-send-clear" disabled={busy || working} title="删除所有的框" onClick={onClear}><X size={14} aria-hidden="true" /><span>全部清除</span></button>
        {external && handOff?.addModel ? <button type="button" title="在设置中添加模型服务，改用 ChalkLee AI 修改" onClick={handOff.addModel}>打开设置</button> : null}
        <button type="button" className="primary" disabled={!ready} title={title} onClick={send}>
          {!external ? <Sparkles size={14} aria-hidden="true" /> : null}
          <span>{label}</span>
        </button>
      </> : <>
        <span className="frame-send-text">{stage === "remote" ? "外部 AI 当前选择了远程工作区" : stage === "off" && window.chalkLee?.browser?.externalAi ? "让本机外部 AI 改用这个远程工作区？" : stage === "off" ? `${EXTERNAL}现在连不上 ChalkLee，连接已在设置中关闭`
          : stage === "failed" ? `${EXTERNAL}的连接没能启动` : "没能复制，请重试"}</span>
        {stage === "remote" ? <button type="button" className="primary" disabled={working} onClick={() => void settle(window.chalkLee.useLocalWorkspaceForMcp!().then(externalConnectionOf))}>切回本地并复制</button>
          : stage === "off" ? <button type="button" className="primary" disabled={working} onClick={enable}>{window.chalkLee?.browser?.externalAi ? "改用并复制" : "打开连接并复制"}</button>
          : stage === "failed" ? <>
            {handOff?.setUp ? <button type="button" onClick={handOff.setUp}>查看原因</button> : null}
            <button type="button" className="primary" disabled={working} onClick={() => void settle(Promise.resolve("ready"))}>仍然复制</button>
          </> : <button type="button" className="primary" disabled={working} onClick={handOn}>重试</button>}
        <button type="button" aria-label="返回" title="返回" onClick={() => setStage("offered")}><X size={14} aria-hidden="true" /></button>
      </>}
    </div>
  );
  return dock ? createPortal(node, document.body) : node;
});
