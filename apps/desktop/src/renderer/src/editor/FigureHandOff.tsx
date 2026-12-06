import { createContext, useContext, useEffect, useRef, useState } from "react";
import { externalConnectionOf, type ExternalConnection } from "../conversion/SourceConversionBanner";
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

type Stage = "offered" | "off" | "failed" | "copied" | "error";
const EXTERNAL = "外部 AI 应用";

/**
 * Asked for without a model service: hands the pictures to an AI app outside ChalkLee, or opens the settings to add
 * one. The connection is looked at first, as what is pasted could not get through while it is off. Renders the words
 * and the buttons, for the notice or the note they stand in.
 */
export function FigureHandOffOffer({ handOff, api, offer }: { handOff: FigureHandOff; api: FigureHandOffApi; offer: string }) {
  const [stage, setStage] = useState<Stage>("offered");
  const [busy, setBusy] = useState(false);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  // Asked again, it starts over.
  useEffect(() => setStage("offered"), [handOff]);

  const copy = async () => {
    try { await api.copy(handOff); if (mounted.current) setStage("copied"); }
    catch { if (mounted.current) setStage("error"); }
  };
  const settle = async (connection: Promise<ExternalConnection>) => {
    if (busy) return;
    setBusy(true);
    // Not knowing, it copies anyway: what is pasted still helps once the connection works.
    const now = await connection.catch((): ExternalConnection => "ready");
    if (!mounted.current) return;
    if (now === "ready") await copy(); else setStage(now);
    if (mounted.current) setBusy(false);
  };
  const handOn = () => void settle(window.chalkLee.getMcpSettings().then(externalConnectionOf));
  const enable = () => void settle(window.chalkLee.setMcpEnabled(true).then(externalConnectionOf));

  const many = handOff.figures.length > 1, changing = handOff.said !== undefined;
  const text = stage === "off" ? `${EXTERNAL}现在连不上 ChalkLee，连接已在设置中关闭`
    : stage === "failed" ? `${EXTERNAL}的连接没能启动`
    : stage === "copied" ? `已复制，粘贴到 WorkBuddy 等${EXTERNAL}中发送，${changing ? "改好后在这里对照" : many ? "画好后逐张核对" : "画好后在图上核对"}`
    : stage === "error" ? "没能复制，请重试"
    : offer;
  return <>
    <span>{text}</span>
    {stage === "offered" || stage === "error" ? <>
      <button type="button" disabled={busy} onClick={handOn}>交给{EXTERNAL}</button>
      {api.addModel ? <button type="button" onClick={api.addModel}>打开设置</button> : null}
    </> : stage === "off" ? <button type="button" disabled={busy} onClick={enable}>打开连接并复制</button>
      : stage === "failed" ? <>
        <button type="button" disabled={busy} onClick={() => void copy()}>仍然复制</button>
        {api.setUp ? <button type="button" onClick={api.setUp}>查看原因</button> : null}
      </> : api.setUp ? <button type="button" onClick={api.setUp}>如何接入</button> : null}
  </>;
}

/** What is offered, by what was asked for. */
export function figureHandOffText(handOff: FigureHandOff): string {
  if (handOff.said !== undefined) return "修改需要先接上 AI 大模型";
  const count = handOff.figures.length;
  return count > 1 ? `重画这 ${count} 张题图需要先接上 AI 大模型` : "重画题图需要先接上 AI 大模型";
}
