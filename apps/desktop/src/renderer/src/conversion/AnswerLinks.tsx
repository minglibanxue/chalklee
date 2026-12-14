import { useRef, useState, type DragEvent } from "react";
import { createPortal } from "react-dom";
import { FilePlus2, Paperclip, X } from "lucide-react";
import type { WorkspaceFileNode } from "../../../shared/contracts";
import type { ConversionItem } from "../../../shared/conversion/answerConversions";
import { canLinkAnswers, folderOf, isAnswerFileName } from "../../../shared/conversion/answerFiles";
import { AppSelect } from "../ui/AppSelect";
import { DocumentFileIcon } from "../ui/DocumentFileIcon";
import { readWorkspaceFileDrag, WORKSPACE_FILE_DRAG_TYPE } from "../workspace/drag";
import { ImportDialog } from "./SingleImport";

export interface AnswerSelection {
  paper: WorkspaceFileNode;
  paths: string[];
  /** When merging a tree selection, ask which original is the paper before starting. */
  selected?: WorkspaceFileNode[];
}

export function selectedPaper(files: WorkspaceFileNode[]): AnswerSelection {
  const candidates = files.filter(file => !isAnswerFileName(file.name));
  const paper = files.find(file => file.answerPaths?.length) ?? candidates.find(file => /试卷|试题|原卷|学生版|周测|月考/.test(file.name)) ?? candidates[0] ?? files[0];
  return { paper, paths: files.filter(file => file !== paper).map(file => file.path), selected: files };
}

const localPaths = (files: FileList) => Array.from(files, file => window.chalkLee.pathForFile(file)).filter(Boolean);
function drop(event: DragEvent) {
  event.stopPropagation(); event.preventDefault();
  return event.dataTransfer.types.includes(WORKSPACE_FILE_DRAG_TYPE)
    ? readWorkspaceFileDrag(event.dataTransfer).map(file => file.path) : localPaths(event.dataTransfer.files);
}
function dragOver(event: DragEvent) {
  if (!event.dataTransfer.types.some(type => type === WORKSPACE_FILE_DRAG_TYPE || type === "Files")) return;
  event.stopPropagation(); event.preventDefault(); event.dataTransfer.dropEffect = "copy";
}

export function AnswerLinkButton({ item, disabled, onOpen }: {
  item: ConversionItem; disabled: boolean; onOpen(selection: AnswerSelection): void;
}) {
  const paths = item.joined?.map(file => file.path) ?? [];
  const open = (extra: string[]) => onOpen({ paper: item.file, paths: [...new Set([...paths, ...extra.filter(path => path !== item.file.path)])] });
  return <button type="button" className="is-quiet answer-link-button" disabled={disabled} aria-haspopup="dialog"
    title={item.joined ? [item.file.name, ...item.joined.map(file => file.name)].join("\n") : "选择或拖入答案和解析文件"}
    onClick={() => open([])} onDragOver={dragOver} onDrop={event => { if (!disabled) open(drop(event)); }}>
    <Paperclip size={14} />{paths.length ? `答案和解析（${paths.length}）` : "关联答案和解析"}
  </button>;
}

const nameOf = (path: string) => path.split(/[\\/]/).pop()!;

export function AnswerLinkDialog({ selection, files, busy, onSave, onClose }: {
  selection: AnswerSelection; files: readonly WorkspaceFileNode[]; busy: ReadonlySet<string>;
  onSave(paper: WorkspaceFileNode, paths: string[], convert: boolean): Promise<void>; onClose(): void;
}) {
  const { selected } = selection;
  const [paper, setPaper] = useState(selection.paper);
  const [paths, setPaths] = useState(selection.paths);
  const [search, setSearch] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const picker = useRef<HTMLInputElement>(null);
  const folder = folderOf(paper);
  const available = selected ? [] : files.filter(file => file.path !== paper.path && folderOf(file) === folder && canLinkAnswers(file)
    && !paths.includes(file.path) && !file.partConversion && !file.convertedTo?.length && !file.earlierConversions?.length && !file.noConversion && !busy.has(file.path));
  const choices = available.filter(file => file.name.toLowerCase().includes(search.trim().toLowerCase()));
  const external = paths.some(path => folderOf({ path }) !== folder);
  const reassigned = files.filter(file => file.path !== paper.path && folderOf(file) === folder && file.answerPaths?.length &&
    (paths.includes(file.path) || file.answerPaths.some(path => path === paper.path || paths.includes(path))));
  const add = (incoming: string[]) => {
    if (saving) return;
    setPaths(current => [...new Set([...current, ...incoming.filter(path => path !== paper.path)])]);
    setError(""); setSearch("");
  };
  const save = async () => {
    setSaving(true); setError("");
    try { await onSave(paper, paths, !!selected); }
    catch (cause) { setError((cause instanceof Error ? cause.message : "未能保存关联，请重试。").replace(/^Error invoking remote method '[^']+': (?:Error: )?/, "")); }
    finally { setSaving(false); }
  };
  const unavailable = files.find(file => paths.includes(file.path) && folderOf(file) === folder && (file.partConversion || file.noConversion));
  const invalid = unavailable ? `《${unavailable.name}》已分批转换或标为不需要转换，请另选文件。` : paths.some(path => !/\.(pdf|docx?)$/i.test(path)) ? "请选择 PDF 或 Word 原稿。"
    : busy.has(paper.path) || paths.some(path => busy.has(path)) ? "有原稿正在转换，请完成后再关联。" : "";
  return createPortal(<ImportDialog className="answer-links" title={selected ? "合成一份转换" : "关联答案和解析"} onClose={() => { if (!saving) onClose(); }}>
    <div className="answer-links-paper"><span>试卷</span>
      {selected ? <AppSelect label="试卷" value={paper.path} disabled={saving} options={selected.map(file => ({ label: file.name, value: file.path }))}
        onChange={path => { setPaper(selected.find(file => file.path === path)!); setPaths(selected.filter(file => file.path !== path).map(file => file.path)); }} />
        : <strong title={paper.name}>{paper.name}</strong>}
    </div>
    <div className="answer-links-drop" onDragOver={selected ? undefined : dragOver} onDrop={selected ? undefined : event => add(drop(event))}>
      <div className="answer-links-label">答案和解析{!selected ? <button type="button" disabled={saving} onClick={() => picker.current?.click()}><FilePlus2 size={14} />从电脑添加</button> : null}</div>
      <input hidden ref={picker} type="file" multiple accept=".pdf,.doc,.docx" onChange={event => {
        if (event.target.files) add(localPaths(event.target.files));
        event.target.value = "";
      }} />
      <div className="answer-links-list">
        {paths.map(path => <div className="answer-links-row" key={path}>
          <DocumentFileIcon kind={/\.pdf$/i.test(path) ? "pdf" : /\.docx$/i.test(path) ? "docx" : "doc"} size={17} />
          <span title={path}>{nameOf(path)}</span>
          {!selected ? <button type="button" aria-label={`解除与《${nameOf(path)}》的关联`} title="解除关联" disabled={saving}
            onClick={() => { setPaths(paths.filter(item => item !== path)); setError(""); }}><X size={14} /></button> : null}
        </div>)}
        {!paths.length ? <div className="answer-links-empty">拖入 PDF 或 Word 文件</div> : null}
      </div>
      {!selected && (available.length || search) ? <>
        <div className="answer-links-label">同一文件夹</div>
        {available.length > 6 || search ? <input aria-label="搜索文件" placeholder="搜索文件" value={search} onChange={event => setSearch(event.target.value)} /> : null}
        <div className="answer-links-list">{search && !choices.length ? <small>没有找到文件</small> : null}{choices.map(file => <button className="answer-links-row" type="button" key={file.path} title={file.name} disabled={saving} onClick={() => add([file.path])}>
          <DocumentFileIcon kind={file.extension} size={17} /><span>{file.name}</span><span>关联</span>
        </button>)}</div>
      </> : null}
    </div>
    {reassigned.length ? <p>这些文件会解除与《{reassigned.map(file => file.name).join("》《")}》的原有关联。</p> : null}
    {external ? <p>其他文件夹中的原稿会复制到试卷旁边，原文件保留。</p> : null}
    {invalid || error ? <p role="alert">{invalid || error}</p> : null}
    <footer><button type="button" disabled={saving} onClick={onClose}>取消</button>
      <button type="button" className="primary" disabled={saving || !!invalid} onClick={() => void save()}>{selected ? "开始转换" : "确定"}</button></footer>
  </ImportDialog>, document.body);
}
