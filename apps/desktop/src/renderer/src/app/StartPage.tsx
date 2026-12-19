import { FilePlus2, FolderOpen } from "lucide-react";
import { DatabaseSearch } from "../ui/lucideBackports";
import type { ReactNode } from "react";
import type { WorkspaceFileNode } from "../../../shared/contracts";
import { DocumentFileIcon } from "../ui/DocumentFileIcon";
import { withoutDocumentExtension, formatRelativeOpenedAt } from "./tabs";

type RecentFile = { file: WorkspaceFileNode; openedAt: number };

/** An empty side of the split: what is worth opening next to the document, its originals first. */
export function SplitStartPage({ originals, open, recent, rootPath, canCreate, onOpenOriginal, onOpen, onSearch, onCreate }: {
  originals: readonly WorkspaceFileNode[];
  /** Documents open in the other side's tabs but not shown there. */
  open: readonly WorkspaceFileNode[];
  recent: readonly RecentFile[];
  rootPath: string;
  canCreate: boolean;
  onOpenOriginal(file: WorkspaceFileNode): void;
  onOpen(file: WorkspaceFileNode): void;
  onSearch?(): void;
  onCreate(): void;
}) {
  const group = (title: string, files: readonly { file: WorkspaceFileNode; openedAt?: number }[], onPick: (file: WorkspaceFileNode) => void) => files.length ? (
    <section className="start-page-recent" aria-label={title}>
      <h2>{title}</h2>
      <div className="start-page-recent-list">
        {files.map(({ file, openedAt }) => <FileRow key={file.path} file={file} openedAt={openedAt} rootPath={rootPath} onOpen={onPick} />)}
      </div>
    </section>
  ) : null;
  return (
    <div className="start-page split-start-page">
      <div className="start-page-panel">
        {group("原稿", originals.map(file => ({ file })), onOpenOriginal)}
        <div className="split-start-actions">
          {onSearch ? <button type="button" className="start-page-secondary" onClick={onSearch}><DatabaseSearch size={15} aria-hidden="true" /><span>搜题</span></button> : null}
          <button type="button" className="start-page-secondary" disabled={!canCreate} onClick={onCreate}><FilePlus2 size={15} aria-hidden="true" /><span>新建 ChalkLee</span></button>
        </div>
        {group("已打开", open.map(file => ({ file })), onOpen)}
        {group("最近打开", recent.slice(0, 6), onOpen)}
      </div>
    </div>
  );
}

function FileRow({ file, openedAt, rootPath, onOpen }: { file: WorkspaceFileNode; openedAt?: number; rootPath: string; onOpen(file: WorkspaceFileNode): void }) {
  const displayName = withoutDocumentExtension(file.name);
  const relative = file.path.startsWith(rootPath) ? file.path.slice(rootPath.length + 1) : file.name;
  const folder = relative.replaceAll("\\", "/").split("/").slice(0, -1).join(" / ");
  return (
    <button type="button" onClick={() => onOpen(file)}>
      <span className="start-page-recent-icon"><DocumentFileIcon kind={file.extension} size={18} /></span>
      <span className="start-page-recent-copy">
        <strong data-overflow-tooltip={displayName}>{displayName}</strong>
        {folder ? <small>{folder}</small> : null}
      </span>
      {openedAt ? <time dateTime={new Date(openedAt).toISOString()}>{formatRelativeOpenedAt(openedAt)}</time> : null}
    </button>
  );
}

/** The document area with nothing open, shared by the window's first view and a "+" tab: the ways to start, then the documents opened lately. */
export function StartPage({ overview, recent, rootPath, hasWorkspace, loading = false, error = null, canCreate, onCreate, onOpen, onSearch, onOpenWorkspace, onConnectRemote }: {
  overview: ReactNode;
  recent: RecentFile[];
  rootPath: string;
  hasWorkspace: boolean;
  loading?: boolean;
  error?: string | null;
  canCreate: boolean;
  onCreate(): void;
  onOpen(file: WorkspaceFileNode): void;
  onSearch(): void;
  onOpenWorkspace(): void;
  /** Without a workspace on this computer: another computer's ChalkLee can be opened instead. */
  onConnectRemote?(): void;
}) {
  const modifier = window.chalkLee.platform === "darwin" ? "⌘" : "Ctrl+";
  const shownRecent = hasWorkspace ? recent.slice(0, 6) : [];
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
          {hasWorkspace ? <button type="button" className="start-page-secondary" onClick={onSearch}><DatabaseSearch size={16} aria-hidden="true" /><span>搜题</span></button> : null}
          {!hasWorkspace && onConnectRemote ? <button type="button" className="start-page-secondary" onClick={onConnectRemote}>连接到其他电脑</button> : null}
          {error ? <p className="start-page-error" role="alert">{error}</p> : null}
          {shownRecent.length ? (
            <section className="start-page-recent" aria-labelledby="start-page-recent-heading">
              <h2 id="start-page-recent-heading">最近打开</h2>
              <div className="start-page-recent-list">
                {shownRecent.map(({ file, openedAt }) => <FileRow key={file.path} file={file} openedAt={openedAt} rootPath={rootPath} onOpen={onOpen} />)}
              </div>
            </section>
          ) : null}
        </>}
      </div>
    </div>
  );
}
