import { Check, ChevronDown, Folder, Minus, Search, X } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { APP_MENU_OPEN_EVENT, appSelectMenuPosition } from "../ui/appSelectBehavior";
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

/** Floating folder tree filter beside the library's search box, shared by 本地搜题 and the library beside a paper. */
export function QuestionFolderPicker({ library, active }: { library: QuestionLibrary; active: boolean }) {
  const id = useId();
  const rootRef = useRef<HTMLSpanElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const { folders, workspaceRoot } = library;

  useEffect(() => { setCollapsed(new Set()); }, [workspaceRoot]);
  useEffect(() => { if (!active && open) setOpen(false); }, [active, open]);

  useLayoutEffect(() => {
    if (!open) return;
    const popover = popoverRef.current, anchorEl = triggerRef.current;
    if (!popover || !anchorEl) { setOpen(false); return; }
    // The top layer escapes clipping while keeping .question-bank-beside-frame ancestry so the paper's target frame stays.
    popover.popover = "manual";
    popover.showPopover();
    const position = () => {
      const rect = appSelectMenuPosition(anchorEl.getBoundingClientRect(), { width: window.innerWidth, height: window.innerHeight }, 420, 268, 420, "end");
      Object.assign(popover.style, { left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, maxHeight: `${rect.maxHeight}px` });
    };
    position();
    window.addEventListener("resize", position);
    return () => {
      if (popover.matches(":popover-open")) popover.hidePopover();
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
        className={`question-library-filter-toggle${folders.length ? " is-active" : ""}`}
        aria-expanded={open}
        aria-haspopup="dialog"
        title={folders.length ? `文件夹：${folders.join("、")}` : "按文件夹筛选"}
        onClick={() => {
          if (open) setOpen(false);
          else { window.dispatchEvent(new CustomEvent(APP_MENU_OPEN_EVENT, { detail: id })); setOpen(true); }
        }}
      >
        <Folder size={14} aria-hidden="true" />
        <span>文件夹</span>
        {folders.length ? <em>{folders.length}</em> : null}
      </button>
      <div
        ref={popoverRef}
        className="question-tag-popover question-folder-popover"
        role="dialog"
        aria-label="按文件夹筛选"
        onKeyDown={event => {
          if (event.key !== "Escape" || event.defaultPrevented || event.nativeEvent.isComposing) return;
          event.preventDefault();
          event.stopPropagation();
          setOpen(false);
          triggerRef.current?.focus({ preventScroll: true });
        }}
      >
        {open ? <FolderTreeBody library={library} collapsed={collapsed} setCollapsed={setCollapsed} /> : null}
      </div>
    </span>
  );
}

function FolderTreeBody({ library, collapsed, setCollapsed }: {
  library: QuestionLibrary;
  collapsed: Set<string>;
  setCollapsed(next: Set<string>): void;
}) {
  const { folders, setFolders } = library;
  const [filter, setFilter] = useState("");
  const filterInputRef = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLElement>(null);

  const folderCounts = library.facets?.folders;
  const tree = useMemo(() => buildQuestionFolderTree(folderCounts ?? []), [folderCounts]);
  const branchPaths = useMemo(() => branchFolderPaths(tree), [tree]);
  const states = useMemo(() => folderSelectionStates(tree, folders), [tree, folders]);

  // Opening reveals the chosen folders without disturbing other branches.
  const revealedRef = useRef(false);
  useEffect(() => {
    if (revealedRef.current) return;
    revealedRef.current = true;
    if (!folders.length) return;
    const ancestors = new Set(folders.flatMap(folderAncestors));
    if ([...ancestors].some(path => collapsed.has(path))) {
      setCollapsed(new Set([...collapsed].filter(path => !ancestors.has(path))));
    }
    window.requestAnimationFrame(() => {
      scrollRef.current?.querySelector<HTMLElement>(".question-tag-row.active")?.scrollIntoView({ block: "nearest" });
    });
  }, [folders, collapsed, setCollapsed]);

  const query = filter.trim().toLocaleLowerCase();
  const highlightWords = query ? [filter.trim()] : [];
  const matchesQuery = (node: QuestionFolderNode): boolean =>
    node.name.toLocaleLowerCase().includes(query)
    || node.children.some(matchesQuery);

  const rows: FolderRow[] = [];
  const visit = (node: QuestionFolderNode, depth: number, parentPath: string | null) => {
    if (query && !matchesQuery(node)) return;
    const hasChildren = node.children.length > 0;
    const open = hasChildren && (Boolean(query) || !collapsed.has(node.path));
    rows.push({ node, depth, parentPath, hasChildren, open });
    if (open) for (const child of node.children) visit(child, depth + 1, node.path);
  };
  for (const root of tree) visit(root, 0, null);

  const anyOpen = branchPaths.some(path => !collapsed.has(path));
  const solo = folders.length === 1 ? folders[0] : null;
  const toggleBranch = (path: string) => {
    const next = new Set(collapsed);
    if (next.has(path)) next.delete(path); else next.add(path);
    setCollapsed(next);
  };

  return (
    <section className="question-tag-tree is-picker question-folder-tree" aria-label="文件夹">
      <header className="question-tag-picker-header" role="search">
        <label className="workspace-tree-filter">
          <Search className="search-field-icon" size={14} aria-hidden="true" />
          <input
            ref={filterInputRef}
            type="search"
            value={filter}
            placeholder="搜索文件夹名"
            aria-label="搜索文件夹名"
            autoComplete="off"
            spellCheck={false}
            onChange={event => setFilter(event.target.value)}
            onKeyDown={event => {
              if (event.key === "Escape" && !event.nativeEvent.isComposing && filter) {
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
            onClick={() => setCollapsed(anyOpen ? new Set(branchPaths) : new Set())}
          >
            {anyOpen ? <ListChevronsDownUp size={14} /> : <ListChevronsUpDown size={14} />}
          </button>
        ) : null}
      </header>
      <SidebarOverlayScrollArea ref={scrollRef} as="nav" className="question-tag-tree-scroll" ariaLabel="文件夹列表">
        {rows.map(row => {
          const state = states.get(row.node.path);
          const highlighted = state === "checked" && (row.parentPath === null || states.get(row.parentPath) !== "checked");
          return (
            <div
              key={row.node.path}
              className={`question-tag-row${highlighted ? " active" : ""}${row.node.count ? "" : " empty"}`}
              style={{ "--tag-depth": row.depth } as CSSProperties}
              data-folder-row={row.node.path}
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
                className={`question-tag-check${state ? ` ${state}` : ""}`}
                role="checkbox"
                aria-checked={state === "checked" ? true : state === "mixed" ? "mixed" : false}
                aria-label={`同时选择“${row.node.name}”`}
                title="勾选可同时选多个文件夹"
                onClick={() => setFolders(current => toggleFolderPath(tree, current, row.node.path))}
              >
                {state === "checked" ? <Check size={10} strokeWidth={3.4} /> : state === "mixed" ? <Minus size={10} strokeWidth={3.4} /> : null}
              </button>
              <button
                type="button"
                className="question-tag-name"
                aria-pressed={highlighted}
                title={solo === row.node.path ? "再点一次显示全部题目" : `只看“${row.node.path}”中的题目`}
                onClick={() => setFolders(current => soloFolderPath(current, row.node.path))}
              >
                <WorkspaceFolderIcon open={row.open && row.hasChildren} size={14} />
                <span data-overflow-tooltip={row.node.path}>{highlightText(row.node.name, highlightWords)}</span>
              </button>
              <em>{row.node.count}</em>
            </div>
          );
        })}
        {!rows.length ? (
          <div className="question-tag-no-match">
            {query ? `没有找到“${filter.trim()}”` : "工作区中还没有包含题目的文件夹"}
          </div>
        ) : null}
      </SidebarOverlayScrollArea>
    </section>
  );
}
