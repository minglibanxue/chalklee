import { ChevronDown, ChevronRight, GripVertical, ScissorsLineDashed, X } from "lucide-react";
import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { PDFDocumentProxy } from "pdfjs-dist";
import type { ChalkLeeDocument } from "@chalklee/format";
import type { WorkspaceDirectoryNode, WorkspaceFileNode, WorkspaceSplitPart } from "../../../shared/contracts";
import { mergedName, mergeOrder } from "../../../shared/document/combine";
import { blockDepths, splitBlocks, splitParts, splitPresets, suggestedSplit, type SplitBlock } from "../../../shared/document/splitPlan";
import { ImportDialog } from "../conversion/SingleImport";
import { DocumentFileIcon } from "../ui/DocumentFileIcon";
import { PDF_DECODERS } from "../viewers/pdfDecoders";
import { paperStarts, pageTitle, pdfParts, type PdfTextPiece } from "./pdfSplitPlan";

/** PDF.js loads with the first PDF split, not with the tree. */
async function openPdf(data: ArrayBuffer): Promise<PDFDocumentProxy> {
  const [{ getDocument, GlobalWorkerOptions }, worker] = await Promise.all([import("pdfjs-dist"), import("pdfjs-dist/build/pdf.worker.min.mjs?url")]);
  GlobalWorkerOptions.workerSrc ||= worker.default;
  return getDocument({ data: new Uint8Array(data), ...PDF_DECODERS }).promise;
}

const stemOf = (name: string) => name.replace(/\.[^.]+$/, "");
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, "");
const folderOf = (root: WorkspaceDirectoryNode, file: WorkspaceFileNode) => file.path.slice(root.path.length + 1).split(/[\\/]/).slice(0, -1).join("/");

/** A name typed for a new file, with the extension it will get shown after it. */
function NameField({ value, extension, label, onChange, autoFocus }: { value: string; extension: string; label: string; onChange(value: string): void; autoFocus?: boolean }) {
  return <span className="combine-name">
    <input value={value} aria-label={label} spellCheck={false} autoFocus={autoFocus} onFocus={event => event.currentTarget.select()} onChange={event => onChange(event.currentTarget.value)} />
    <small>.{extension}</small>
  </span>;
}

function Footer({ summary, busy, disabled, action, busyAction, error, onClose, onConfirm }: {
  summary?: ReactNode; busy: boolean; disabled: boolean; action: string; busyAction: string; error: string; onClose(): void; onConfirm(): void;
}) {
  return <>
    {error ? <p className="combine-error" role="alert">{error}</p> : null}
    <footer className="combine-footer">
      <span>{summary}</span>
      <button type="button" onClick={onClose}>取消</button>
      <button type="button" className="primary" disabled={disabled || busy} onClick={onConfirm}>{busy ? busyAction : action}</button>
    </footer>
  </>;
}

/** Runs the confirmed action, keeping the dialog open with the reason when it fails. */
function useConfirm(action: () => Promise<void>) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const run = () => {
    if (busy) return;
    setBusy(true); setError("");
    void action().catch(failure => { setError(errorText(failure)); setBusy(false); });
  };
  return { busy, error, run };
}

/**
 * Several PDFs, or several ChalkLee, as one: the files in the order they will follow each other, dragged to change it,
 * and the new file's name. They start in the order of the numbers in their names, a paper before its answers.
 */
export function MergeDialog({ root, files, onConfirm, onClose }: {
  root: WorkspaceDirectoryNode; files: readonly WorkspaceFileNode[]; onConfirm(paths: string[], name: string): Promise<void>; onClose(): void;
}) {
  const [order, setOrder] = useState(() => mergeOrder(files.map(file => file.name)).map(index => files[index]));
  const suggested = useMemo(() => mergedName(order.map(file => file.name)), [order]);
  const [typed, setTyped] = useState<string | null>(null);
  const name = typed ?? suggested;
  const [dragging, setDragging] = useState<string | null>(null);
  const listRef = useRef<HTMLOListElement>(null);
  const pdf = files[0].extension === "pdf";
  const folders = new Set(order.map(file => folderOf(root, file)));
  const { busy, error, run } = useConfirm(() => onConfirm(order.map(file => file.path), name.trim()));

  const move = (from: number, to: number) => setOrder(current => {
    if (to < 0 || to >= current.length || from === to) return current;
    const next = [...current];
    next.splice(to, 0, ...next.splice(from, 1));
    return next;
  });
  /** Rows follow the pointer: the dragged one takes the place of the row under it. */
  const startDrag = (event: React.PointerEvent, path: string) => {
    if (event.button !== 0 || (event.target as HTMLElement).closest("input, button")) return;
    event.preventDefault();
    setDragging(path);
    const target = event.currentTarget as HTMLElement;
    target.setPointerCapture(event.pointerId);
    const follow = (moveEvent: PointerEvent) => {
      const rows = [...(listRef.current?.children ?? [])] as HTMLElement[];
      const over = rows.findIndex(row => { const rect = row.getBoundingClientRect(); return moveEvent.clientY < rect.bottom; });
      setOrder(current => {
        const from = current.findIndex(file => file.path === path);
        const to = over < 0 ? current.length - 1 : over;
        if (from === to) return current;
        const next = [...current];
        next.splice(to, 0, ...next.splice(from, 1));
        return next;
      });
    };
    const stop = () => { setDragging(null); target.removeEventListener("pointermove", follow); target.removeEventListener("pointerup", stop); target.removeEventListener("pointercancel", stop); };
    target.addEventListener("pointermove", follow);
    target.addEventListener("pointerup", stop);
    target.addEventListener("pointercancel", stop);
  };

  return createPortal(<ImportDialog title={`合并 ${files.length} 份${pdf ? " PDF" : "文档"}`} className="combine-dialog" initialFocus=".combine-name input" onClose={onClose}>
    <p>{pdf ? "拖动调整先后，原文件保留。" : "拖动调整先后。排版沿用第一份，后面的每份从新的一页开始；原文档保留。"}</p>
    <ol ref={listRef} className="combine-order" aria-label="合并的先后">
      {order.map((file, index) => <li key={file.path} className={dragging === file.path ? "is-dragging" : undefined} tabIndex={0}
        aria-label={`${index + 1}. ${file.name}`} title="拖动调整先后，或按 ⌥↑ ⌥↓"
        onPointerDown={event => startDrag(event, file.path)}
        onKeyDown={event => {
          if (!event.altKey || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
          event.preventDefault();
          move(index, index + (event.key === "ArrowUp" ? -1 : 1));
          requestAnimationFrame(() => (listRef.current?.children[index + (event.key === "ArrowUp" ? -1 : 1)] as HTMLElement | undefined)?.focus());
        }}>
        <GripVertical size={14} aria-hidden="true" className="combine-grip" />
        <span className="combine-index">{index + 1}</span>
        <DocumentFileIcon kind={file.extension} size={16} />
        <span className="combine-file-name">{file.name}</span>
        {folders.size > 1 ? <small>{folderOf(root, file) || "根目录"}</small> : null}
      </li>)}
    </ol>
    <label className="combine-name-label">
      <span>名称{folders.size > 1 ? <small>，保存在{folderOf(root, order[0]) ? `“${folderOf(root, order[0])}”` : "根目录"}</small> : null}</span>
      <NameField value={name} extension={files[0].extension} label="合并后的名称" onChange={setTyped} />
    </label>
    <Footer busy={busy} disabled={!name.trim()} action="合并" busyAction="正在合并…" error={error} onClose={onClose} onConfirm={run} />
  </ImportDialog>, document.body);
}

/** The header of one part: kept or left out, its name, what it holds, and taking its cut back. */
function PartHeader({ index, name, extension, kept, meta, onKeep, onName, onJoin }: {
  index: number; name: string; extension: string; kept: boolean; meta: string; onKeep(kept: boolean): void; onName(name: string): void; onJoin?(): void;
}) {
  return <div className={`combine-part-header${kept ? "" : " is-skipped"}`}>
    <input type="checkbox" checked={kept} aria-label={`保留第 ${index + 1} 份`} title={kept ? "不要这一份" : "保留这一份"} onChange={event => onKeep(event.currentTarget.checked)} />
    <NameField value={name} extension={extension} label={`第 ${index + 1} 份的名称`} onChange={onName} />
    <small>{meta}</small>
    {onJoin ? <button type="button" className="combine-join" aria-label="不在这里分开" title="不在这里分开，并入上一份" onClick={onJoin}><X size={13} /></button> : <span className="combine-join" />}
  </div>;
}

/** Parts named by the teacher keep their names, and left-out parts stay left out, while cuts move around them. */
function usePartChoices() {
  const [names, setNames] = useState<ReadonlyMap<string, string>>(new Map());
  const [skipped, setSkipped] = useState<ReadonlySet<string>>(new Set());
  return {
    nameOf: (key: string, suggested: string) => names.get(key) ?? suggested,
    setName: (key: string, name: string) => setNames(current => new Map(current).set(key, name)),
    kept: (key: string) => !skipped.has(key),
    setKept: (key: string, kept: boolean) => setSkipped(current => { const next = new Set(current); if (kept) next.delete(key); else next.add(key); return next; })
  };
}

function Presets({ presets, active, onApply, children }: { presets: ReadonlyArray<{ key: string; label: string; title?: string }>; active: string | null; onApply(key: string | null): void; children?: ReactNode }) {
  if (!presets.length && !children) return null;
  return <div className="combine-presets" role="group" aria-label="快速拆分">
    {presets.map(preset => <button type="button" key={preset.key} title={preset.title} aria-pressed={active === preset.key} onClick={() => onApply(active === preset.key ? null : preset.key)}>{preset.label}</button>)}
    {children}
  </div>;
}

const sameSet = <T,>(left: ReadonlySet<T>, right: readonly T[]) => left.size === right.length && right.every(item => left.has(item));

/**
 * A ChalkLee in parts: its headings, dividers and page breaks listed in order with the questions between them,
 * and a part starting wherever the teacher splits. Questions between two headings fold into one line that opens to
 * split at a question.
 */
export function ChalkLeeSplitDialog({ file, load, onConfirm, onClose }: {
  file: WorkspaceFileNode; load(): Promise<ChalkLeeDocument>; onConfirm(parts: WorkspaceSplitPart[]): Promise<void>; onClose(): void;
}) {
  const [blocks, setBlocks] = useState<SplitBlock[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [cuts, setCuts] = useState<ReadonlySet<string>>(new Set());
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const choices = usePartChoices();
  const stem = stemOf(file.name);
  useEffect(() => {
    let current = true;
    void load().then(document => {
      if (!current) return;
      const listed = splitBlocks(document);
      setBlocks(listed);
      setCuts(new Set(suggestedSplit(listed)));
    }).catch(error => { if (current) setLoadError(errorText(error)); });
    return () => { current = false; };
  }, []);
  const presets = useMemo(() => blocks ? splitPresets(blocks) : [], [blocks]);
  const parts = useMemo(() => blocks ? splitParts(blocks, cuts, stem) : [], [blocks, cuts, stem]);
  const chosen = parts.filter(part => choices.kept(part.firstId));
  const { busy, error, run } = useConfirm(() => onConfirm(chosen.map(part => ({ name: choices.nameOf(part.firstId, part.name).trim(), firstId: part.firstId, lastId: part.lastId }))));
  const toggleCut = (id: string) => setCuts(current => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const active = presets.find(preset => sameSet(cuts, preset.cuts))?.key ?? null;
  const indexOf = new Map((blocks ?? []).map((block, index) => [block.id, index]));
  const depths = useMemo(() => blockDepths(blocks ?? []), [blocks]);
  const indent = (depth: number) => ({ "--combine-depth": depth }) as React.CSSProperties;

  const row = (block: SplitBlock, opening: boolean, inRun = false) => {
    const canCut = !opening && indexOf.get(block.id)! > 0;
    return <li key={block.id} className={`combine-block is-${block.kind}`} style={indent(depths.get(block.id)! + (inRun ? 1 : 0))}>
      <span className="combine-block-text">{block.text}</span>
      {canCut ? <button type="button" className="combine-cut" title="从这里分开" aria-label={`从“${block.text}”分开`} onClick={() => toggleCut(block.id)}><ScissorsLineDashed size={13} /><span>分开</span></button> : null}
    </li>;
  };
  /** Questions and content between two headings: one line, opened to split at one of them. */
  const run_ = (items: SplitBlock[], opening: boolean) => {
    if (items.length === 1) return row(items[0], opening);
    const key = items[0].id;
    const questions = items.reduce((sum, item) => sum + item.questions, 0);
    const numbered = items.filter(item => item.numbers);
    const summary = questions ? numbered.length ? `第 ${numbered[0].numbers![0]}${numbered.at(-1)!.numbers![1] !== numbered[0].numbers![0] ? `–${numbered.at(-1)!.numbers![1]}` : ""} 题` : `${questions} 道题` : `${items.length} 项内容`;
    const expanded = open.has(key);
    return <Fragment key={key}>
      <li className="combine-run" style={indent(depths.get(key)!)}>
        <button type="button" aria-expanded={expanded} onClick={() => setOpen(current => { const next = new Set(current); if (expanded) next.delete(key); else next.add(key); return next; })}>
          {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}<span>{summary}</span>
        </button>
      </li>
      {expanded ? items.map((item, index) => row(item, opening && index === 0, true)) : null}
    </Fragment>;
  };

  return createPortal(<ImportDialog title={`拆分《${stem}》`} className="combine-dialog combine-split" initialFocus=".combine-presets button, .combine-footer button" onClose={onClose}>
    <p>在标题、分割线或题目处分开，每份存为新文档，原文档保留。</p>
    {loadError ? <p className="combine-error" role="alert">{loadError}</p> : !blocks ? <p className="combine-loading">正在读取…</p> : <>
      <Presets presets={presets} active={active} onApply={key => setCuts(new Set(presets.find(preset => preset.key === key)?.cuts ?? []))} />
      <div className="combine-parts">
        {parts.map((part, index) => {
          const items = blocks.slice(indexOf.get(part.firstId)!, indexOf.get(part.lastId)! + 1);
          const rows: ReactNode[] = [];
          for (let at = 0; at < items.length;) {
            const item = items[at];
            if (item.kind === "heading" || item.kind === "divider" || item.kind === "pageBreak") { rows.push(row(item, at === 0)); at++; continue; }
            let end = at;
            while (end < items.length && (items[end].kind === "question" || items[end].kind === "content")) end++;
            rows.push(run_(items.slice(at, end), at === 0));
            at = end;
          }
          const meta = part.questions ? part.numbers && part.numbers[0] !== part.numbers[1] ? `第 ${part.numbers[0]}–${part.numbers[1]} 题` : `${part.questions} 道题` : "";
          return <section key={part.firstId} className="combine-part">
            <PartHeader index={index} name={choices.nameOf(part.firstId, part.name)} extension="chalklee" kept={choices.kept(part.firstId)} meta={meta}
              onKeep={kept => choices.setKept(part.firstId, kept)} onName={name => choices.setName(part.firstId, name)}
              onJoin={index > 0 ? () => toggleCut(part.firstId) : undefined} />
            <ul>{rows}</ul>
          </section>;
        })}
      </div>
    </>}
    <Footer summary={parts.length > 1 ? `拆成 ${chosen.length} 份` : null} busy={busy} action="拆分" busyAction="正在拆分…" error={error} onClose={onClose} onConfirm={run}
      disabled={!blocks || parts.length < 2 && chosen.length === parts.length || !chosen.length || chosen.some(part => !choices.nameOf(part.firstId, part.name).trim())} />
  </ImportDialog>, document.body);
}

/** A page drawn small once it scrolls into view. */
function PdfThumb({ document: pdf, page }: { document: PDFDocumentProxy; page: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    let cancelled = false, task: { cancel(): void } | null = null;
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      observer.disconnect();
      void pdf.getPage(page).then(proxy => {
        if (cancelled) return;
        const base = proxy.getViewport({ scale: 1 });
        const scale = (canvas.clientWidth || 76) * window.devicePixelRatio / base.width;
        const viewport = proxy.getViewport({ scale });
        canvas.width = Math.ceil(viewport.width); canvas.height = Math.ceil(viewport.height);
        const rendering = proxy.render({ canvas, canvasContext: canvas.getContext("2d")!, viewport, background: "#ffffff" });
        task = rendering;
        return rendering.promise;
      }).catch(() => undefined);
    }, { rootMargin: "200px" });
    observer.observe(canvas);
    return () => { cancelled = true; observer.disconnect(); task?.cancel(); };
  }, [pdf, page]);
  return <canvas ref={ref} className="combine-thumb" aria-label={`第 ${page} 页`} />;
}

/** Where a PDF's top bookmarks point, as pages that could start a part. */
async function bookmarkPages(pdf: PDFDocumentProxy): Promise<Map<number, string>> {
  const marks = new Map<number, string>();
  for (const item of await pdf.getOutline().catch(() => null) ?? []) {
    try {
      const destination = typeof item.dest === "string" ? await pdf.getDestination(item.dest) : item.dest;
      const reference = destination?.[0];
      const page = reference && typeof reference === "object" ? await pdf.getPageIndex(reference) + 1 : typeof reference === "number" ? reference + 1 : null;
      if (page && !marks.has(page)) marks.set(page, item.title.trim().slice(0, 40).replace(/[\\/:*?"<>|]/g, "-"));
    } catch { /* A bookmark that points nowhere is not a place to split. */ }
  }
  return marks;
}

/** Text pieces of a page with their heights, as the split suggestions read them. */
async function pageText(pdf: PDFDocumentProxy, page: number): Promise<{ pieces: PdfTextPiece[]; height: number }> {
  const proxy = await pdf.getPage(page);
  const { height } = proxy.getViewport({ scale: 1 });
  const content = await proxy.getTextContent();
  const pieces = content.items.flatMap(item => "str" in item && item.str.trim()
    ? [{ text: item.str, y: item.transform[5], height: Math.abs(item.transform[3]) || item.height }] : []);
  return { pieces, height };
}

/**
 * A PDF in parts: its pages small, a part starting wherever the teacher splits between two pages. It starts from the
 * PDF's bookmarks, or else from page numbers going back to 1 where a collection's next paper begins.
 */
export function PdfSplitDialog({ file, load, onConfirm, onClose }: {
  file: WorkspaceFileNode; load(): Promise<ArrayBuffer>; onConfirm(parts: WorkspaceSplitPart[]): Promise<void>; onClose(): void;
}) {
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [loadError, setLoadError] = useState("");
  const [cuts, setCuts] = useState<ReadonlySet<number>>(new Set());
  const [bookmarks, setBookmarks] = useState<ReadonlyMap<number, string>>(new Map());
  const [starts, setStarts] = useState<ReadonlyMap<number, string>>(new Map());
  const [every, setEvery] = useState(2);
  const touched = useRef(false);
  const choices = usePartChoices();
  const stem = stemOf(file.name);
  useEffect(() => {
    let current = true, loaded: PDFDocumentProxy | null = null;
    void load().then(openPdf).then(async document => {
      loaded = document;
      if (!current) { void document.destroy(); return; }
      setPdf(document);
      const marks = await bookmarkPages(document);
      if (!current) return;
      setBookmarks(marks);
      if (marks.size > 1 || [...marks.keys()].some(page => page > 1)) { setCuts(new Set([...marks.keys()].filter(page => page > 1))); return; }
      // Without bookmarks, the pages are read for page numbers that start again.
      const pages = [];
      for (let page = 1; page <= document.numPages && current; page++) pages.push(await pageText(document, page).catch(() => ({ pieces: [], height: 1 })));
      if (!current) return;
      const found = paperStarts(pages);
      if (!found.length) return;
      const titles = new Map(found.map(mark => [mark.page, mark.title ?? ""] as const));
      const first = pageTitle(pages[0].pieces, pages[0].height);
      if (first) titles.set(1, first);
      setStarts(titles);
      if (!touched.current) setCuts(new Set(found.map(mark => mark.page)));
    }).catch(error => { if (current) setLoadError(errorText(error)); });
    return () => { current = false; void loaded?.destroy(); };
  }, []);
  const pageCount = pdf?.numPages ?? 0;
  const titles = useMemo(() => {
    const named = new Map<number, string>();
    for (const [page, title] of [...starts, ...bookmarks]) if (title) named.set(page, title);
    return named;
  }, [starts, bookmarks]);
  const parts = useMemo(() => pdf ? pdfParts(pageCount, cuts, titles, stem) : [], [pdf, pageCount, cuts, titles, stem]);
  const keyOf = (from: number) => String(from);
  const chosen = parts.filter(part => choices.kept(keyOf(part.from)));
  const { busy, error, run } = useConfirm(() => onConfirm(chosen.map(part => ({ name: choices.nameOf(keyOf(part.from), part.name).trim(), pages: Array.from({ length: part.to - part.from + 1 }, (_, index) => part.from + index) }))));
  const toggleCut = (page: number) => { touched.current = true; setCuts(current => { const next = new Set(current); if (next.has(page)) next.delete(page); else next.add(page); return next; }); };
  const toggleEvery = () => { touched.current = true; setCuts(new Set(active === "every" ? [] : everyCuts(every))); };
  const everyCuts = (size: number) => Array.from({ length: Math.max(0, Math.ceil(pageCount / size) - 1) }, (_, index) => 1 + (index + 1) * size);
  const presets = [
    ...(bookmarks.size ? [{ key: "bookmarks", label: "按书签", cuts: [...bookmarks.keys()].filter(page => page > 1) }] : []),
    ...(starts.size ? [{ key: "starts", label: "按页码", title: "在页码回到第 1 页的地方分开", cuts: [...starts.keys()].filter(page => page > 1) }] : [])
  ];
  const active = presets.find(preset => sameSet(cuts, preset.cuts))?.key ?? (cuts.size && sameSet(cuts, everyCuts(every)) ? "every" : null);

  return createPortal(<ImportDialog title={`拆分《${file.name}》`} className="combine-dialog combine-split combine-pdf" initialFocus=".combine-presets button, .combine-footer button" onClose={onClose}>
    <p>在两页之间点一下分开，每份存为新的 PDF，原文件保留。</p>
    {loadError ? <p className="combine-error" role="alert">{loadError}</p> : !pdf ? <p className="combine-loading">正在读取…</p> : <>
      <Presets presets={presets} active={active} onApply={key => { touched.current = true; setCuts(new Set(presets.find(preset => preset.key === key)?.cuts ?? [])); }}>
        {pageCount > 2 ? <span className={`combine-every${active === "every" ? " is-active" : ""}`}>
          <button type="button" aria-pressed={active === "every"} aria-label={`每 ${every} 页一份`} onClick={toggleEvery}>每</button>
          <input type="number" min={1} max={pageCount - 1} value={every} aria-label="每几页一份" onFocus={event => event.currentTarget.select()} onChange={event => {
            const size = Math.max(1, Math.min(pageCount - 1, Math.round(Number(event.currentTarget.value)) || 1));
            setEvery(size); touched.current = true; setCuts(new Set(everyCuts(size)));
          }} />
          <button type="button" tabIndex={-1} aria-hidden="true" onClick={toggleEvery}>页一份</button>
        </span> : null}
      </Presets>
      <div className="combine-parts">
        {parts.map((part, index) => <section key={part.from} className="combine-part">
          <PartHeader index={index} name={choices.nameOf(keyOf(part.from), part.name)} extension="pdf" kept={choices.kept(keyOf(part.from))}
            meta={part.from === part.to ? `第 ${part.from} 页` : `第 ${part.from}–${part.to} 页`}
            onKeep={kept => choices.setKept(keyOf(part.from), kept)} onName={name => choices.setName(keyOf(part.from), name)}
            onJoin={index > 0 ? () => toggleCut(part.from) : undefined} />
          <div className="combine-pages">
            {Array.from({ length: part.to - part.from + 1 }, (_, offset) => part.from + offset).map(page => <Fragment key={page}>
              <figure><PdfThumb document={pdf} page={page} /><figcaption>{page}</figcaption></figure>
              {page < part.to ? <button type="button" className="combine-gap" title={`从第 ${page + 1} 页起分开`} aria-label={`从第 ${page + 1} 页起分开`} onClick={() => toggleCut(page + 1)}><ScissorsLineDashed className="combine-gap-icon" size={12} /></button> : null}
            </Fragment>)}
          </div>
        </section>)}
      </div>
    </>}
    <Footer summary={parts.length > 1 ? `拆成 ${chosen.length} 份` : null} busy={busy} action="拆分" busyAction="正在拆分…" error={error} onClose={onClose} onConfirm={run}
      disabled={!pdf || parts.length < 2 && chosen.length === parts.length || !chosen.length || chosen.some(part => !choices.nameOf(keyOf(part.from), part.name).trim())} />
  </ImportDialog>, document.body);
}
