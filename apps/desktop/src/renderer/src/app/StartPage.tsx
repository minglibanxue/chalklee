import { Check, FilePlus2, FolderOpen, Sparkles } from "lucide-react";
import type { ReactNode } from "react";
import type { WorkspaceFileNode } from "../../../shared/contracts";
import { namingService } from "../../../shared/settings/aiProviders";
import { DocumentFileIcon } from "../ui/DocumentFileIcon";
import { withoutDocumentExtension, formatRelativeOpenedAt } from "./tabs";

type RecentFile = { file: WorkspaceFileNode; openedAt: number };

/**
 * Until the folder holds a ChalkLee, the start page lists the three steps to the first one: open the folder,
 * set up AI, convert an original. Each shows its button while it is the next to do.
 */
export interface StartSteps {
  /** The model converting will use, by friendly name; null while it is being read. */
  ai: { ready: boolean; unpaid?: boolean; name?: string } | null;
  /** Originals in the folder not converted yet, the latest first. */
  originals: WorkspaceFileNode[];
  /** An original being converted now, by name. */
  converting?: string;
  onSetUpAi(): void;
  onConvert(file: WorkspaceFileNode): void;
}

/** The document area with nothing open, shared by the window's first view and a "+" tab: the ways to start, then the documents opened lately. */
export function StartPage({ overview, recent, rootPath, hasWorkspace, loading = false, error = null, canCreate, steps, onCreate, onOpen, onOpenWorkspace }: {
  overview: ReactNode;
  recent: RecentFile[];
  rootPath: string;
  hasWorkspace: boolean;
  loading?: boolean;
  error?: string | null;
  canCreate: boolean;
  steps?: StartSteps;
  onCreate(): void;
  onOpen(file: WorkspaceFileNode): void;
  onOpenWorkspace(): void;
}) {
  const modifier = window.chalkLee.platform === "darwin" ? "⌘" : "Ctrl+";
  const shownRecent = hasWorkspace ? recent.slice(0, 6) : [];
  if (steps && !loading) return (
    <div className="start-page">
      <div className="start-page-panel">
        <header className="start-page-header">
          <span className="start-page-mark" aria-hidden="true"><DocumentFileIcon kind="chalklee" size={30} /></span>
          <div className="start-page-heading">
            <h1>开始使用 ChalkLee</h1>
            <p>三步把 PDF、Word 原稿变成能直接修改的文档</p>
          </div>
        </header>
        <StepList hasWorkspace={hasWorkspace} rootPath={rootPath} steps={steps} canCreate={canCreate} onCreate={onCreate} onOpenWorkspace={onOpenWorkspace} />
        {error ? <p className="start-page-error" role="alert">{error}</p> : null}
      </div>
    </div>
  );
  return (
    <div className="start-page" aria-busy={loading || undefined}>
      <div className="start-page-panel">
        <header className="start-page-header">
          <span className="start-page-mark" aria-hidden="true">
            {loading ? <span className="loading-spinner" /> : <DocumentFileIcon kind="chalklee" size={30} />}
          </span>
          <div className="start-page-heading">
            <h1>{loading ? "正在恢复本地工作区…" : hasWorkspace ? "从左侧选择一份文档" : "打开你的教学资料文件夹"}</h1>
            {loading ? null : <p>{hasWorkspace ? shownRecent.length ? "也可以新建 ChalkLee，或继续最近打开的文档" : "也可以新建一份 ChalkLee" : "文件按原有目录显示"}</p>}
          </div>
        </header>
        {loading ? null : <>
          {hasWorkspace ? overview : null}
          {hasWorkspace ? (
            <button type="button" className="start-page-primary" disabled={!canCreate} onClick={onCreate}>
              <FilePlus2 size={16} aria-hidden="true" /><span>新建 ChalkLee</span><kbd>{modifier}N</kbd>
            </button>
          ) : (
            <button type="button" className="start-page-primary" onClick={onOpenWorkspace}>
              <FolderOpen size={16} aria-hidden="true" /><span>打开文件夹</span>
            </button>
          )}
          {error ? <p className="start-page-error" role="alert">{error}</p> : null}
          {shownRecent.length ? (
            <section className="start-page-recent" aria-labelledby="start-page-recent-heading">
              <h2 id="start-page-recent-heading">最近打开</h2>
              <div className="start-page-recent-list">
                {shownRecent.map(({ file, openedAt }) => {
                  const displayName = withoutDocumentExtension(file.name);
                  const relative = file.path.startsWith(rootPath) ? file.path.slice(rootPath.length + 1) : file.name;
                  const folder = relative.replaceAll("\\", "/").split("/").slice(0, -1).join(" / ");
                  return (
                    <button key={file.path} type="button" onClick={() => onOpen(file)}>
                      <span className="start-page-recent-icon"><DocumentFileIcon kind={file.extension} size={18} /></span>
                      <span className="start-page-recent-copy">
                        <strong data-overflow-tooltip={displayName}>{displayName}</strong>
                        {folder ? <small>{folder}</small> : null}
                      </span>
                      <time dateTime={new Date(openedAt).toISOString()}>{formatRelativeOpenedAt(openedAt)}</time>
                    </button>
                  );
                })}
              </div>
            </section>
          ) : null}
        </>}
      </div>
    </div>
  );
}

function StepList({ hasWorkspace, rootPath, steps, canCreate, onCreate, onOpenWorkspace }: {
  hasWorkspace: boolean; rootPath: string; steps: StartSteps; canCreate: boolean; onCreate(): void; onOpenWorkspace(): void;
}) {
  const { ai } = steps;
  const folderName = rootPath.split(/[\\/]/).filter(Boolean).at(-1) ?? "";
  // Only the next step has a button; a later one waits, so there is one thing to do at a time.
  const next = !hasWorkspace ? 1 : !ai ? 0 : !ai.ready ? 2 : 3;
  const step3HasCreate = next === 3 && !steps.converting && !steps.originals.length;
  const aiDescription = ai?.ready
    ? ai.name ? namingService(`使用${ai.name}转换`) : "已接好 AI 大模型"
    : ai?.unpaid
      ? namingService(`已保存${ai.name || "AI"}的 API Key，充值后即可转换`)
      : "转换要用 AI 大模型，跟着提示接上 DeepSeek、千问、Kimi 等";
  const step3Description = steps.converting
    ? `正在转换“${withoutDocumentExtension(steps.converting)}”，转好后在左侧目录打开`
    : next === 3 && !steps.originals.length
      ? "把 PDF、Word 原稿拖到左侧目录，或新建一份 ChalkLee"
      : next === 3
        ? "点击下面任意一份开始转换，转好后可直接改题、排版和导出"
        : "转好后可以直接改题、排版和导出";
  return <>
    <ol className="start-page-steps">
      <Step number={1} title="打开资料文件夹" done={hasWorkspace} current={next === 1}
        description={hasWorkspace ? `已打开“${folderName}”` : "选择存放教学资料的文件夹，文件按原有目录显示，不会被移动"}>
        <button type="button" className="start-page-primary" onClick={onOpenWorkspace}>
          <FolderOpen size={16} aria-hidden="true" /><span>打开文件夹</span>
        </button>
      </Step>
      <Step number={2} title="接上 AI" done={!!ai?.ready} current={next === 2} description={aiDescription}>
        <button type="button" className="start-page-primary" onClick={steps.onSetUpAi}>
          <Sparkles size={16} aria-hidden="true" /><span>{ai?.unpaid ? "去充值并检查" : "接上 AI"}</span>
        </button>
      </Step>
      <Step number={3} title="转换一份原稿" done={false} current={next === 3} description={step3Description} busy={!!steps.converting}>
        {steps.converting ? null : steps.originals.length ? (
          <>
            <div className="start-page-step-files">
              {steps.originals.slice(0, 4).map(file => {
                const displayName = withoutDocumentExtension(file.name);
                const folder = file.path.startsWith(rootPath) ? file.path.slice(rootPath.length + 1).replaceAll("\\", "/").split("/").slice(0, -1).join(" / ") : "";
                return (
                  <button key={file.path} type="button" onClick={() => steps.onConvert(file)}>
                    <span className="start-page-recent-icon"><DocumentFileIcon kind={file.extension} size={18} /></span>
                    <span className="start-page-recent-copy">
                      <strong data-overflow-tooltip={displayName}>{displayName}</strong>
                      {folder ? <small>{folder}</small> : null}
                    </span>
                    <span className="start-page-step-convert">转换</span>
                  </button>
                );
              })}
            </div>
            {steps.originals.length > 4 ? <p className="start-page-step-more">这里列出最近修改的 4 份，也可以在左侧目录选择其他原稿</p> : null}
          </>
        ) : (
          <button type="button" className="start-page-primary" disabled={!canCreate} onClick={onCreate}>
            <FilePlus2 size={16} aria-hidden="true" /><span>新建 ChalkLee</span>
          </button>
        )}
      </Step>
    </ol>
    {hasWorkspace && !step3HasCreate ? (
      <p className="start-page-footnote">
        也可以直接<button type="button" className="start-page-inline-button" disabled={!canCreate} onClick={onCreate}>新建一份 ChalkLee</button>
        {!ai?.ready ? "，或从左侧目录打开原稿交给外部 AI 应用" : null}
      </p>
    ) : null}
  </>;
}

function Step({ number, title, description, done, current, busy = false, children }: {
  number: number; title: string; description: string; done: boolean; current: boolean; busy?: boolean; children: ReactNode;
}) {
  return (
    <li className={`start-page-step${done ? " is-done" : current ? " is-current" : ""}`} aria-current={current ? "step" : undefined}>
      <span className="start-page-step-marker" aria-hidden="true">
        {done ? <Check size={13} strokeWidth={2.5} /> : busy ? <span className="loading-spinner" /> : number}
      </span>
      <div className="start-page-step-copy">
        <strong>{title}</strong>
        <p>{description}</p>
      </div>
      {current ? <div className="start-page-step-action">{children}</div> : null}
    </li>
  );
}
