import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import type { WorkspaceDirectoryNode, WorkspaceFileNode, WorkspaceNode } from "../../../shared/contracts";
import { QUESTION_COLLECTION_FOLDER } from "../../../shared/questionBank/search";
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
 * inside), says what happens to linked originals kept beside deleted ChalkLee files, and offers, ticked, to keep the
 * questions only they hold before they leave the library.
 */
export function TrashDialog({ root, entries, onConfirm, onClose }: {
  root: WorkspaceDirectoryNode;
  entries: readonly WorkspaceNode[];
  onConfirm(keepQuestions: boolean): void;
  onClose(): void;
}) {
  const documents = entries.some(holdsChalkLee) && Boolean(window.chalkLee.countOrphanQuestions);
  // undefined while counting; null when there is nothing to report or no way to count.
  const [orphans, setOrphans] = useState<{ ready: boolean; count: number; total?: number } | null | undefined>(documents ? undefined : null);
  const [keep, setKeep] = useState(true);
  useEffect(() => {
    if (!documents) return;
    let live = true;
    // Once shown, the dialog does not change under the pointer: a count arriving late is not used.
    const settle = (value: { ready: boolean; count: number; total?: number } | null) => { if (live) setOrphans(current => current === undefined ? value : current); };
    const late = window.setTimeout(() => settle({ ready: false, count: 0, total: 0 }), COUNT_WAIT_MS);
    window.chalkLee.countOrphanQuestions!(entries.map(entry => entry.path)).then(settle, () => settle(null));
    return () => { live = false; window.clearTimeout(late); };
  }, []);
  if (orphans === undefined) return null;
  const total = orphans ? Math.max(orphans.total ?? orphans.count, orphans.count) : 0;
  const offer = Boolean(orphans && (orphans.count > 0 || !orphans.ready));
  const showQuestions = offer || Boolean(orphans?.ready && total > 0);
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
  const withTarget = single?.kind === "file" ? "随文档" : "一起";
  const keepLabel = orphans?.ready
    ? `将这 ${orphans.count} 道题存进“${QUESTION_COLLECTION_FOLDER}”文件夹`
    : `将只在${scope}里的题存进“${QUESTION_COLLECTION_FOLDER}”文件夹`;
  const keepNote = orphans?.ready
    ? (keep ? `若不勾选，这 ${orphans.count} 道题会${withTarget}从题库中消失。` : `删除后，这 ${orphans.count} 道题会${withTarget}从题库中消失。`)
    : (keep ? `若不勾选，这些题会${withTarget}从题库中消失。` : `删除后，只在这里的题会${withTarget}从题库中消失。`);
  const hasNotes = originals.length > 0 || hiddenOriginals > 0;

  return createPortal(<ImportDialog
    title={`将${subject}移到${trash}？`}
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
      <p className="chalklee-trash-questions-summary">
        {!orphans.ready ? "题库还在整理，暂无法确认其中有多少道题在其他文档里没有。"
          : orphans.count === 0 ? <>{scope}共有 <strong>{total}</strong> 道题，其他文档里都有留存，删除后题库不会少题。</>
          : total > orphans.count ? <>{scope}共有 <strong>{total}</strong> 道题，其中 <strong>{orphans.count}</strong> 道在其他文档里没有。</>
          : <>{scope}共有 <strong>{orphans.count}</strong> 道题，其他文档里都没有。</>}
      </p>
      {offer ? <label className="chalklee-trash-keep">
        <input type="checkbox" checked={keep} onChange={event => setKeep(event.currentTarget.checked)} />
        <span className="chalklee-trash-keep-body">
          <span>{keepLabel}</span>
          <small className={keep ? undefined : "is-warn"}>{keepNote}</small>
        </span>
      </label> : null}
    </div> : null}
    <footer>
      <button type="button" onClick={onClose}>取消</button>
      <button type="button" className="danger" onClick={() => onConfirm(offer && keep)}>移到{trash}</button>
    </footer>
  </ImportDialog>, document.body);
}
