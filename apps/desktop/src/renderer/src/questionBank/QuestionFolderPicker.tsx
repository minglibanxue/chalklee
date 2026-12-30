import { hideManualPopover, showManualPopover } from "../ui/manualPopover";
import { Check, ChevronDown, FolderTree, Minus, Search, X } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { APP_MENU_OPEN_EVENT, appSelectMenuPosition } from "../ui/appSelectBehavior";
import { documentFileIconReference, DocumentFileIconSprite } from "../ui/DocumentFileIcon";
import { highlightText } from "../ui/highlightText";
import { ListChevronsDownUp, ListChevronsUpDown } from "../ui/lucideBackports";
import { SidebarOverlayScrollArea } from "../ui/SidebarOverlayScrollArea";
import { WorkspaceFolderIcon } from "../ui/WorkspaceFolderIcon";
import {
  branchFolderPaths,
  buildQuestionFolderTree,
  folderAncestors,
  folderSelectionStates,
  soloFolderPath,
  toggleFolderPath,
  type QuestionFolderNode
} from "./folderSelection";
import type { QuestionLibrary } from "./useQuestionLibrary";

interface FolderRow {
  node: QuestionFolderNode;
  depth: number;
  parentPath: string | null;
  hasChildren: boolean;
  open: boolean;
}

/** Floating directory filter beside the library's search box, shared by 本地搜索 and the library beside a paper. */
export function QuestionFolderPicker({ library, active }: { library: QuestionLibrary; active: boolean }) {
  const id = useId();
  const rootRef = useRef<HTMLSpanElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [collapsed, setCollapsed] = useState<Set<string> | null>(null);
  const { folders, documents, workspaceRoot } = library;
  const selected = useMemo(() => [...folders, ...documents], [folders, documents]);

  useEffect(() => { setCollapsed(null); }, [workspaceRoot]);
  useEffect(() => { if (!active && open) setOpen(false); }, [active, open]);

  useLayoutEffect(() => {
    if (!open) return;
    const popover = popoverRef.current, anchorEl = triggerRef.current;
    if (!popover || !anchorEl) { setOpen(false); return; }
    // The top layer escapes clipping while keeping .question-bank-beside-frame ancestry so the paper's target frame stays.
    showManualPopover(popover);
    const position = () => {
      const rect = appSelectMenuPosition(anchorEl.getBoundingClientRect(), { width: window.innerWidth, height: window.innerHeight }, 460, 380, 460, "end");
      Object.assign(popover.style, { left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, maxHeight: `${rect.maxHeight}px` });
    };
    position();
    popover.querySelector("input")?.focus({ preventScroll: true });
    window.addEventListener("resize", position);
    return () => {
      hideManualPopover(popover);
      window.removeEventListener("resize", position);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: PointerEvent) => { if (!rootRef.current?.contains(event.target as Node)) setOpen(false); };
    const closeOther = (event: Event) => { if ((event as CustomEvent<string>).detail !== id) setOpen(false); };
    const closeBlur = () => setOpen(false);
    const closeEsc = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      triggerRef.current?.focus({ preventScroll: true });
    };
    document.addEventListener("pointerdown", closeOutside, true);
    document.addEventListener("keydown", closeEsc);
    window.addEventListener(APP_MENU_OPEN_EVENT, closeOther);
    window.addEventListener("blur", closeBlur);
    return () => {
      document.removeEventListener("pointerdown", closeOutside, true);
      document.removeEventListener("keydown", closeEsc);
      window.removeEventListener(APP_MENU_OPEN_EVENT, closeOther);
      window.removeEventListener("blur", closeBlur);
    };
  }, [id, open]);

  return (
    <span ref={rootRef} className="question-tag-picker-anchor">
      <button
        ref={triggerRef}
        type="button"
        className={`question-library-filter-toggle${selected.length ? " is-active" : ""}`}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label="目录"
        title={selected.length ? `目录：${selected.join("、")}` : "按文件夹或文档筛选"}
        onClick={() => {
          if (open) setOpen(false);
          else { window.dispatchEvent(new CustomEvent(APP_MENU_OPEN_EVENT, { detail: id })); setOpen(true); }
        }}
      >
        <FolderTree size={14} aria-hidden="true" />
        <span>目录</span>
        {selected.length ? <em>{selected.length}</em> : null}
      </button>
      <div
        ref={popoverRef}
        className="question-tag-popover question-folder-popover"
        role="dialog"
        aria-label="按文件夹或文档筛选"
        onKeyDown={event => {
          if (event.key !== "Escape" || event.defaultPrevented || event.nativeEvent.isComposing) return;
          event.preventDefault();
          event.stopPropagation();
          setOpen(false);
          triggerRef.current?.focus({ preventScroll: true });
        }}
      >
        {open ? <FolderTreeBody library={library} selected={selected} collapsed={collapsed} setCollapsed={setCollapsed} /> : null}
      </div>
    </span>
  );
}

function FolderTreeBody({ library, selected, collapsed: savedCollapsed, setCollapsed }: {
  library: QuestionLibrary;
  selected: string[];
  collapsed: Set<string> | null;
  setCollapsed(next: Set<string>): void;
}) {
  const iconPrefix = useId();
  const { setLocations, kind } = library;
  const content = kind === "knowledge" ? "知识" : "题目";
  const [searchCollapsed, setSearchCollapsed] = useState<Set<string>>(() => new Set());
  const [filter, setFilter] = useState("");
  const filterInputRef = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLElement>(null);

  const folderCounts = library.facets?.folders, documentCounts = library.facets?.documents;
  const tree = useMemo(() => buildQuestionFolderTree(folderCounts ?? [], documentCounts), [folderCounts, documentCounts]);
  const states = useMemo(() => folderSelectionStates(tree, selected), [tree, selected]);
  const pick = (paths: string[]) => {
    const files = new Set(documentCounts?.map(entry => entry.value));
    for (const path of library.documents) files.add(path);
    setLocations({ folders: paths.filter(path => !files.has(path)), documents: paths.filter(path => files.has(path)) });
  };
  // Keep large workspaces browsable without expanding hundreds of documents on the first open.
  const collapsed = useMemo(() => savedCollapsed ?? new Set((documentCounts?.length ?? 0) > 100
    ? branchFolderPaths(tree) : []), [savedCollapsed, tree, documentCounts]);

  // Opening reveals the chosen locations without disturbing other branches.
  const revealedRef = useRef(false);
  useEffect(() => {
    if (revealedRef.current || !tree.length) return;
    revealedRef.current = true;
    if (!selected.length) return;
    const ancestors = new Set(selected.flatMap(folderAncestors));
    if ([...ancestors].some(path => collapsed.has(path))) {
      setCollapsed(new Set([...collapsed].filter(path => !ancestors.has(path))));
    }
    window.requestAnimationFrame(() => {
      scrollRef.current?.querySelector<HTMLElement>(".question-tag-row.active")?.scrollIntoView({ block: "nearest" });
    });
  }, [tree, selected, collapsed, setCollapsed]);

  const query = filter.trim().toLocaleLowerCase();
  const highlightWords = query ? [filter.trim()] : [];
  const visibleTree = useMemo(() => {
    if (!query) return tree;
    const matches = (nodes: QuestionFolderNode[]): QuestionFolderNode[] => nodes.flatMap(node => {
      if (node.name.toLocaleLowerCase().includes(query)) return [node];
      const children = matches(node.children);
      return children.length ? [{ ...node, children }] : [];
    });
    return matches(tree);
  }, [tree, query]);
  const branchPaths = useMemo(() => branchFolderPaths(visibleTree), [visibleTree]);
  const folded = query ? searchCollapsed : collapsed;
  const setFolded = query ? setSearchCollapsed : setCollapsed;
  const rows: FolderRow[] = [];
  const visit = (node: QuestionFolderNode, depth: number, parentPath: string | null) => {
    const hasChildren = node.children.length > 0;
    const open = hasChildren && !folded.has(node.path);
    rows.push({ node, depth, parentPath, hasChildren, open });
    if (open) for (const child of node.children) visit(child, depth + 1, node.path);
  };
  for (const root of visibleTree) visit(root, 0, null);

  const anyOpen = branchPaths.some(path => !folded.has(path));
  const solo = selected.length === 1 ? selected[0] : null;
  const toggleBranch = (path: string) => {
    const next = new Set(folded);
    if (next.has(path)) next.delete(path); else next.add(path);
    setFolded(next);
  };
  const focusRow = (index: number) => {
    if (index < 0) filterInputRef.current?.focus();
    else scrollRef.current?.querySelectorAll<HTMLButtonElement>(".question-tag-name")[index]?.focus();
  };

  const hasTopFolders = rows.some(row => row.depth === 0 && row.node.kind === "folder");
  const firstRootDocumentIndex = hasTopFolders ? rows.findIndex(row => row.depth === 0 && row.node.kind === "document") : -1;

  return (
    <section className={`question-tag-tree is-picker question-folder-tree${selected.length ? " has-selection" : ""}`} aria-label="目录">
      <DocumentFileIconSprite prefix={iconPrefix} />
      <header className="question-tag-picker-header" role="search">
        <label className="workspace-tree-filter">
          <Search className="search-field-icon" size={14} aria-hidden="true" />
          <input
            ref={filterInputRef}
            type="search"
            value={filter}
            placeholder="搜索文件夹或文档"
            aria-label="搜索文件夹或文档"
            autoComplete="off"
            spellCheck={false}
            onChange={event => { setFilter(event.target.value); setSearchCollapsed(new Set()); }}
            onKeyDown={event => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === "ArrowDown" || event.key === "Enter") {
                event.preventDefault();
                const first = query ? rows.findIndex(row => row.node.name.toLocaleLowerCase().includes(query)) : 0;
                if (event.key === "Enter" && query && rows[first]) pick(soloFolderPath(selected, rows[first].node.path));
                else focusRow(first);
              }
              if (event.key === "Escape" && filter) {
                event.preventDefault();
                event.stopPropagation();
                setFilter("");
              }
            }}
          />
          {filter ? (
            <button type="button" className="question-bank-icon-button" title="清除搜索" aria-label="清除搜索"
              onClick={() => { setFilter(""); filterInputRef.current?.focus(); }}>
              <X size={13} />
            </button>
          ) : null}
        </label>
        {branchPaths.length ? (
          <button
            type="button"
            className="question-tag-picker-fold"
            title={anyOpen ? "全部折叠" : "全部展开"}
            aria-label={anyOpen ? "全部折叠" : "全部展开"}
            onClick={() => setFolded(anyOpen ? new Set(branchPaths) : new Set())}
          >
            {anyOpen ? <ListChevronsDownUp size={14} /> : <ListChevronsUpDown size={14} />}
          </button>
        ) : null}
      </header>
      <SidebarOverlayScrollArea ref={scrollRef} as="nav" className="question-tag-tree-scroll" ariaLabel="文件夹和文档">
        {rows.map((row, index) => {
          const state = states.get(row.node.path);
          const highlighted = state === "checked" && (row.parentPath === null || states.get(row.parentPath) !== "checked");
          const isFolder = row.node.kind === "folder";
          const showRootDivider = index === firstRootDocumentIndex && index > 0;
          return (
            <div key={row.node.path}>
              {showRootDivider ? <div className="question-tag-divider question-folder-divider" role="separator" /> : null}
              <div
                className={`question-tag-row question-folder-row${isFolder ? " group" : " is-document"}${isFolder && row.depth === 0 && index > 0 ? " top" : ""}${highlighted ? " active" : ""}${row.node.count ? "" : " empty"}`}
                style={{ "--tag-depth": row.depth } as CSSProperties}
                data-folder-row={row.node.path}
                onKeyDown={event => {
                  if (event.key === "ArrowDown") focusRow(index + 1);
                  else if (event.key === "ArrowUp") focusRow(index - 1);
                  else if (event.key === "ArrowRight" && row.hasChildren) {
                    if (row.open) focusRow(index + 1); else toggleBranch(row.node.path);
                  } else if (event.key === "ArrowLeft") {
                    if (row.open) toggleBranch(row.node.path);
                    else focusRow(rows.findIndex(candidate => candidate.node.path === row.parentPath));
                  } else return;
                  event.preventDefault();
                }}
              >
                {row.hasChildren ? (
                  <button
                    type="button"
                    className="question-tag-twist"
                    tabIndex={-1}
                    aria-label={row.open ? `折叠“${row.node.name}”` : `展开“${row.node.name}”`}
                    aria-expanded={row.open}
                    onClick={() => toggleBranch(row.node.path)}
                  >
                    <ChevronDown size={13} className={row.open ? "" : "collapsed"} />
                  </button>
                ) : <span className="question-tag-twist" aria-hidden="true" />}
                <button
                  type="button"
                  className="question-tag-name"
                  aria-pressed={highlighted}
                  title={solo === row.node.path ? `再点一次显示全部${content}` : `只看“${row.node.path}”中的${content}`}
                  onClick={() => pick(soloFolderPath(selected, row.node.path))}
                >
                  {isFolder ? <WorkspaceFolderIcon open={row.open} size={15} /> : documentFileIconReference("chalklee", iconPrefix, false)}
                  <span data-overflow-tooltip={row.node.path}>{highlightText(row.node.name, highlightWords)}</span>
                </button>
                <em>{row.node.count}</em>
                <button
                  type="button"
                  className={`question-tag-check${state ? ` ${state}` : ""}`}
                  role="checkbox"
                  aria-checked={state === "checked" ? true : state === "mixed" ? "mixed" : false}
                  aria-label={`同时选择“${row.node.name}”`}
                  title="勾选可同时选择多个文件夹或文档"
                  onClick={() => pick(toggleFolderPath(tree, selected, row.node.path))}
                >
                  {state === "checked" ? <Check size={10} strokeWidth={3.4} /> : state === "mixed" ? <Minus size={10} strokeWidth={3.4} /> : null}
                </button>
              </div>
            </div>
          );
        })}
        {!rows.length ? (
          <div className="question-tag-no-match">
            {query ? `没有找到“${filter.trim()}”` : `工作区中还没有包含${content}的文档`}
          </div>
        ) : null}
      </SidebarOverlayScrollArea>
      {selected.length ? (
        <footer className="question-folder-footer">
          <span>已选 {selected.length} 项</span>
          <button type="button" onClick={() => setLocations({ folders: [], documents: [] })}>清除选择</button>
        </footer>
      ) : null}
    </section>
  );
}
