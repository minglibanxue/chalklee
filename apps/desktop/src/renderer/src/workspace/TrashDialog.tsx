import { Archive, ChevronDown, CircleCheck, TriangleAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import type { WorkspaceDirectoryNode, WorkspaceFileNode, WorkspaceNode } from "../../../shared/contracts";
import { isQuestionCollectionPath, type ArchivePreview, type ArchiveItem } from "../../../shared/questionBank/search";
import { sameWorkspaceDirectory, workspacePathContains } from "../../../shared/workspace/paths";
import { ImportDialog } from "../conversion/SingleImport";

const holdsChalkLee = (node: WorkspaceNode): boolean => node.kind === "file" ? node.extension === "chalklee" : node.children.some(holdsChalkLee);
const countHiddenOriginals = (node: WorkspaceNode): number => node.kind === "file"
  ? (node.convertedTo?.length ? 1 : 0)
  : node.children.reduce((sum, child) => sum + countHiddenOriginals(child), 0);
/** How long the dialog waits for the count before it shows: long enough that its box rarely appears under the pointer. */
const COUNT_WAIT_MS = 400;

/**
 * Confirms moving tree entries to the trash: names what will go (including folder contents and any originals hidden
 * inside), says what happens to linked originals kept beside deleted ChalkLee files, and offers to keep the
 * questions only they hold before they leave the library.
 */
export function TrashDialog({ root, entries, onConfirm, onClose }: {
  root: WorkspaceDirectoryNode;
  entries: readonly WorkspaceNode[];
  onConfirm(keepQuestions: boolean, preview?: ArchivePreview, selected?: ArchiveItem[]): void;
  onClose(): void;
}) {
  const documents = entries.some(holdsChalkLee) && Boolean(window.chalkLee.countOrphanQuestions);
  // undefined while counting; null when there is nothing to report or no way to count.
  const [orphans, setOrphans] = useState<ArchivePreview | null | undefined>(documents ? undefined : null);
  const [details, setDetails] = useState(false);
  const [omitted, setOmitted] = useState<Set<number>>(new Set());
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!documents) return;
    let live = true;
    // Once shown, the dialog does not change under the pointer: a count arriving late is not used.
    const settle = (value: ArchivePreview) => { if (live) setOrphans(current => current === undefined ? value : current); };
    const isArchive = (entry: WorkspaceNode) => isQuestionCollectionPath(entry.path.slice(root.path.length + 1));
    const pending: ArchivePreview = { ready: false, count: 0, total: 0,
      archiveOnly: entries.every(isArchive), mixed: entries.some(isArchive) && !entries.every(isArchive) };
    const late = window.setTimeout(() => settle(pending), COUNT_WAIT_MS);
    window.chalkLee.countOrphanQuestions!(entries.map(entry => entry.path)).then(settle, () => settle({ ...pending, unavailable: true }));
    return () => { live = false; window.clearTimeout(late); };
  }, [retry]);
  if (orphans === undefined) return null;
  const total = orphans ? Math.max(orphans.total ?? orphans.count, orphans.count) : 0;
  const offer = Boolean(orphans && !orphans.mixed && !orphans.archiveOnly && !orphans.unavailable && (orphans.count > 0 || !orphans.ready));
  const items = orphans?.items ?? [];
  const keepCount = (orphans?.count ?? 0) - omitted.size;
  const different = items.filter(item => item.different).length;
  const canKeep = offer && (!orphans?.ready || keepCount > 0);
  const showQuestions = Boolean(orphans && (!orphans.ready || orphans.mixed || total > 0));
  const mac = window.chalkLee.platform === "darwin";
  const trash = mac ? "废纸篓" : "回收站";
  const restore = mac ? "可随时放回原处" : "可随时还原";
  const inTrash = (targetPath: string) => entries.some(entry => workspacePathContains(entry.path, targetPath));
  const results = entries.filter((entry): entry is WorkspaceFileNode => entry.kind === "file" && entry.extension === "chalklee");
  const originals: WorkspaceFileNode[] = [];
  const visit = (nodes: WorkspaceDirectoryNode["children"]) => {
    for (const node of nodes) {
      if (node.kind === "directory") visit(node.children);
      else if (!inTrash(node.path) && results.some(file => sameWorkspaceDirectory(node.path, file.path) && node.convertedTo?.includes(file.path))) originals.push(node);
    }
  };
  visit(root.children);
  const folders = entries.filter((entry): entry is WorkspaceDirectoryNode => entry.kind === "directory");
  const hasNonEmptyFolder = folders.some(folder => folder.children.length > 0);
  const hiddenOriginals = folders.reduce((sum, folder) => sum + countHiddenOriginals(folder), 0);

  const single = entries.length === 1 ? entries[0] : null;
  const subject = !single ? ` ${entries.length} 项` : single.kind === "directory" ? "文件夹" : single.extension === "chalklee" ? "文档" : "文件";
  const listed = single ? [single] : entries.length <= 3 ? entries : entries.slice(0, 2);
  const listedNames = listed.map(entry => `《${entry.name}》`).join("");
  const scope = !single ? `这 ${entries.length} 项` : single.kind === "directory" ? "这个文件夹" : "这份文档";
  const keepLabel = orphans?.ready ? "归档 " + keepCount + " 题并删除" : "先归档再删除";
  const hasNotes = originals.length > 0 || hiddenOriginals > 0;

  return createPortal(<ImportDialog
    title={`将${orphans?.archiveOnly ? "归档" : ""}${subject}移到${trash}？`}
    className="chalklee-trash-dialog"
    initialFocus="footer button:first-child"
    onClose={onClose}
  >
    <p className="chalklee-trash-summary">
      <strong>{listedNames}</strong>
      {single
        ? (single.kind === "directory" && single.children.length ? "及其中的全部内容" : "")
        : `${entries.length > 3 ? `等 ${entries.length} 项` : ""}${hasNonEmptyFolder ? "（含文件夹中的全部内容）" : ""}`}
      将移到电脑{trash}，{restore}。
    </p>
    {hasNotes ? <div className="chalklee-trash-originals" aria-label="关联原稿">
      {originals.map(original => <p key={original.path}>原稿<strong>《{original.name}》</strong>保留不动，{original.convertedTo!.every(result => inTrash(result) || !sameWorkspaceDirectory(original.path, result))
        ? "移走后会重新显示在目录中。"
        : "目录中仍有其他转换结果。"}</p>)}
      {hiddenOriginals > 0 ? <p>{single ? "文件夹内" : "所选文件夹内"}还有 {hiddenOriginals} 份未显示的原稿，会一并移到{trash}。</p> : null}
    </div> : null}
    {showQuestions && orphans ? <div className="chalklee-trash-questions">
      {orphans.mixed ? <p className="chalklee-trash-questions-summary">所选项目中包含归档和普通文档。请分开处理，以免一起删掉保留的题目。</p>
        : !orphans.ready ? <>
          <p className="chalklee-trash-questions-summary">{orphans.unavailable ? "有文档暂时无法读取，不能确认哪些题会受影响。" : "题库正在整理，暂时无法确认哪些题会受影响。"}</p>
          <p className="trash-risk">直接删除可能会丢失只在这里的题目。</p>
          <button type="button" className="trash-details" onClick={() => { setOrphans(undefined); setRetry(value => value + 1); }}>重新检查</button>
        </> : orphans.count === 0 ?
          <p className="trash-impact"><CircleCheck size={15} />{total} 道题在其他文档中都有留存，删除后仍能搜到。</p>
        : <>
          <div className="trash-impact"><Archive size={15} /><strong>{scope}共 {total} 道题</strong></div>
          {total > orphans.count && <p className="chalklee-trash-questions-summary">{total - orphans.count} 道题在其他文档中也有。</p>}
          <p className="chalklee-trash-questions-summary"><strong>{orphans.count} 道题</strong>{different ? "的完整内容只保存在这里。" : "只保存在这里。"}</p>
          {different > 0 && <p className="chalklee-trash-questions-summary">其中 {different} 道在别处有相同题面，但答案、解析或属性有差异。</p>}
          <p className="trash-risk"><TriangleAlert size={14}/>{omitted.size ? "未勾选的 " + omitted.size + " 道题不会归档。" :
            different ? "直接删除将丢失这些题的独有内容。" : "直接删除后，这 " + orphans.count + " 道题将无法搜到。"}</p>
          {items.length > 0 && offer && <>
            <button type="button" className="trash-details" aria-expanded={details} onClick={() => setDetails(!details)}>
              {details ? "收起题目" : "查看这 " + items.length + " 道题"}<ChevronDown size={13}/>
            </button>
            {details && <div className="trash-questions-list">
              {items.map((item, i) => <label key={i} title={item.stem}>
                <input type="checkbox" checked={!omitted.has(i)} onChange={() => setOmitted(previous => {
                  const next = new Set(previous);
                  if (!next.delete(i)) next.add(i);
                  return next;
                })}/>
                <span><small>{!single || folders.length ? item.documentTitle + "　" : ""}第 {item.number || "—"} 题{item.different ? "　另有不同版本" : ""}</small>
                  {item.stem || "图片或公式题"}</span>
              </label>)}
            </div>}
          </>}
        </>}
    </div> : null}
    <footer>
      <button type="button" onClick={onClose}>取消</button>
      {!orphans?.mixed && <button type="button" className={canKeep ? "trash-direct" : "danger"} onClick={() => onConfirm(false, orphans ?? undefined)}>
        {offer || orphans?.unavailable ? "直接删除" : "移到" + trash}
      </button>}
      {canKeep && <button type="button" className="primary" onClick={() =>
        onConfirm(true, orphans ?? undefined, omitted.size ? items.filter((_, i) => !omitted.has(i)) : undefined)}>{keepLabel}</button>}
    </footer>
  </ImportDialog>, document.body);
}
