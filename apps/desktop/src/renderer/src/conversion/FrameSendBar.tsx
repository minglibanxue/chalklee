import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from "react";
import { X } from "lucide-react";
import { externalConnectionOf, type ExternalConnection } from "./SourceConversionBanner";
import type { PreviewController, SourceFrameArea, SourceFrameOffer, SourceFrameShot } from "../viewers/types";
import type { SourceFrameHandOff } from "../../../shared/agent/sourceFrameHandOff";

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

type Stage = "offered" | "off" | "failed" | "error";
const EXTERNAL = "外部 AI 应用";

export interface FrameSendBarProps {
  /** What the places framed would do; null while it is not known. */
  offer: SourceFrameOffer | null;
  /** What the teacher writes for all the places together. */
  said: string;
  onSaid(value: string): void;
  busy: boolean;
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

/** Sends what is framed, as Enter outside the notes does. */
export interface FrameSendBarHandle { send(): void }

/**
 * At the foot of the original while places are framed: a note for all of them, taking them all away, and sending them to
 * ChalkLee AI at once. Without a model service the places go to an AI app outside ChalkLee instead, as with redrawing a
 * picture: the connection is looked at first, the pictures put in the document, and what to paste copied.
 */
export const FrameSendBar = forwardRef<FrameSendBarHandle, FrameSendBarProps>(function FrameSendBar({ offer, said, onSaid, busy, onClear, onSend, onHandOff, handOff }, ref) {
  // Not knowing, it offers ChalkLee AI, which tells how to add a model where there is none.
  const [model, setModel] = useState(true);
  const [stage, setStage] = useState<Stage>("offered");
  const [working, setWorking] = useState(false);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  // Looked at as framing starts, and again as the pointer comes to the bar, as a model may have been added meanwhile.
  const refresh = useCallback(() => {
    const status = window.chalkLee?.assistant?.status;
    if (status) void status().then(view => { if (mounted.current) setModel(view.configured); }, () => undefined);
  }, []);
  useEffect(refresh, [refresh]);
  // What is framed changing starts the offer over.
  useEffect(() => setStage("offered"), [offer]);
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
      const now = await connection.catch((): ExternalConnection => "ready");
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
    if (external) handOn(); else onSend();
  }, [external, handOn, onSend, ready]);
  useImperativeHandle(ref, () => ({ send }), [send]);

  const count = offer?.places?.length ?? 1;
  const label = external ? `交给${EXTERNAL}` : count > 1 ? `ChalkLee AI 修改 ${count} 处` : "ChalkLee AI 修改";
  const title = offer ? `${external ? `交给${EXTERNAL}：` : ""}${frameOfferTitle(offer)}` : undefined;
  return <div className="frame-send-bar" role="group" aria-label="发送框出的地方" onPointerDown={event => event.stopPropagation()} onPointerEnter={refresh}>
    {stage === "offered" ? <>
      <input className="frame-send-note" placeholder="总的说明" aria-label="总的说明" value={said} disabled={busy || working}
        onChange={event => onSaid(event.target.value)}
        onKeyDown={event => {
          if (event.key !== "Enter" || event.nativeEvent.isComposing || event.shiftKey) return;
          event.preventDefault();
          send();
        }} />
      <button type="button" disabled={busy || working} title="删除所有的框" onClick={onClear}><X size={14} aria-hidden="true" />全部清除</button>
      {external && handOff?.addModel ? <button type="button" title="在设置中添加模型服务，改用 ChalkLee AI 修改" onClick={handOff.addModel}>打开设置</button> : null}
      <button type="button" className="primary" disabled={!ready} title={title} onClick={send}>{label}</button>
    </> : <>
      <span className="frame-send-text">{stage === "off" ? `${EXTERNAL}现在连不上 ChalkLee，连接已在设置中关闭`
        : stage === "failed" ? `${EXTERNAL}的连接没能启动` : "没能复制，请重试"}</span>
      {stage === "off" ? <button type="button" className="primary" disabled={working} onClick={enable}>打开连接并复制</button>
        : stage === "failed" ? <>
          {handOff?.setUp ? <button type="button" onClick={handOff.setUp}>查看原因</button> : null}
          <button type="button" className="primary" disabled={working} onClick={() => void settle(Promise.resolve("ready"))}>仍然复制</button>
        </> : <button type="button" className="primary" disabled={working} onClick={handOn}>重试</button>}
      <button type="button" aria-label="返回" title="返回" onClick={() => setStage("offered")}><X size={14} aria-hidden="true" /></button>
    </>}
  </div>;
});
