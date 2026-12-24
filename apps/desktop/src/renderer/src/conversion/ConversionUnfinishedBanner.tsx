import { useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, Check, ChevronLeft, ChevronRight, Clock3, LoaderCircle, X } from "lucide-react";
import { conversionActivity, conversionFollowUp, conversionFollowUpItems, conversionFollowUpText, conversionIsActive, conversionNextStep, conversionNoticeDismissed, conversionPages, conversionPagesText, conversionUnfinished, followUpItemKey, followUpItemLocation, followUpItemReviewed, followUpItemRequest, followUpItemText, type ConversionPartRequest, type ConversionTask } from "../../../shared/conversion/tasks";
import type { ImportFollowUpItem } from "../../../shared/conversion/types";
import { pageRangesText } from "../../../shared/conversion/parts";
import { ConvertPartButton } from "./ConversionParts";
import { ServiceSteps, type ConversionFallback } from "./ServiceSteps";
import type { TopUpPlace } from "./topUp";
import { useConversionClock } from "./hooks";
import { EXTERNAL, ExternalHandOffButton, useExternalHandOff, type ExternalHandOffActions } from "./ExternalHandOff";

const FIX_ONE_BY_ONE = 5;

/** Show the differing characters in context. Keep the full note for the tooltip, navigation and edits. */
function reviewReason(reason: string) {
  const match = /^“(\p{Script=Han}{1,40})”也可能是“(\p{Script=Han}{1,40})”，请对照原稿核对$/u.exec(reason);
  if (!match || match[1] === match[2]) return reason;
  const a = [...match[1]], b = [...match[2]], shorter = Math.min(a.length, b.length);
  let start = 0, tail = 0;
  while (start < shorter && a[start] === b[start]) start++;
  while (tail < shorter - start && a.at(-1 - tail) === b.at(-1 - tail)) tail++;
  // Keep short phrases intact. For longer ones, cut only shared words around a local discrepancy.
  const longest = Math.max(a.length, b.length);
  if (longest - start - tail > 4) return reason;
  const left = a.slice(start, a.length - tail).join(""), right = b.slice(start, b.length - tail).join("");
  let before = a.slice(0, start).join(""), after = a.slice(a.length - tail).join("");
  if (longest > 8) {
    const words = new Intl.Segmenter("zh", { granularity: "word" });
    before = [...words.segment(before)].at(-1)?.segment ?? "";
    const end = words.segment(after).containing(1);
    if (end) after = after.slice(0, end.index + end.segment.length);
  }
  const reading = (change: string) => <>“{before}{change && <b>{change}</b>}{after}”</>;
  return <><span className="source-conversion-reading">原稿是{reading(left)}</span><span className="source-conversion-reading">还是{reading(right)}？</span></>;
}

/**
 * The conversion this document is the unfinished result of, has places to check from, or that is continuing into it. The
 * latest one speaks for it: converting again into a paper an older original left can run under a task of its own.
 */
export function unfinishedConversionFor(tasks: readonly ConversionTask[], documentPath: string) {
  return [...tasks].reverse().find(task => task.phase !== "proofread" && (conversionIsActive(task)
    ? task.into === documentPath
    : task.result?.file.path === documentPath && (task.status === "draft" || !!conversionFollowUp(task) || task.status === "completed" && !!conversionPages(task)?.left.length) && !conversionNoticeDismissed(task)));
}

/**
 * Under the toolbar of a document whose conversion stopped short or left places to check. It stays out of the paper itself:
 * a teacher steps through those places, compares them with the original, and each one checked leaves the list.
 */
export function ConversionUnfinishedBanner({ task, model, topUp, fallback, handOff, onContinue, onConvertPart, onStop, onAcknowledge, onChooseModel, onReview, onReveal, onOpenSource, onCurrentPlace, sourceShown = false, onAsk, onFrame, fixing: framedFixing = [], missing, wordsFix }: {
  task: ConversionTask;
  /** The model conversions run on now, to tell whether continuing would use another one. */
  model?: string;
  /** Where that model's balance is topped up, for the services whose console ChalkLee knows. */
  topUp?: TopUpPlace;
  /** Another model added in settings, to go on with when the balance of this one runs out. */
  fallback?: ConversionFallback;
  /**
   * Hands what ChalkLee AI converted to an AI app outside ChalkLee, which goes on with its own model, when the model
   * stopped the conversion and no other model is at hand. Absent where that cannot reach ChalkLee.
   */
  handOff?: ExternalHandOffActions;
  onContinue(id: string): Promise<void>;
  /** Converts more of the PDF into this document, or the last part again. */
  onConvertPart(task: ConversionTask, part: ConversionPartRequest): Promise<void>;
  onStop(id: string): Promise<void>;
  onAcknowledge(id: string): Promise<void>;
  onChooseModel(): void;
  /** Marks a place checked, or puts it back on the list with `checked` false. */
  onReview(id: string, key: string, checked?: boolean): Promise<void>;
  /** Goes to this place in the open document. */
  onReveal(place: ImportFollowUpItem): void;
  onOpenSource(place: ImportFollowUpItem): void;
  /** Keeps the original opened beside aligned with the place currently shown here. */
  onCurrentPlace?(place: ImportFollowUpItem | undefined): void;
  /** The original is open beside the document: it follows each place the teacher goes to. */
  sourceShown?: boolean;
  /** Absent where ChalkLee AI is not available. */
  onAsk?(text: string, follow: { onEnded(edited: boolean): void; onUndone(): void }): void;
  /**
   * Frames the place on the document beside its original, the check written in its note for the teacher to put in their
   * own words, to be sent to ChalkLee AI with the other places framed; false where the original cannot be beside it, and
   * the place is asked about as it is.
   */
  onFrame?(place: ImportFollowUpItem, key: string): boolean;
  /** The places framed that ChalkLee AI is putting right now. */
  fixing?: readonly string[];
  /** Whether the document has nothing of a place, as a question that was not converted, whatever the check first said. */
  missing?(place: ImportFollowUpItem): boolean;
  /**
   * What one press makes of a place without ChalkLee AI: 设为题目 or 并入第 3 题 of words, 放进第 3 题 of an answer left
   * waiting; `reason`, what the document has there where that is not what the check said.
   */
  wordsFix?(place: ImportFollowUpItem): { label: string; reason?: string; apply(): boolean } | null;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [placeKey, setPlaceKey] = useState<string>();
  const [fixing, setFixing] = useState<string>();
  const lastPlace = useRef(0);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const active = conversionIsActive(task);
  const now = useConversionClock(active);
  const activity = conversionActivity(task, now);
  const fail = (cause: unknown) => { if (mounted.current) setError((cause instanceof Error ? cause.message : "操作未完成，请重试。").replace(/^Error invoking remote method '[^']+': (?:Error: )?/, "")); };
  const external = useExternalHandOff(handOff ?? NO_HAND_OFF, setError);
  const { handedOff, setHandedOff } = external;
  useEffect(() => setHandedOff(false), [task.status, task.agent, setHandedOff]);
  const run = async (action: () => Promise<void>) => {
    if (busy) return;
    setBusy(true); setError("");
    try { await action(); }
    catch (cause) { fail(cause); }
    finally { if (mounted.current) setBusy(false); }
  };
  const followUp = conversionFollowUp(task);
  const allPages = active || task.status !== "completed" ? undefined : conversionPages(task), pages = allPages?.left.length ? allPages : undefined;
  const unfinished = conversionUnfinished(task);
  // With the model out of service the next step is in settings, so that stays the one thing the banner asks for.
  const items = followUp && !followUp.service ? conversionFollowUpItems(followUp).filter((item, _index, all) => !followUpItemReviewed(item, all, task.reviewed)) : [];
  // Follows the place itself, so a fix finishing elsewhere in the list does not move the teacher; a place that left gives way to the one after it.
  const found = items.findIndex(item => followUpItemKey(item) === placeKey);
  const at = found >= 0 ? found : Math.min(lastPlace.current, Math.max(items.length - 1, 0));
  lastPlace.current = at;
  const current: ImportFollowUpItem | undefined = active ? undefined : items[at];
  const currentKey = current && followUpItemKey(current);
  // A question the document does not have was not converted, whatever the check said when it was written, as that its
  // answer found no question: said so, it is what is put right.
  const absent = useMemo(() => !!current?.question && !!missing?.(current), [current, missing]);
  // Read again as places leave the list, as making one a question can change what another is.
  const words = useMemo(() => current ? wordsFix?.(current) ?? null : null, [current, wordsFix, items.length]);
  const makeOfWords = () => run(async () => { if (words!.apply()) await onReview(task.id, currentKey!); });
  const told = current && words?.reason ? { ...current, reason: words.reason } : current && absent ? { ...current, reason: "文档里没有这道题，原稿上的题目可能没有转换出来" } : current;
  useEffect(() => {
    onCurrentPlace?.(current);
    return () => { onCurrentPlace?.(undefined); };
  }, [current, onCurrentPlace]);
  const go = (item: ImportFollowUpItem) => { setPlaceKey(followUpItemKey(item)); onReveal(item); if (sourceShown) onOpenSource(item); };
  const step = (by: number) => go(items[(at + by + items.length) % items.length]);
  const review = () => run(async () => {
    const rest = items.filter(item => item !== current), next = rest[Math.min(at, rest.length - 1)];
    await onReview(task.id, currentKey!);
    if (mounted.current && next) go(next);
  });
  // A place counts as checked only once ChalkLee AI really changed the document; the teacher stays on the fix to read it.
  const fix = (item: ImportFollowUpItem) => {
    const key = followUpItemKey(item);
    setError(""); setFixing(key);
    onAsk!(followUpItemRequest(item), {
      onEnded: edited => {
        if (mounted.current) setFixing(undefined);
        if (edited) onReview(task.id, key).catch(fail);
      },
      onUndone: () => { onReview(task.id, key, false).catch(fail); }
    });
  };
  const nextStep = followUp ? followUp.service ? "settings" : "continue" : conversionNextStep(task, unfinished, model);
  // The program handed the document over because the model could not be used: it is there to look at, the conversion is not done.
  const delivered = !!followUp && !followUp.service;
  const continueLabel = delivered ? "继续整理" : "继续转换";
  // Results saved before reasons were recorded came from the program's own organizing.
  const rerun = !followUp || !!followUp.rerun || !followUp.items;
  // Where the program organized many questions, continuing redoes them at once; going through them one by one is not a fix.
  const canFix = !!onAsk && !!(current?.question || current?.sourceText) && (!rerun || items.length <= FIX_ONE_BY_ONE);
  const status = pages ? `已转换第 ${pageRangesText(pages.parts)} 页` : delivered ? "转换完成" : active && task.part && ["preparing", "running", "saving"].includes(task.status) ? `正在转换第 ${pageRangesText([task.part])} 页` : !active ? "转换未完成" : task.status === "queued" ? "等待转换" : task.status === "stopping" ? "正在停止" : task.agent ? "外部 AI 正在转换" : task.method === "rules" ? "正在按规则转换" : "ChalkLee AI 正在转换";
  // ChalkLee AI's own conversion, whole: an app outside goes on from this document.
  const relay = !!handOff && !task.agent && !task.part && !active && nextStep === "settings";
  const description = error || (handedOff && relay ? `已复制，粘贴到 WorkBuddy 等${EXTERNAL}中发送，接着转换没转好的部分` : active
    ? task.status === "queued" ? "前面的转换完成后开始"
    : task.status === "stopping" ? "已完成的部分会保留，可稍后继续转换"
    : activity ? `${activity.step}，${activity.time}` : "转换在后台进行，你改过的内容保留"
    : told ? followUpItemText(told) : pages && !followUp?.service ? conversionPagesText(pages, task.paused) : followUp ? conversionFollowUpText(followUp) : unfinished.detail);
  const hint = activity ? `${description}\n转换时可以继续查看和修改，你改过的内容保留` : description;
  const failed = !!error || !active && !delivered && !pages || !!pages && !!task.paused && !current;
  const more = pages ? <ConvertPartButton label="接着转" primary={!current} pageCount={pages.count} converted={pages.parts} disabled={busy} onStart={part => onConvertPart(task, part)} /> : null;
  return <div className={`source-conversion-banner${active ? " is-running" : ""}${failed ? " has-error" : ""}${(delivered || pages) && !failed ? " is-done" : ""}${current ? " has-places" : ""}${activity?.stalled ? " is-stalled" : ""}`} aria-label={status}>
    <span className="source-conversion-symbol" aria-hidden="true">{task.status === "queued" ? <Clock3 size={18} /> : activity?.stalled || failed ? <AlertCircle size={18} /> : delivered || pages ? <Check size={18} /> : <LoaderCircle size={18} className="ai-import-spinner" />}</span>
    <div className="source-conversion-copy" role="status">
      <strong title={status}>{status}</strong>
      <span className="source-conversion-detail">{current && told && !error
        ? <button type="button" className="source-conversion-place" title={description} onClick={() => go(current)}>
          <span className="source-conversion-location">{followUpItemLocation(told)}</span>：{reviewReason(told.reason)}
        </button>
        : <span title={hint} aria-live={activity ? "off" : undefined}>{description}</span>}</span>
    </div>
    <div className="source-conversion-actions">
      {active ? <button type="button" disabled={busy || ["saving", "stopping"].includes(task.status)} onClick={() => void run(() => onStop(task.id))}>{task.status === "queued" ? "取消等待" : "停止转换"}</button> : current ? <>
        {items.length > 1 ? <span className="source-conversion-steps">
          <button type="button" className="is-icon" aria-label="上一处" title="上一处" onClick={() => step(-1)}><ChevronLeft size={16} aria-hidden="true" /></button>
          <span>{at + 1}/{items.length}</span>
          <button type="button" className="is-icon" aria-label="下一处" title="下一处" onClick={() => step(1)}><ChevronRight size={16} aria-hidden="true" /></button>
        </span> : null}
        {sourceShown ? null : <button type="button" title="在旁边打开原稿，翻到这一处" onClick={() => onOpenSource(current)}>对比原稿</button>}
        <button type="button" disabled={busy || fixing === currentKey} onClick={() => void review()}>没问题</button>
        {words ? <button type="button" className="primary" disabled={busy || fixing === currentKey} onClick={() => void makeOfWords()}>{words.label}</button> : null}
        {canFix ? <button type="button" className={words ? undefined : "primary"} disabled={!!fixing || framedFixing.includes(currentKey!)}
          title={onFrame ? "在文档上框出这一处，核对原因写进它的说明，和其他框出的地方一起交给 ChalkLee AI 修改" : undefined}
          onClick={() => {
            // Framed, it stays in sight with the check in its note for the teacher to say what is wrong; it is sent with
            // the other places framed.
            if (!onFrame?.(told!, currentKey!)) fix(told!);
          }}>
          {fixing === currentKey || framedFixing.includes(currentKey!) ? <><LoaderCircle size={14} className="ai-import-spinner" aria-hidden="true" />正在修改</> : onFrame ? "框出给 AI 改" : "ChalkLee AI 修改"}
        </button> : <button type="button" className={words ? undefined : "primary"} disabled={busy || !!fixing} onClick={() => void run(() => onContinue(task.id))}>{continueLabel}</button>}
        {more}
        <button type="button" className="is-icon" aria-label="收起" title="收起" disabled={busy} onClick={() => void run(() => onAcknowledge(task.id))}><X size={16} aria-hidden="true" /></button>
      </> : pages && !followUp?.service ? <>
        {task.part ? <button type="button" disabled={busy} title="只重新转换这几页，你改过的内容保留" onClick={() => void run(() => onConvertPart(task, { from: task.part!.from, to: task.part!.to }))}>重转这部分</button> : null}
        {more}
        <button type="button" className="is-icon" aria-label="收起" title="收起" disabled={busy} onClick={() => void run(() => onAcknowledge(task.id))}><X size={16} aria-hidden="true" /></button>
      </> : <>
        <button type="button" disabled={busy} onClick={() => void run(() => onAcknowledge(task.id))}>知道了</button>
        {nextStep === "settings" ? <ServiceSteps reason={followUp?.service ?? unfinished.detail} topUp={topUp} fallback={fallback && { name: fallback.name, onContinue: () => void run(() => fallback.continue(task.id)) }}
          external={relay ? <ExternalHandOffButton handOff={external} disabled={busy} title={`复制一句指令，到 WorkBuddy、Codex 等${EXTERNAL}中粘贴发送；它用自己的模型接着转换没转好的部分，已转好的不重做，结果写回这份文档`} /> : undefined}
          busy={busy} continueLabel={continueLabel} onContinue={() => void run(() => onContinue(task.id))} onChooseModel={onChooseModel} />
          : nextStep === "continue" ? <button type="button" className="primary" disabled={busy} onClick={() => void run(() => onContinue(task.id))}>{task.agent ? "改用 ChalkLee AI 转换" : continueLabel}</button>
          : <button type="button" className="primary" onClick={onChooseModel}>换个模型转换</button>}
      </>}
    </div>
    {external.prompt}
  </div>;
}

const NO_HAND_OFF: ExternalHandOffActions = { onCheckConnection: async () => "ready", onCopyInstruction: async () => {}, onEnableConnection: async () => "ready", onSetUpAgent: () => {} };
