import { useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, Check, ChevronDown, CirclePause, Clock3, ListTodo, LoaderCircle, X } from "lucide-react";
import { conversionActivity, conversionBatchEndedText, conversionDeletable, conversionDurationText, conversionFollowUp, conversionFollowUpText, conversionIdleText, conversionIsActive, conversionIsRunning, conversionOpenTarget, conversionPages, conversionStatusText, conversionTaskOcrSummary, conversionTaskOcrText, conversionUnfinished, currentConversionBatch, followUpPlacesLeft, newlyEndedConversions, newlySwitchedConversions, proofreadPending, type ConversionBatchAction, type ConversionBatchSummary, type ConversionTask } from "../../../shared/conversion/tasks";
import { PanelEmptyNote } from "../ui/PanelEmptyNote";
import { SidebarOverlayScrollArea } from "../ui/SidebarOverlayScrollArea";
import { useConversionClock, useCopiedFlag } from "./hooks";

/**
 * `onFinished` also gets this workspace's whole list, so a batch can tell how far it has come. `onSwitched`: conversions
 * that went on with another model by themselves, their balance having run out.
 */
export function useConversionTasks(workspaceRoot: string | undefined, onError: (message: string) => void, onFinished: (tasks: ConversionTask[], all: ConversionTask[]) => void,
  onSwitched?: (tasks: ConversionTask[]) => void) {
  const [tasks, setTasks] = useState<ConversionTask[]>([]);
  const callbacks = useRef({ workspaceRoot, onError, onFinished, onSwitched }); callbacks.current = { workspaceRoot, onError, onFinished, onSwitched };
  useEffect(() => {
    let current = true, received = false;
    let previous: ConversionTask[] | undefined;
    const update = (next: ConversionTask[]) => {
      if (!current) return;
      const here = (task: ConversionTask) => task.workspaceRoot === callbacks.current.workspaceRoot;
      const finished = previous ? newlyEndedConversions(previous, next).filter(here) : [];
      // Told in any workspace: it is the settings, shared by all, that changed.
      const switched = previous ? newlySwitchedConversions(previous, next) : [];
      previous = next;
      setTasks(next);
      if (finished.length) callbacks.current.onFinished(finished, next.filter(here));
      if (switched.length) callbacks.current.onSwitched?.(switched);
    };
    const unsubscribe = window.chalkLee.onConversionTasks(next => { received = true; update(next); });
    void window.chalkLee.getConversionTasks().then(next => { if (!received) update(next); }).catch(error => { if (current) callbacks.current.onError(String(error)); });
    return () => { current = false; unsubscribe(); };
  }, []);
  // Keep the shared queue subscribed across workspace switches; only this workspace reaches the UI.
  // The folder counts depend on this array. Keep unrelated editor updates
  // from walking the entire workspace again.
  return useMemo(() => tasks.filter(task => task.workspaceRoot === workspaceRoot), [tasks, workspaceRoot]);
}

/** Running conversions, those waiting in queue order, and ended ones newest first, so converting again moves a task to the top. */
function conversionTaskGroups(tasks: ConversionTask[]) {
  const visible = tasks.filter(task => !task.dismissed);
  const running = visible.filter(conversionIsRunning), waiting = visible.filter(task => task.status === "queued");
  const endedAt = (task: ConversionTask) => task.finishedAt ?? task.updatedAt;
  const ended = visible.filter(task => !conversionIsActive(task)).reverse().sort((left, right) => endedAt(right) - endedAt(left));
  return { running, waiting, active: running.concat(waiting), ended };
}

/** The title bar switch for the task list: it spins and counts while conversions run. */
export function ConversionTasksToggle({ tasks, shown, onClick }: { tasks: ConversionTask[]; shown: boolean; onClick(): void }) {
  const { active, running, waiting } = conversionTaskGroups(tasks);
  const label = active.length ? `转换任务，${[running.length ? `${running.length} 份转换中` : "", waiting.length ? `${waiting.length} 份等待` : ""].filter(Boolean).join("，")}` : "转换任务";
  return <button type="button" className={`workspace-pane-toggle conversion-tasks-trigger${shown ? " is-on" : ""}${active.length ? " is-running" : ""}`}
    title={label} aria-label={label} aria-pressed={shown} onClick={onClick}>
    {active.length ? <LoaderCircle size={17} className="ai-import-spinner" /> : <ListTodo size={17} />}
    {active.length ? <span key={active.length} className="activity-rail-badge" aria-hidden="true">{active.length > 99 ? "99+" : active.length}</span> : null}
  </button>;
}

/**
 * Several originals started together: how many are converted out of all, what is left, and buttons
 * that stop, continue or decide proofreading for all of them at once.
 */
function ConversionBatchCard({ batch, tasks, onBatch }: { batch: ConversionBatchSummary; tasks: ConversionTask[]; onBatch(action: ConversionBatchAction): void }) {
  const converting = batch.running + batch.waiting + batch.proofreading > 0;
  const left = batch.unfinished + batch.proofreadUnfinished;
  // For a simple batch the two group headings below already give these counts.
  const showBreakdown = !converting || left || batch.undecided || batch.proofreading
    || tasks.some(task => task.batchId !== batch.id && conversionIsActive(task));
  const counts = [[batch.running, "份转换中"], [batch.waiting, "份等待"], [batch.proofreading, "份校对中"], [batch.unfinished, "份未完成"], [batch.undecided, "份初稿待决定"]] as const;
  const breakdown = converting ? counts.filter(([n]) => n).map(([n, text]) => `${n} ${text}`) : conversionBatchEndedText(tasks, batch.id).split("，");
  return <section className={`conversion-batch${converting ? " is-converting" : ""}`} aria-label="批量转换">
    <header><strong>{converting ? "批量转换" : "批量转换已结束"}</strong><span>已转换 {batch.converted} / {batch.total} 份</span></header>
    {converting ? <button type="button" className="conversion-batch-stop" title="已整理的部分会保存，之后可以接着转换" onClick={() => onBatch("stop")}>全部停止</button> : null}
    <div className="conversion-batch-bar" role="progressbar" aria-label="已转换的份数" aria-valuemin={0} aria-valuemax={batch.total} aria-valuenow={batch.converted} aria-valuetext={`已转换 ${batch.converted} / ${batch.total} 份`}>
      <span style={{ width: `${batch.converted / batch.total * 100}%` }} />
    </div>
    {showBreakdown ? <p>{breakdown.map((text, index) => <span key={text}>{text}{index < breakdown.length - 1 ? "，" : ""}</span>)}</p> : null}
    {left || batch.undecided ? <div className="conversion-batch-actions">
      {left ? <button type="button" title="从停下的地方接着转换或校对，排在单独发起的转换之后" onClick={() => onBatch("resume")}>继续 {left} 份</button> : null}
      {batch.undecided ? <>
        <button type="button" className="is-quiet" title="直接使用这些初稿，与校对完成后一样" onClick={() => onBatch("skip-proofread")}>全部不校对</button>
        <button type="button" title="AI 逐页对照原稿找出差异并直接修改，会再使用模型额度" onClick={() => onBatch("proofread")}>全部校对（{batch.undecided} 份）</button>
      </> : null}
    </div> : null}
  </section>;
}

// Show the key facts directly in quiet layers: method badge at the title's right edge,
// progress or concise summary underneath, and semantic colors only for real problems.
function conversionTaskInfo(task: ConversionTask, now: number) {
  const active = conversionIsActive(task);
  const activity = conversionActivity(task, now);
  const idle = task.agent && conversionIsRunning(task) ? conversionIdleText(task, now) : "";
  const duration = activity?.time || conversionDurationText(task);
  const time = duration || idle;
  const followUp = conversionFollowUp(task);
  const followUpText = followUp && (followUp.service || followUpPlacesLeft(task) > 0) ? conversionFollowUpText(followUp) : "";
  const ocr = active ? undefined : conversionTaskOcrSummary(task);
  const unfinished = !active && (task.status === "draft" || task.status === "failed" && !task.phase)
    ? conversionUnfinished(task) : undefined;
  const problem = active || task.status === "interrupted" ? "" : unfinished?.detail ?? task.error ?? "";
  const ocrFallback = ocr?.fallback ? (ocr.pages ? "部分页面改用转换模型" : "OCR 未成功，已改用转换模型") : "";
  const method = task.agent ? "外部 AI" : task.method === "rules" ? "按规则转换" : "ChalkLee AI";
  const showStatus = task.phase || (task.status === "completed"
    ? Boolean(followUp?.service || conversionPages(task)?.left.length)
    : !activity || task.status === "stopping" || Boolean(task.part));
  const statusText = showStatus ? conversionStatusText(task, { methodShown: true }) : "";
  const ocrPages = ocr?.pages ? `${ocr.pages} 页由 OCR 识别` : "";
  const step = active ? [statusText, activity?.step].filter(Boolean).join("，") : "";
  const note = active ? "" : [problem, followUpText, ocrFallback].filter(Boolean).join("；");
  const details = [
    `${method}，${conversionStatusText(task, { methodShown: true })}`,
    duration, conversionTaskOcrText(task).join("，"), activity?.step, idle,
    [problem, followUpText].filter(Boolean).join("，")
  ].filter(Boolean).join("\n");
  // Ordinary follow-up checks belong to a completed document and are often optional, so keep them
  // calm rather than flagging them as warnings.
  const tone = followUp?.service || unfinished?.service || task.status === "failed" || (!unfinished && problem) ? "danger"
    : activity?.stalled || task.status === "draft" || task.status === "interrupted" ? "warning"
    : conversionIsRunning(task) ? "running"
    : task.status === "completed" || task.status === "drafted" ? "success" : "quiet";
  const noteTone = tone === "danger" ? "danger" : "warning";
  return { active, details, followUp, method, note, noteTone, ocrPages, stalled: Boolean(activity?.stalled), statusText, step, time, tone };
}

/** The task list in the right pane, beside the file tree it converts into. */
export function ConversionTasksPanel({ tasks, onOpenTask, onStop, onResume, onDelete, onProofread, onSkipProofread, onCopyInstruction, onDismiss, onError, onBatch }: {
  tasks: ConversionTask[];
  /** Forgets a conversion that did not finish, and the unfinished document it left, as though the original was never converted. */
  onDelete(task: ConversionTask): void;
  /** Stops, continues or decides proofreading for a whole batch. */
  onBatch(batchId: string, action: ConversionBatchAction): void;
  /** Originals in this workspace still to convert, offered while nothing converts. */
  onOpenTask(task: ConversionTask, target: "source" | "result"): void;
  onStop(id: string): void; onResume(id: string): void; onError(message: string): void;
  /** Proofreads a finished first draft against the original, or keeps it as it is. */
  onProofread(id: string): void; onSkipProofread(id: string): void;
  onCopyInstruction(task: ConversionTask): Promise<void>;
  onDismiss(): void;
}) {
  const panel = useRef<HTMLElement>(null);
  const { active, running, waiting, ended } = conversionTaskGroups(tasks);
  const batch = currentConversionBatch(tasks);
  const now = useConversionClock(active.length > 0);
  const [copiedTask, flashCopied] = useCopiedFlag<string>();
  const renderTask = (task: ConversionTask) => {
    const { active: isActive, details, followUp, method, note, noteTone, ocrPages, stalled, statusText, step, time, tone } = conversionTaskInfo(task, now);
    const hasResult = !isActive && conversionOpenTarget(task) === "result";
    const pending = proofreadPending(task);
    const fullName = task.joined?.length ? `${task.source.name}和答案《${task.joined.map(entry => entry.source.name).join("》《")}》` : task.source.name;
    const open = `${hasResult ? "打开转换后的文档" : "查看原稿"}：${fullName}`;
    const hasMeta = isActive ? Boolean(step || time) : Boolean(statusText || time || ocrPages);
    const deletable = conversionDeletable(task);
    const openTask = () => onOpenTask(task, hasResult ? "result" : "source");
    const inlineAction = !isActive && !pending && !(task.agent && task.status !== "draft") && (followUp?.service || task.status !== "completed")
      ? <button type="button" className="conversion-task-retry conversion-task-inline" aria-label={`继续转换：${task.source.name}`} title={task.agent ? "改用 ChalkLee AI 转换" : undefined} onClick={event => { event.stopPropagation(); onResume(task.id); }}>继续</button>
      : null;
    const blockActions = isActive ? null
      : pending ? <>
        <button type="button" className="conversion-task-retry" title="AI 逐页对照原稿找出差异并直接修改" aria-label={`${task.status === "drafted" ? "ChalkLee AI 校对" : "继续校对"}：${task.source.name}`} onClick={() => onProofread(task.id)}>{task.status === "drafted" ? "ChalkLee AI 校对" : "继续校对"}</button>
        <button type="button" className="conversion-task-retry is-quiet" title="直接使用这份初稿，与校对完成后一样" aria-label={`不校对：${task.source.name}`} onClick={() => onSkipProofread(task.id)}>不校对</button>
      </>
      : task.agent && task.status !== "draft" && !hasResult ? <button type="button" className="conversion-task-retry" title="粘贴到任意已连接的外部 AI 应用中发送" aria-label={`交给外部 AI 应用：${task.source.name}`} onClick={() => { onCopyInstruction(task).then(() => flashCopied(task.id), error => onError(String(error))); }}>{copiedTask === task.id ? "已复制" : "交给外部 AI 应用"}</button> : null;
    const showMeta = hasMeta || Boolean(inlineAction);
    return <article key={task.id} className={`conversion-task-row is-${tone}${isActive ? " is-active" : ""}${deletable ? " is-deletable" : ""}`}>
      <button type="button" className="conversion-task-file" title={task.joined?.length ? fullName : undefined} aria-label={open} aria-description={details} onClick={openTask} />
      <div className="conversion-task-body" onClick={openTask}>
        <span className="conversion-task-symbol" aria-hidden="true">{tone === "danger" || tone === "warning" ? <AlertCircle size={15} /> : tone === "running" ? <LoaderCircle size={15} className="ai-import-spinner" /> : task.status === "queued" ? <Clock3 size={15} /> : task.status === "stopped" ? <CirclePause size={15} /> : <Check size={15} />}</span>
        <div className="conversion-task-copy">
          <div className="conversion-task-heading">
            <strong data-overflow-tooltip={fullName}>{task.source.name}{task.joined?.length ? " 和答案" : ""}</strong>
            <span className="conversion-task-method">{method}</span>
          </div>
          {showMeta ? isActive ? (
            <div className="conversion-task-meta is-active-meta">
              {step ? <span className={`conversion-task-step${stalled ? " is-warning" : ""}`} data-overflow-tooltip={step}>{step}</span> : null}
              {time ? <span className="conversion-task-time">{time}</span> : null}
            </div>
          ) : (
            <div className="conversion-task-meta">
              {statusText ? <span className="conversion-task-status">{statusText}</span> : null}
              {time ? <span className="conversion-task-time">{time}</span> : null}
              {ocrPages ? <span className="conversion-task-ocr">{ocrPages}</span> : null}
              {inlineAction}
            </div>
          ) : null}
          {note ? <div className={`conversion-task-note is-${noteTone}`} data-overflow-tooltip={note}>{note}</div> : null}
        </div>
      </div>
      {isActive ? <button type="button" className="conversion-task-stop" title={task.status === "queued" ? "取消等待" : task.phase === "proofread" ? "停止校对" : "停止转换"} aria-label={`${task.status === "queued" ? "取消等待" : task.phase === "proofread" ? "停止校对" : "停止转换"}：${task.source.name}`} disabled={["saving", "stopping"].includes(task.status)} onClick={() => onStop(task.id)}><X size={14} /></button> : null}
      {deletable ? <button type="button" className="conversion-task-delete" title="删除这次转换记录，未转完的文档会移到废纸篓" aria-label={`删除：${task.source.name}`} onClick={() => onDelete(task)}><X size={14} /></button> : null}
      {blockActions ? <div className="conversion-task-actions">{blockActions}</div> : null}
    </article>;
  };
  return <section ref={panel} className="conversion-tasks-panel" aria-label="转换任务" onKeyDown={event => {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    const items = Array.from(panel.current?.querySelectorAll<HTMLElement>('button:not(:disabled), summary') ?? []).filter(item => item.getClientRects().length);
    if (!items.length) return;
    event.preventDefault();
    const index = items.indexOf(document.activeElement as HTMLElement);
    const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : index < 0 ? event.key === "ArrowDown" ? 0 : items.length - 1 : (index + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
    items[next]?.focus();
  }}>
    <header className="question-pane-header">
      <ListTodo size={15} aria-hidden="true" />
      <strong>转换任务</strong>
      {active.length ? <span className="question-pane-count">{active.length}</span> : null}
    </header>
    <SidebarOverlayScrollArea className="conversion-tasks-scroll">
      {batch ? <ConversionBatchCard batch={batch} tasks={tasks} onBatch={action => onBatch(batch.id, action)} /> : null}
      {running.length ? <section className="conversion-tasks-group" aria-label="进行中的转换"><h3>正在转换<span>{running.length}</span></h3>{running.map(renderTask)}</section> : null}
      {waiting.length ? <section className="conversion-tasks-group" aria-label="等待中的转换"><h3>排队等待<span>{waiting.length}</span></h3>{waiting.map(renderTask)}</section> : null}
      {!active.length && !ended.length ? (
        <PanelEmptyNote icon={<ListTodo size={20} />} title="暂无正在转换的任务">
          <p>打开原稿即可转换，<span className="nowrap">也可右键文件夹批量转换</span></p>
        </PanelEmptyNote>
      ) : null}
      {ended.length ? <details className={`conversion-tasks-recent${active.length || batch ? " has-divider" : ""}`} open={!active.length || undefined}><summary>最近结束<span>{ended.length}</span><ChevronDown size={14} className="conversion-tasks-chevron" aria-hidden="true" /></summary>{ended.map(renderTask)}</details> : null}
    </SidebarOverlayScrollArea>
    {ended.length ? <footer><button type="button" title="保留原稿和生成的文档" onClick={onDismiss}>清理已结束记录</button></footer> : null}
  </section>;
}
