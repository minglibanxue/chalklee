import { isConvertibleKind, isMarkdownKind, isOriginalKind } from "../../../shared/document/kinds";
import { useState } from "react";
import { createPortal } from "react-dom";
import type { WorkspaceDirectoryNode, WorkspaceFileNode, WorkspaceNode } from "../../../shared/contracts";
import { conversionIsActive, type ConversionTask } from "../../../shared/conversion/tasks";
import { MAX_CONVERSION_BYTES } from "../../../shared/conversion/parts";
import { ImportDialog } from "./SingleImport";
import { findWorkspaceNode } from "../workspace/breadcrumbs";
import { conversionItems, type ConversionItem } from "../../../shared/conversion/answerConversions";

/** The files the answers converted in a running conversion are read from count as converting too. */
export const convertingPaths = (tasks: readonly ConversionTask[]) => new Set(tasks.filter(conversionIsActive).flatMap(task => [task.source.path, ...(task.joined ?? []).map(entry => entry.source.path)]));
const filesOf = (node: WorkspaceNode): WorkspaceFileNode[] => node.kind === "file" ? [node] : node.children.flatMap(filesOf);

/**
 * What a right-click can convert: originals in the folder (or the file itself) that have no ChalkLee yet and are not converting.
 * A folder leaves out originals marked as not needing conversion; a file chosen on its own is converted as asked.
 */
export interface ConversionTargets { start: WorkspaceFileNode[]; converted: number; running: number; notNeeded: number; oversized: number }

export function conversionTargets(node: WorkspaceNode, tasks: readonly ConversionTask[]): ConversionTargets {
  const originals = (item: WorkspaceNode): WorkspaceFileNode[] => item.kind === "file"
    ? (node.kind === "file" ? isConvertibleKind : isOriginalKind)(item.extension) ? [item] : []
    : item.children.flatMap(originals);
  return sortTargets(originals(node), tasks, node.kind === "directory");
}

/** What is still to convert among these files; a batch leaves out what the teacher keeps unconverted. */
function sortTargets(files: readonly WorkspaceFileNode[], tasks: readonly ConversionTask[], batch: boolean): ConversionTargets {
  const active = convertingPaths(tasks);
  const targets: ConversionTargets = { start: [], converted: 0, running: 0, notNeeded: 0, oversized: 0 };
  for (const file of files) {
    if (active.has(file.path)) targets.running++;
    else if (file.noConversion && batch) targets.notNeeded++;
    // An original edited after conversion is reconverted from its banner, not swept into a batch. A note edited after
    // its conversion converts to a new ChalkLee, as from its toolbar; only its present text counts as converted.
    else if (file.convertedTo?.length || file.earlierConversions?.length || file.partConversion || batch && file.markdownConversions?.some(entry => !entry.edited)) targets.converted++;
    else if (file.extension === "pdf" && file.size > MAX_CONVERSION_BYTES) targets.oversized++;
    else targets.start.push(file);
  }
  return targets;
}

/**
 * What several entries picked in the tree convert, counted as a folder is: the originals inside the picked folders, and
 * each picked original or Markdown note. A note is converted only when picked itself, never swept in with its folder,
 * which holds the teacher's notes as well as papers; a skill is a way of working, not a paper.
 */
export function selectedConversionTargets(root: WorkspaceDirectoryNode, paths: readonly string[], tasks: readonly ConversionTask[]): ConversionTargets | null {
  const files = new Map<string, WorkspaceFileNode>();
  for (const entry of paths) {
    const node = findWorkspaceNode(root, entry);
    const found = !node ? [] : node.kind === "directory" ? filesOf(node).filter(file => isOriginalKind(file.extension))
      : isConvertibleKind(node.extension) && !node.skill ? [node] : [];
    for (const file of found) files.set(file.path, file);
  }
  const targets = sortTargets([...files.values()], tasks, true);
  return targets.start.length ? targets : null;
}

/** What a drop of files and folders brought in that can still be converted; null once none is left. */
export function importedConversionTargets(root: WorkspaceDirectoryNode, paths: readonly string[], tasks: readonly ConversionTask[]): ConversionTargets | null {
  const targets: ConversionTargets = { start: [], converted: 0, running: 0, notNeeded: 0, oversized: 0 };
  for (const entry of paths) {
    const node = findWorkspaceNode(root, entry);
    if (!node || node.kind === "file" && !isOriginalKind(node.extension)) continue;
    const found = conversionTargets(node, tasks);
    targets.start.push(...found.start); targets.converted += found.converted; targets.running += found.running; targets.notNeeded += found.notNeeded;
    targets.oversized += found.oversized;
  }
  return targets.start.length ? targets : null;
}

/** Several conversions spend the teacher's model quota and time, so they are confirmed once, with the originals to pick. */
export function BatchConversionDialog({ root, targets, converting, model, caution, onConfirm, onClose }: {
  root: WorkspaceDirectoryNode; targets: ConversionTargets; converting?: ReadonlySet<string>; model?: string;
  /** What to know before converting with that model, where it is slow or its allowance small. */
  caution?: string;
  onConfirm(items: ConversionItem[]): Promise<void>; onClose(): void;
}) {
  const [busy, setBusy] = useState(false);
  const [skipped, setSkipped] = useState<ReadonlySet<string>>(new Set());
  // A paper and its answer file are one conversion, into one ChalkLee.
  const [items] = useState(() => conversionItems(targets.start, filesOf(root), converting));
  const chosen = items.filter(item => !skipped.has(item.file.path));
  // Counted by original, as the menu that opened it: a paper with its answers is two.
  const count = (list: readonly ConversionItem[]) => list.reduce((sum, item) => sum + 1 + (item.joined?.length ?? 0), 0);
  const groups = new Map<string, ConversionItem[]>();
  for (const item of items) {
    const folder = item.file.path.slice(root.path.length + 1).split(/[\\/]/).slice(0, -1).join("/");
    groups.set(folder, [...(groups.get(folder) ?? []), item]);
  }
  const toggle = (paths: string[], on: boolean) => setSkipped(current => {
    const next = new Set(current);
    for (const item of paths) if (on) next.delete(item); else next.add(item);
    return next;
  });
  const left = [targets.converted ? `${targets.converted} 份已有转换结果` : "", targets.running ? `${targets.running} 份正在转换` : "",
    targets.notNeeded ? `${targets.notNeeded} 份不需要转换` : "", targets.oversized ? `${targets.oversized} 份超过 100 MB 需先拆分` : ""].filter(Boolean);
  const all = chosen.length === items.length;
  // Markdown is no original, so a batch picking notes names them as what they are.
  const notes = items.some(item => isMarkdownKind(item.file.extension)), originals = items.some(item => !isMarkdownKind(item.file.extension));
  const what = notes ? "文档" : "原稿", kept = notes && originals ? "原稿和 Markdown" : notes ? "Markdown" : "原稿";
  // Opened from the sidebar, whose layout would clip a fixed overlay; the dialog belongs to the whole window.
  return createPortal(<ImportDialog title={`转换 ${count(items)} 份${notes ? "" : "原稿"}为 ChalkLee`} onClose={onClose}>
    <p>选好要转换的{what}，ChalkLee AI 会在后台逐份转换{left.length ? `；${left.join("、")}，不再列出` : ""}。{kept}保持不变。</p>
    <div className="conversion-batch-picker" role="group" aria-label={`要转换的${what}`}>
      <label className="conversion-batch-all"><input type="checkbox" checked={all} ref={input => { if (input) input.indeterminate = !all && chosen.length > 0; }}
        onChange={event => toggle(items.map(item => item.file.path), event.currentTarget.checked)} /><span>全选</span><small>已选 {count(chosen)} / {count(items)} 份</small></label>
      {[...groups].map(([folder, entries]) => <section key={folder}>
        {groups.size > 1 || folder ? <h4>{folder ? `${folder}/` : "根目录"}</h4> : null}
        {entries.map(({ file, joined }) => <label key={file.path} className={joined ? "conversion-batch-pair" : undefined}>
          <input type="checkbox" checked={!skipped.has(file.path)} onChange={event => toggle([file.path], event.currentTarget.checked)} />
          <span>{file.name}{joined ? <small>和答案《{joined.map(item => item.name).join("》《")}》合成一份</small> : null}</span>
        </label>)}
      </section>)}
    </div>
    <ul className="conversion-batch-notes">
      <li>使用{model ? `「${model}」` : "当前所选模型"}转换。一次转换多份会消耗较多 tokens（模型额度），份数和页数越多用量越大，可以先挑几份试试。</li>
      {caution ? <li>{caution}。</li> : null}
      <li>同时转换 2 份，其余排队；可以继续编辑其他文档，也可以关闭转换任务。</li>
      <li>转换任务中可随时“全部停止”，已整理的部分会保存，之后“继续”接着转换，不从头开始。</li>
      <li>每份转换完成后可在转换任务中逐份打开查看，不自动打开。</li>
    </ul>
    <footer>
      <button type="button" onClick={onClose}>取消</button>
      <button type="button" className="primary" disabled={busy || !chosen.length} onClick={() => { setBusy(true); void onConfirm(chosen).finally(() => setBusy(false)); }}>开始转换 {count(chosen)} 份</button>
    </footer>
  </ImportDialog>, document.body);
}
