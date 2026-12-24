import { Check, TriangleAlert, X } from "lucide-react";
import { createContext, useContext, useEffect, useRef, useState } from "react";
import { externalConnectionOf, type ExternalConnection } from "../conversion/SourceConversionBanner";
import { RailSectionIcon } from "../ui/RailSectionIcon";
import type { FigureHandOff } from "./figureRedraws";

/** What the window lends a paper to hand pictures to an AI app outside ChalkLee. */
export interface FigureHandOffApi {
  /** Copies what to paste into the outside app. */
  copy(handOff: FigureHandOff): Promise<void>;
  /** Opens the settings page that tells how an outside app connects. */
  setUp?(): void;
  /** Opens ChalkLee AI's settings, to add a model service. */
  addModel?(): void;
}

/** Absent where no outside app can be told, such as a paper set out for printing. */
export const FigureHandOffContext = createContext<FigureHandOffApi | null>(null);
export const useFigureHandOff = () => useContext(FigureHandOffContext);

type Stage = "remote" | "offered" | "off" | "failed" | "copied" | "error";
const EXTERNAL = "外部 AI 应用";

/**
 * Asked for without a model service: hands the pictures to an AI app outside ChalkLee, or opens the settings to add
 * one. Renders the words and the buttons, for the notice or the note they stand in.
 */
export function FigureHandOffOffer({ handOff, api, offer, onDismiss }: { handOff: FigureHandOff; api: FigureHandOffApi; offer: string; onDismiss?: () => void }) {
  const many = handOff.figures.length > 1, changing = handOff.said !== undefined;
  return <ExternalHandOffOffer offer={offer} restart={handOff} copy={() => api.copy(handOff)} setUp={api.setUp} addModel={api.addModel} onDismiss={onDismiss}
    copied={`已复制，粘贴到 WorkBuddy 等${EXTERNAL}中发送，${changing ? "改好后在这里对照" : many ? "画好后逐张核对" : "画好后在图上核对"}`} />;
}

/**
 * Something ChalkLee AI was asked to do without a model service, handed to an AI app outside ChalkLee instead: what to
 * paste is copied, or the settings to add a model are opened. The connection is looked at first, as what is pasted
 * could not get through while it is off. Asked again (`restart` changes), it starts over.
 */
export function ExternalHandOffOffer({ offer, copied, copy: copyText, setUp, addModel, onDismiss, restart }: {
  offer: string; copied: string; copy(): Promise<unknown>; setUp?(): void; addModel?(): void; onDismiss?: () => void; restart?: unknown;
}) {
  const [stage, setStage] = useState<Stage>("offered");
  const [busy, setBusy] = useState(false);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => setStage("offered"), [restart]);

  const copy = async () => {
    try { await copyText(); if (mounted.current) setStage("copied"); }
    catch { if (mounted.current) setStage("error"); }
  };
  const settle = async (connection: Promise<ExternalConnection>) => {
    if (busy) return;
    setBusy(true);
    // Not knowing, it copies anyway: what is pasted still helps once the connection works.
    const now = await connection.catch((): ExternalConnection => window.chalkLee?.browser?.externalAi ? "failed" : "ready");
    if (!mounted.current) return;
    if (now === "ready") await copy(); else setStage(now);
    if (mounted.current) setBusy(false);
  };
  const handOn = () => void settle(window.chalkLee.getMcpSettings().then(externalConnectionOf));
  const enable = () => void settle(window.chalkLee.setMcpEnabled(true).then(externalConnectionOf));

  const text = stage === "remote" ? "外部 AI 当前选择了远程工作区"
    : stage === "off" && window.chalkLee?.browser?.externalAi ? "让本机外部 AI 改用这个远程工作区？"
    : stage === "off" ? `${EXTERNAL}现在连不上 ChalkLee，连接已在设置中关闭`
    : stage === "failed" ? `${EXTERNAL}的连接没能启动`
    : stage === "copied" ? copied
    : stage === "error" ? "没能复制，请重试"
    : offer;
  const icon = stage === "copied" ? <Check size={14} className="figure-notice-icon is-success" aria-hidden="true" />
    : stage === "off" || stage === "failed" || stage === "error" ? <TriangleAlert size={14} className="figure-notice-icon is-warning" aria-hidden="true" />
    : <span className="figure-notice-icon" aria-hidden="true"><RailSectionIcon section="ai" size={15} /></span>;
  return <>
    <span className="figure-notice-lead">
      {icon}
      <span className="figure-notice-text">{text}</span>
    </span>
    <span className="figure-notice-actions">
      {stage === "offered" || stage === "error" ? <>
        <button type="button" className="figure-notice-primary" disabled={busy} onClick={handOn}>交给{EXTERNAL}</button>
        {addModel ? <button type="button" className="figure-notice-secondary" onClick={addModel}>打开设置</button> : null}
      </> : stage === "remote" ? <button type="button" className="figure-notice-primary" disabled={busy} onClick={() => void settle(window.chalkLee.useLocalWorkspaceForMcp!().then(externalConnectionOf))}>切回本地并复制</button>
        : stage === "off" ? <button type="button" className="figure-notice-primary" disabled={busy} onClick={enable}>{window.chalkLee?.browser?.externalAi ? "改用并复制" : "打开连接并复制"}</button>
        : stage === "failed" ? <>
          <button type="button" className="figure-notice-primary" disabled={busy} onClick={() => void copy()}>仍然复制</button>
          {setUp ? <button type="button" className="figure-notice-secondary" onClick={setUp}>查看原因</button> : null}
        </> : setUp ? <button type="button" className="figure-notice-secondary" onClick={setUp}>如何接入</button> : null}
      {onDismiss ? <button type="button" className="figure-notice-close" aria-label="关闭提示" onClick={onDismiss}><X size={14} /></button> : null}
    </span>
  </>;
}

/** What is offered, by what was asked for. */
export function figureHandOffText(handOff: FigureHandOff): string {
  const count = handOff.figures.length;
  if (handOff.balance) return handOff.said !== undefined ? "模型余额或额度不足，没有改成" : count > 1 ? `模型余额或额度不足，这 ${count} 张题图没有重画` : "模型余额或额度不足，题图没有重画";
  if (handOff.said !== undefined) return "修改需要先接上 AI 大模型";
  return count > 1 ? `重画这 ${count} 张题图需要先接上 AI 大模型` : "重画题图需要先接上 AI 大模型";
}
