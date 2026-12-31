import { archiveVolumeName } from "../../../shared/questionBank/archivePaths";
import { ChevronDown, LoaderCircle, Plus, Search } from "lucide-react";
import { cloneElement, memo, useCallback, useDeferredValue, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { DocumentKind, WorkspaceDirectoryNode, WorkspaceFileNode, WorkspaceNode } from "../../../shared/contracts";
import { documentFileIconReference, DocumentFileIconSprite } from "../ui/DocumentFileIcon";
import { anchorPinnedFolder, attachStickyFolders, revealTreeRow } from "./stickyFolders";
import { SidebarOverlayScrollArea } from "../ui/SidebarOverlayScrollArea";
import { WorkspaceFolderIcon } from "../ui/WorkspaceFolderIcon";
import { SKILLS_FOLDER, skillPackageFile } from "../../../shared/skills";
import { WorkspaceTreeCreateRow, WorkspaceTreeRenameRow, type WorkspaceTreeCreationControls, type WorkspaceTreeRenameControls } from "./WorkspaceTreeCreateRow";
import { findWorkspaceDirectoryTrail, findWorkspaceNode } from "./breadcrumbs";
import { sortWorkspaceSiblings, type WorkspaceTreeSort } from "./sorting";
import type { WorkspaceCreationKind } from "../../../shared/workspace/names";
import { AppContextMenu } from "../ui/AppContextMenu";
import { workspaceCreationDirectory } from "./creation";
import { canPasteWorkspaceEntry } from "./mutations";
import { workspaceContextMenuItems, workspaceSelectionMenuItems, type WorkspaceTreeConversion, type WorkspaceTreeFavorites, type WorkspaceTreeFileActions } from "./contextMenuItems";
import { sameWorkspaceDirectory, workspacePathContains } from "../../../shared/workspace/paths";
import { createTextHighlighter } from "../ui/highlightText";
import { documentNoteExcerpt, documentSearchWords, matchDocumentSearch } from "../../../shared/document/note";
import { TrashDialog } from "./TrashDialog";
import { NewSkillDialog } from "./NewSkillDialog";
import { ChalkLeeSplitDialog, MergeDialog, PdfSplitDialog } from "./CombineDialogs";
import { readChalkLeeArchiveMetadata } from "@chalklee/format";
import { WORKSPACE_ENTRY_DRAG_TYPE, writeWorkspaceEntryDrag } from "./drag";
import { outermostEntries, visibleTreeEntries, type VisibleTreeEntry } from "./selection";
import { useTreeFileViewport } from "./treeFileIcons";
import { workspaceFavoriteEntries } from "./favoriteEntries";
import { FavoriteStar, TreeDrawer, type WorkspaceTreeFavoriteList } from "./TreeFavorites";
import { drawerFolders, loadDrawerSection, saveDrawerSection, type DrawerSection } from "./drawer";
export { sortNodes } from "./sorting";

export interface WorkspaceTreeRevealRequest {
  id: number;
  path: string;
  /** False when the item opens for editing, so the editor keeps the focus. */
  focus?: boolean;
  /** The row under this kept entry in 收藏夹, not the tree's own. */
  kept?: string;
  /** The tree goes along with a tab: only while its file is the current one, leaving the focus where it is. */
  follow?: boolean;
}

interface WorkspaceTreeProps {
  root: WorkspaceDirectoryNode;
  expanded: Set<string>;
  activePath: string | null;
  query: string;
  /** Notes of saved ChalkLee documents by path: a search finds a document by its note too. */
  notes?: ReadonlyMap<string, string>;
  sort: WorkspaceTreeSort;
  revealRequest: WorkspaceTreeRevealRequest | null;
  creationControls?: WorkspaceTreeCreationControls;
  renameControls?: WorkspaceTreeRenameControls;
  fileActions?: WorkspaceTreeFileActions;
  /** `kept` is the entry kept under 收藏夹 that the row was picked under, so what follows shows there too. */
  onSelectPath?(path: string, kept?: string): void;
  onCreate?(kind: WorkspaceCreationKind, targetPath: string, options?: { template: "pick" }): void;
  onRefresh?(): void;
  onReveal?(path: string): void;
  onCopyPath?(path: string, relative: boolean): void;
  /** On another device: saves the entries there, a folder or several as a ZIP. */
  onDownload?(paths: string[]): void;
  onOpenBeside?(file: WorkspaceFileNode): void;
  onOpenInDefaultApp?(path: string): void;
  onSwitchWorkspace?(): void;
  conversion?: WorkspaceTreeConversion;
  favorites?: WorkspaceTreeFavorites;
  /** Favorites share the bottom drawer with archived questions and skills. */
  favoriteList?: WorkspaceTreeFavoriteList;
  /** Files whose conversion is actively running right now; their row icon spins instead of showing the file kind. */
  convertingPaths?: ReadonlySet<string>;
  /** Documents with pictures being redrawn, open or closed; their row icon spins as well. */
  redrawingPaths?: ReadonlySet<string>;
  /** Files dropped from outside the app, copied into the folder under the pointer. */
  onImport?(paths: string[], directoryPath: string): void;
  /** In a browser: files dropped from the device showing the page, which have no path on this computer. */
  onUpload?(files: File[], directoryPath: string): void;
  onToggle(path: string): void;
  onOpen(file: WorkspaceFileNode, newTab?: boolean): void;
}

export function WorkspaceTree({ root, expanded, activePath, query, notes, sort, revealRequest, creationControls, renameControls, fileActions, onSelectPath, onCreate, onRefresh, onReveal, onCopyPath, onDownload, onOpenBeside, onOpenInDefaultApp, onSwitchWorkspace, conversion, favorites, favoriteList, convertingPaths, redrawingPaths, onImport, onUpload, onToggle, onOpen }: WorkspaceTreeProps) {
  const iconPrefix = useId();
  const shellRef = useRef<HTMLDivElement>(null);
  const treeRef = useRef<HTMLElement>(null);
  const contextOriginRef = useRef<HTMLElement | null>(null);
  const contextIdRef = useRef(0);
  /** A finger held on a row opens its menu, as a right click does: touch screens give no right click (iOS gives none). */
  const pressRef = useRef<{ timer: number; x: number; y: number; target: EventTarget } | null>(null);
  const pressedAtRef = useRef(0);
  /** `nodes` holds several entries when the menu is for a selection; `kept` when it is for a row under 收藏夹. */
  const [contextMenu, setContextMenu] = useState<{ id: number; node: WorkspaceNode; nodes?: WorkspaceNode[]; kept?: boolean; skillsOnly?: boolean; x: number; y: number } | null>(null);
  const [newSkill, setNewSkill] = useState(false);
  const [pendingTrash, setPendingTrash] = useState<WorkspaceNode[] | null>(null);
  const [pendingCombine, setPendingCombine] = useState<{ merge: WorkspaceFileNode[] } | { split: WorkspaceFileNode } | null>(null);
  const [dropDirectory, setDropDirectory] = useState<string | null>(null);
  /** Entries dragged over the heading of 收藏夹, which would be kept rather than moved. */
  const [dropFavorites, setDropFavorites] = useState(false);
  /** The folder a drop lands in is shown under 收藏夹 rather than in the tree below. */
  const [dropInFavorites, setDropInFavorites] = useState(false);
  /** The entries being dragged within the tree; a drag's data cannot be read until it drops. */
  const [dragging, setDragging] = useState<WorkspaceNode[] | null>(null);
  /** Rows picked with Shift- or ⌘／Ctrl-click; empty while the tree only shows the open file. */
  const [selection, setSelection] = useState<readonly string[]>([]);
  const anchorRef = useRef<string | null>(null);
  const requestedQuery = query.trim();
  const deferredQuery = useDeferredValue(requestedQuery);
  // Keep typing responsive while a broad match is rendered. Clearing the
  // filter and entering a name restore the unfiltered tree immediately.
  const visibleQuery = creationControls || renameControls || !requestedQuery ? "" : deferredQuery;
  const renamingPath = renameControls?.node.path;
  const forceExpanded = Boolean(visibleQuery);
  const searchWords = useMemo(() => documentSearchWords(visibleQuery), [visibleQuery]);
  const folders = useMemo(() => drawerFolders(root), [root]);
  const showDrawer = Boolean(favoriteList && !visibleQuery);
  const [lastSection, setLastSection] = useState(loadDrawerSection);
  const namingPath = creationControls?.creation.directoryPath ?? renamingPath;
  const namingSection = creationControls?.creation.kept || renameControls?.kept ? "favorites"
    : namingPath ? folders.sectionOf(namingPath) : undefined;
  const section = namingSection ?? lastSection;
  const drawerOpen = Boolean(showDrawer && (favoriteList?.open || namingSection));
  const drawerRoot = drawerOpen && section !== "favorites" ? folders[section] : undefined;
  const matchedChildren = useMemo(() => {
    if (visibleQuery) return filterNodes(root.children, visibleQuery, renamingPath, notes);
    if (!showDrawer || (!folders.archive && !folders.skills)) return root.children;
    return root.children.filter(node => !folders.includes(node) || node.path === renamingPath);
  }, [root.children, visibleQuery, renamingPath, notes, showDrawer, folders]);
  const orderChildren = useMemo(() => {
    // Filtering and clearing the filter revisit the same unfiltered siblings.
    // Their natural order need only be checked once per sort and snapshot.
    const ordinary = new WeakMap<WorkspaceNode[], WorkspaceNode[]>();
    const filtered = new WeakMap<WorkspaceNode[], WorkspaceNode[]>();
    return (nodes: WorkspaceNode[], searching: boolean) => {
      const lists = searching ? filtered : ordinary;
      let ordered = lists.get(nodes);
      if (!ordered) {
        // A search has already filtered the whole tree. Otherwise only a level on screen needs filtering.
        const visible = searching ? nodes : nodes.filter(node => node.kind === "directory" || matchesTreeFile(node, [], renamingPath));
        ordered = sortWorkspaceSiblings(visible.length === nodes.length ? nodes : visible, sort);
        lists.set(nodes, ordered);
      }
      return ordered;
    };
  }, [sort, renamingPath]);
  const listChildren = useCallback((nodes: WorkspaceNode[]) => orderChildren(nodes, forceExpanded), [orderChildren, forceExpanded]);
  const visibleChildren = listChildren(matchedChildren);
  /** Rows under 收藏夹 are the kept entries themselves; its heading, and the space around them, keeps what is dropped on it. */
  const inFavorites = (element: Element) => Boolean(element.closest('.tree-favorites[data-section="favorites"] .tree-favorites-body'));
  const drawerSurface = (target: EventTarget) => Boolean((target as Element).closest(".tree-favorites") && !(target as Element).closest("[data-workspace-path]"));
  const acceptsFavorite = (target: EventTarget) => inFavorites(target as Element)
    || Boolean((target as Element).closest('[data-section-button="favorites"]'));
  /** The kept entry a row under 收藏夹 belongs to: the same folder may show under two kept entries. */
  const keptRootOf = (target: EventTarget) => (target as HTMLElement).closest<HTMLElement>("[data-kept-path]")?.dataset.keptPath;
  const favoritePaths = favoriteList?.paths;
  /** Kept entries show a filled star at the right of their rows, which takes them off; others show one on hover to keep them. */
  const starredPaths = useMemo(() => new Set(favoritePaths ?? []), [favoritePaths]);
  const starring = Boolean(favorites && favoriteList);
  const favoriteEntries = useMemo(() => favoritePaths?.length ? workspaceFavoriteEntries(root, favoritePaths, sort) : [], [root, favoritePaths, sort]);
  const drawerChildren = useMemo(() => {
    if (!drawerRoot) return [];
    if (section === "skills") return listChildren(drawerRoot.children);
    // Monthly archive documents are most useful newest first.
    return sortWorkspaceSiblings(folders.archives.flatMap(folder => folder.children).filter(node => node.kind === "directory" || matchesTreeFile(node, [], renamingPath)),
      { field: "name", direction: "descending" });
  }, [drawerRoot, section, listChildren, renamingPath, folders.archives]);
  const highlightName = useMemo(() => createTextHighlighter(searchWords), [searchWords]);
  // A name entered under 收藏夹 leaves the tree below as it is.
  const keptCreation = creationControls?.creation.kept, keptRename = renameControls?.kept;
  const creationPath = keptCreation ? undefined : creationControls?.creation.directoryPath;
  const visibleExpanded = useMemo(() => creationPath
    ? new Set([...expanded, ...(findWorkspaceDirectoryTrail(root, creationPath) ?? [])])
    : expanded, [root, expanded, creationPath]);
  const mainEntries = useMemo(() => visibleTreeEntries(visibleChildren, root.path, visibleExpanded, forceExpanded, listChildren),
    [visibleChildren, root.path, visibleExpanded, forceExpanded, listChildren]);
  const drawerEntries = useMemo(() => drawerRoot && visibleTreeEntries(drawerChildren, drawerRoot.path, visibleExpanded, false, listChildren),
    [drawerRoot, drawerChildren, visibleExpanded, listChildren]);
  const entriesFor = useCallback((path: string) => drawerEntries && drawerRoot && workspacePathContains(drawerRoot.path, path)
    ? drawerEntries : mainEntries, [drawerEntries, drawerRoot, mainEntries]);
  const { rows } = mainEntries;
  useLayoutEffect(() => {
    if (!forceExpanded && treeRef.current) return attachStickyFolders(treeRef.current);
  }, [forceExpanded, rows, renameControls?.id]);
  const largeTree = rows.length > 128;
  const windowFiles = rows.length > 1024 && typeof IntersectionObserver !== "undefined";
  const largeFilter = forceExpanded && largeTree && !windowFiles;
  const working = useMemo(() => [convertingPaths, redrawingPaths], [convertingPaths, redrawingPaths]);
  const nearbyFiles = useTreeFileViewport(treeRef, largeTree && !windowFiles ? rows : undefined, largeFilter, working);
  // Share the icon markup across rows of the same kind. Each row has its own SVG nodes.
  const fileIcon = useMemo(() => {
    const icons = new Map<DocumentKind, ReturnType<typeof documentFileIconReference>>();
    return (kind: DocumentKind) => {
      let icon = icons.get(kind);
      if (!icon) { icon = documentFileIconReference(kind, iconPrefix, largeTree && !largeFilter && !windowFiles); icons.set(kind, icon); }
      return icon;
    };
  }, [iconPrefix, largeTree, largeFilter, windowFiles]);
  // A selection keeps only what is shown, so a collapsed folder or a search never hides what an action would touch.
  const selected = useMemo(() => selection
    .map(path => entriesFor(path).byPath.get(path))
    .filter((entry): entry is VisibleTreeEntry => entry !== undefined)
    .sort((left, right) => left.index - right.index)
    .map(entry => entry.node), [entriesFor, selection]);
  const selectedPaths = useMemo(() => new Set(selected.map(node => node.path)), [selected]);
  const multiple = selected.length > 1;
  const clearSelection = useCallback(() => setSelection(current => current.length ? [] : current), []);
  useEffect(() => {
    if (selected.length !== selection.length) setSelection(selected.map(node => node.path));
  });
  useEffect(() => { clearSelection(); anchorRef.current = null; }, [root.path, clearSelection]);
  useEffect(() => { if (creationControls || renameControls) clearSelection(); }, [creationControls, renameControls, clearSelection]);

  const openDrawer = (next: DrawerSection) => {
    if (!favoriteList) return;
    setLastSection(next);
    if (next !== lastSection) saveDrawerSection(next);
    if (!favoriteList.open) favoriteList.onOpenChange(true);
  };
  useLayoutEffect(() => {
    if (namingSection) openDrawer(namingSection);
  }, [namingSection]);

  const closeContextMenu = useCallback((restoreFocus = false) => {
    setContextMenu(null);
    if (restoreFocus && contextOriginRef.current?.isConnected) contextOriginRef.current.focus({ preventScroll: true });
  }, []);

  useEffect(() => { closeContextMenu(); }, [root.path, expanded, query, sort, creationControls?.creation, renameControls?.id, closeContextMenu]);
  useEffect(() => {
    if (contextMenu && !findWorkspaceNode(root, contextMenu.node.path)) closeContextMenu();
  }, [root, contextMenu, closeContextMenu]);
  useEffect(() => { setPendingTrash(null); setPendingCombine(null); setNewSkill(false); }, [root.path]);
  useEffect(() => {
    if (pendingTrash?.some(node => !findWorkspaceNode(root, node.path))) setPendingTrash(null);
  }, [root, pendingTrash]);
  useEffect(() => {
    const files = !pendingCombine ? [] : "merge" in pendingCombine ? pendingCombine.merge : [pendingCombine.split];
    if (files.some(file => !findWorkspaceNode(root, file.path))) setPendingCombine(null);
  }, [root, pendingCombine]);

  function showContextMenu(target: EventTarget, point?: { x: number; y: number }) {
    const element = target as HTMLElement;
    if (element.closest(".workspace-tree-creation")) return;
    const header = element.closest<HTMLElement>("[data-section-button]");
    const key = header?.dataset.sectionButton;
    const folder = key === "archive" || key === "skills" ? folders[key] : undefined;
    // Before the first skill exists, the tab has no directory to manage.
    const skillsOnly = key === "skills" && !folder && Boolean(fileActions?.createSkill);
    if (drawerSurface(target) && !folder && !skillsOnly) return;
    const row = element.closest<HTMLElement>("[data-workspace-path]");
    const node = folder ?? (row ? findWorkspaceNode(root, row.dataset.workspacePath!) : root);
    if (!node) return;
    const origin = header ?? row ?? treeRef.current!;
    const rect = origin.getBoundingClientRect();
    contextOriginRef.current = origin;
    // Right-clicking within a selection acts on all of it; anywhere else, and under 收藏夹, drops the selection.
    const kept = inFavorites(element);
    if (!skillsOnly) onSelectPath?.(node.path, kept ? keptRootOf(element) : undefined);
    const nodes = !kept && multiple && selectedPaths.has(node.path) ? selected : undefined;
    if (!nodes) clearSelection();
    setContextMenu({ id: ++contextIdRef.current, node, nodes, kept, skillsOnly, x: point?.x ?? rect.left + 24, y: point?.y ?? rect.bottom });
  }

  /** Every move to the trash from the tree is confirmed first, for one entry or a selection. */
  const requestTrash = (nodes: WorkspaceNode[]) => setPendingTrash(outermostEntries(nodes));
  const contextFileActions = fileActions ? {
    ...fileActions, onTrash: requestTrash,
    ...(fileActions.merge ? { onMerge: (files: WorkspaceFileNode[]) => { clearSelection(); setPendingCombine({ merge: files }); } } : {}),
    ...(fileActions.split && fileActions.readForSplit ? { onSplit: (file: WorkspaceFileNode) => setPendingCombine({ split: file }) } : {})
  } : undefined;
  const naming = Boolean(creationControls || renameControls);
  // The name field goes with its row when the folder is closed or the entry is gone; the naming ends with it, or it
  // would hold back the menus, shortcuts and drops with nothing on show to finish or cancel.
  useEffect(() => {
    if (naming && !shellRef.current?.querySelector(".workspace-tree-creation")) (creationControls ?? renameControls)!.onCancel();
  });
  const contextFavorites = favorites ? { ...favorites, onSet: (nodes: WorkspaceNode[], favorite: boolean) => { clearSelection(); favorites.onSet(nodes, favorite); } } : undefined;
  const contextConversion = conversion?.onConvertEntries ? { ...conversion, onConvertEntries: (nodes: WorkspaceNode[]) => { clearSelection(); conversion.onConvertEntries!(outermostEntries(nodes)); },
    onJoinEntries: conversion.onJoinEntries && ((files: WorkspaceFileNode[]) => { clearSelection(); conversion.onJoinEntries!(files); }),
    countEntries: (nodes: WorkspaceNode[]) => conversion.countEntries?.(outermostEntries(nodes)) ?? 0 } : conversion;
  // Picked together, a folder and something in it are packed once, in the folder.
  const contextDownload = onDownload ? (paths: string[]) => {
    clearSelection();
    onDownload(outermostEntries(paths.map(path => findWorkspaceNode(root, path)).filter((node): node is WorkspaceNode => Boolean(node))).map(node => node.path));
  } : undefined;
  const startSkill = () => { clearSelection(); setNewSkill(true); };
  const disableSkill = naming || fileActions?.busy;
  const contextItems = !contextMenu || contextMenu.skillsOnly ? [] : contextMenu.nodes
    ? workspaceSelectionMenuItems({ nodes: contextMenu.nodes, naming, fileActions: contextFileActions, conversion: contextConversion, favorites: contextFavorites, onDownload: contextDownload })
    : workspaceContextMenuItems({ root, node: contextMenu.node, naming, fileActions: contextFileActions, onOpen, onOpenBeside, onOpenInDefaultApp, onCreate, onRefresh, onReveal, onCopyPath, onDownload: contextDownload, onSwitchWorkspace, conversion, favorites });
  if (fileActions?.createSkill && contextMenu && !contextMenu.nodes && (contextMenu.skillsOnly || contextMenu.node === folders.skills)) {
    contextItems.unshift({ value: "create-skill", label: "新建技能", icon: <Plus size={14} />, disabled: disableSkill, onSelect: startSkill });
  }
  const endPress = () => { if (pressRef.current) window.clearTimeout(pressRef.current.timer); pressRef.current = null; };

  /** Plain clicks open as before; Shift picks a run of rows from the last one clicked, ⌘／Ctrl adds or removes one. */
  const clickRow = ({ node, index }: VisibleTreeEntry, event: React.MouseEvent) => {
    const { rows, byPath: rowsByPath } = entriesFor(node.path);
    if (event.shiftKey) {
      event.preventDefault();
      const anchor = anchorRef.current ?? activePath;
      const from = (anchor ? rowsByPath.get(anchor)?.index : undefined) ?? index;
      setSelection(rows.slice(Math.min(from, index), Math.max(from, index) + 1).map(item => item.path));
      return;
    }
    if (window.chalkLee.platform === "darwin" ? event.metaKey : event.ctrlKey) {
      // The open file counts as already selected, as the one highlighted row.
      const current = selection.length ? selection.filter(path => rowsByPath.has(path)) : activePath && activePath !== node.path && rowsByPath.has(activePath) ? [activePath] : [];
      setSelection(current.includes(node.path) ? current.filter(path => path !== node.path) : [...current, node.path]);
      anchorRef.current = node.path;
      return;
    }
    clearSelection();
    anchorRef.current = node.path;
    const skill = (event.target as Element).closest("[data-skill-path]") && !(event.target as Element).closest(".lucide-chevron-down") && skillPackageFile(node);
    if (skill) { onSelectPath?.(skill.path); onOpen(skill); return; }
    onSelectPath?.(node.path);
    if (node.kind === "file") onOpen(node);
    else {
      if (treeRef.current?.contains(event.target as Element)) anchorPinnedFolder(treeRef.current, event.target as Element);
      onToggle(node.path);
    }
  };

  const importing = Boolean((onImport || onUpload) && !fileActions?.busy && !creationControls && !renameControls);
  /** The folder a drop at this point lands in: a folder row itself, a file's folder, or the workspace. */
  const dropTarget = (target: EventTarget) => {
    const row = (target as HTMLElement).closest<HTMLElement>("[data-workspace-path]");
    const path = row?.dataset.workspacePath;
    // Rows under 收藏夹 are not among the tree's rows; their folder comes from the workspace itself.
    if (path && inFavorites(row!)) return workspaceCreationDirectory(root, path).path;
    const entry = path ? entriesFor(path).byPath.get(path) : undefined;
    if (!entry) return root.path;
    return entry.node.kind === "directory" ? entry.node.path : entry.parentPath;
  };

  const moving = Boolean(fileActions && !fileActions.busy && !creationControls && !renameControls);
  /** Where a moving entry may land: not where it already is, and a folder not into itself. */
  const alreadyIn = (node: WorkspaceNode, directory: string) => sameWorkspaceDirectory(node.path, `${directory}/${node.name}`);
  /** Several entries move when none would go into itself; those already in the folder stay put. */
  const dragDestinations = useMemo(() => new Map<string, boolean>(), [dragging]);
  const canMoveInto = (directory: string) => {
    if (!dragging) return false;
    let allowed = dragDestinations.get(directory);
    if (allowed === undefined) {
      allowed = dragging.some(node => !alreadyIn(node, directory))
        && !dragging.some(node => node.kind === "directory" && workspacePathContains(node.path, directory));
      dragDestinations.set(directory, allowed);
    }
    return allowed;
  };
  const endDrag = () => { setDragging(null); setDropDirectory(null); setDropFavorites(false); setDropInFavorites(false); };
  const favoritesToAdd = () => dragging && favorites ? dragging.filter(node => !favorites.has(node.path)) : [];
  const toggleRef = useRef(onToggle);
  toggleRef.current = onToggle;
  const favoriteToggleRef = useRef(favoriteList?.onToggle);
  favoriteToggleRef.current = favoriteList?.onToggle;
  const keptExpanded = favoriteList?.expanded;
  const rowState: TreeRowState = {
    windowFiles, revealPath: revealRequest?.kept ? undefined : revealRequest?.path,
    expanded: visibleExpanded, activePath: selection.length ? null : activePath, selectedPaths,
    contextPath: contextMenu && !contextMenu.nodes && !contextMenu.kept ? contextMenu.node.path : undefined,
    dropPath: dropInFavorites ? null : dropDirectory, cutPath: fileActions?.clipboard?.operation === "cut" ? fileActions.clipboard.path : undefined,
    convertingPaths, redrawingPaths, renameControls: keptRename ? undefined : renameControls, creationControls: keptCreation ? undefined : creationControls,
    forceExpanded, listChildren, highlightName, searchWords, notes, nearbyFiles, fileIcon, starredPaths, starring
  };
  // Under 收藏夹 folders open apart from the tree, and the few icons are drawn at once.
  const keptFileIcon = useMemo(() => {
    const icons = new Map<DocumentKind, ReturnType<typeof documentFileIconReference>>();
    return (kind: DocumentKind) => {
      let icon = icons.get(kind);
      if (!icon) { icon = documentFileIconReference(kind, iconPrefix, false); icons.set(kind, icon); }
      return icon;
    };
  }, [iconPrefix]);
  const keptRowState: TreeRowState = {
    ...rowState, revealPath: revealRequest?.kept ? revealRequest.path : undefined, expanded: keptExpanded ?? NO_PATHS, activePath, selectedPaths: NO_PATHS,
    contextPath: contextMenu?.kept ? contextMenu.node.path : undefined, dropPath: dropInFavorites ? dropDirectory : null,
    renameControls: undefined, creationControls: undefined, forceExpanded: false, nearbyFiles: undefined, fileIcon: keptFileIcon
  };
  /** A name being entered under 收藏夹 shows under the kept entry it was started from, once. */
  const keptStateOf = (path: string): TreeRowState => keptCreation !== path && keptRename !== path ? keptRowState : {
    ...keptRowState, creationControls: keptCreation === path ? creationControls : undefined, renameControls: keptRename === path ? renameControls : undefined
  };
  // Hovering a closed folder while moving opens it, so deeper folders can be reached; under 收藏夹 it opens there.
  useEffect(() => {
    const open = dropInFavorites ? keptExpanded : expanded;
    if (!dragging || !dropDirectory || dropDirectory === root.path || open?.has(dropDirectory)) return;
    const timer = window.setTimeout(() => (dropInFavorites ? favoriteToggleRef.current : toggleRef.current)?.(dropDirectory), 700);
    return () => window.clearTimeout(timer);
  }, [dragging, dropDirectory, dropInFavorites, expanded, keptExpanded, root.path]);

  useEffect(() => {
    if (!revealRequest || creationControls || renameControls) return;
    // Shown again later, the tree does not go back to a tab left since.
    if (revealRequest.follow && revealRequest.path !== activePath) return;
    const destination = revealRequest.kept ? "favorites" : folders.sectionOf(revealRequest.path);
    if (destination && showDrawer) openDrawer(destination);
    const frame = window.requestAnimationFrame(() => {
      // The row in the tree itself, or under 收藏夹 the one under the kept entry asked for.
      const target = Array.from(shellRef.current?.querySelectorAll<HTMLElement>("[data-workspace-path]") ?? [])
        .find((element) => element.dataset.workspacePath === revealRequest.path
          && (revealRequest.kept ? inFavorites(element) && keptRootOf(element) === revealRequest.kept : !inFavorites(element)));
      if (!target) return;
      if (revealRequest.follow) {
        // A row in sight stays put; one brought from elsewhere shows with its neighbours, at once: a smooth scroll past
        // thousands of files would still be under way when the teacher looks.
        revealTreeRow(target, { block: "center", inline: "nearest", behavior: "instant" });
        return;
      }
      revealTreeRow(target, { block: "nearest", inline: "nearest", behavior: "smooth" });
      if (revealRequest.focus !== false) target.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [revealRequest, creationControls, renameControls]);

  return (
    <><div ref={shellRef} className="workspace-tree-shell" onDragStart={event => {
      const row = (event.target as HTMLElement).closest<HTMLElement>("[data-workspace-path]");
      const node = row ? findWorkspaceNode(root, row.dataset.workspacePath!) : null;
      if (!node || node.path === root.path) return;
      const nodes = multiple && selectedPaths.has(node.path) ? outermostEntries(selected) : [node];
      if (nodes.length === 1) clearSelection();
      writeWorkspaceEntryDrag(event.dataTransfer, nodes.map(item => ({ path: item.path, name: item.name, kind: item.kind === "directory" ? "directory" : item.extension })));
      setDragging(nodes);
    }} onDragEnd={endDrag} onPointerDown={event => {
      endPress();
      if (event.pointerType !== "touch" || !(event.target as HTMLElement).closest("[data-workspace-path]")) return;
      const press = { x: event.clientX, y: event.clientY, target: event.target, timer: 0 };
      press.timer = window.setTimeout(() => {
        pressRef.current = null;
        pressedAtRef.current = Date.now();
        showContextMenu(press.target, { x: press.x, y: press.y });
      }, 500);
      pressRef.current = press;
    }} onPointerMove={event => {
      const press = pressRef.current;
      if (press && Math.hypot(event.clientX - press.x, event.clientY - press.y) > 10) endPress();
    }} onPointerUp={endPress} onPointerCancel={endPress} onTouchEnd={event => {
      // Lifting the finger after the menu opened: no tap follows to open the row or take focus from the menu.
      if (Date.now() - pressedAtRef.current < 800) event.preventDefault();
    }} onDragOver={event => {
      if (drawerSurface(event.target)) {
        setDropDirectory(null);
        const adding = acceptsFavorite(event.target) && event.dataTransfer.types.includes(WORKSPACE_ENTRY_DRAG_TYPE) && favoritesToAdd().length > 0;
        setDropFavorites(adding);
        if (adding) { event.preventDefault(); event.dataTransfer.dropEffect = "move"; }
        return;
      }
      setDropFavorites(false);
      setDropInFavorites(inFavorites(event.target as HTMLElement));
      if (dragging && event.dataTransfer.types.includes(WORKSPACE_ENTRY_DRAG_TYPE)) {
        const directory = dropTarget(event.target);
        if (!moving || !canMoveInto(directory)) { setDropDirectory(null); return; }
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        setDropDirectory(directory);
        return;
      }
      if (!importing || !event.dataTransfer.types.includes("Files")) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
      setDropDirectory(dropTarget(event.target));
    }} onDragLeave={event => {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) { setDropDirectory(null); setDropFavorites(false); setDropInFavorites(false); }
    }} onDrop={event => {
      if (drawerSurface(event.target)) {
        const adding = acceptsFavorite(event.target) && event.dataTransfer.types.includes(WORKSPACE_ENTRY_DRAG_TYPE) ? favoritesToAdd() : [];
        if (adding.length) { event.preventDefault(); contextFavorites!.onSet(adding, true); }
        endDrag();
        return;
      }
      if (dragging && event.dataTransfer.types.includes(WORKSPACE_ENTRY_DRAG_TYPE)) {
        event.preventDefault();
        const directory = dropTarget(event.target);
        endDrag();
        if (moving && canMoveInto(directory)) {
          clearSelection();
          // What is moved shows where it was dropped: under 收藏夹 when dropped on a folder there.
          onSelectPath?.(directory, inFavorites(event.target as HTMLElement) ? keptRootOf(event.target) : undefined);
          fileActions!.onMove(dragging.filter(node => !alreadyIn(node, directory)), directory);
        }
        return;
      }
      if (!importing || !event.dataTransfer.types.includes("Files")) return;
      event.preventDefault();
      setDropDirectory(null);
      const files = Array.from(event.dataTransfer.files);
      const paths = files.map(file => window.chalkLee.pathForFile(file)).filter(Boolean);
      if (paths.length) onImport?.(paths, dropTarget(event.target));
      else if (files.length) onUpload?.(files, dropTarget(event.target));
    }} onClick={event => {
      if (Date.now() - pressedAtRef.current < 800) { event.preventDefault(); return; }
      const target = event.target as HTMLElement;
      // The star keeps the row's entry or takes it off, and does not open it.
      if (target.closest(".tree-row-star")) {
        const path = target.closest<HTMLElement>("[data-workspace-path]")?.dataset.workspacePath;
        const node = path ? findWorkspaceNode(root, path) : null;
        if (node && contextFavorites) contextFavorites.onSet([node], !contextFavorites.has(node.path));
        return;
      }
      if (target.closest(".workspace-tree-creation") || drawerSurface(target)) return;
      if (inFavorites(target)) {
        // Under 收藏夹 a folder opens in place and a file opens, as in the tree but apart from its selection.
        const path = target.closest<HTMLElement>("[data-workspace-path]")?.dataset.workspacePath;
        const node = path ? findWorkspaceNode(root, path) : null;
        if (!node) return;
        clearSelection();
        onSelectPath?.(node.path, keptRootOf(target));
        if (node.kind === "file") onOpen(node);
        else favoriteList?.onToggle(node.path);
        return;
      }
      const path = target.closest<HTMLElement>("[data-workspace-path]")?.dataset.workspacePath;
      const row = path ? entriesFor(path).byPath.get(path) : undefined;
      if (row) clickRow(row, event);
      else { clearSelection(); onSelectPath?.(root.path); }
    }} onMouseDown={event => {
      if (event.button === 1 && (event.target as HTMLElement).closest("button.tree-file")) event.preventDefault();
    }} onAuxClick={event => {
      if (event.button !== 1) return;
      const path = (event.target as HTMLElement).closest<HTMLElement>("button.tree-file")?.dataset.workspacePath;
      const file = path ? findWorkspaceNode(root, path) : undefined;
      if (file?.kind === "file") onOpen(file, true);
    }} onContextMenu={event => {
      if ((event.target as HTMLElement).closest(".workspace-tree-creation")) return;
      event.preventDefault(); event.stopPropagation();
      endPress();
      if (Date.now() - pressedAtRef.current < 800) return;
      showContextMenu(event.target, event.clientX || event.clientY ? { x: event.clientX, y: event.clientY } : undefined);
    }} onKeyDown={event => {
      if ((event.target as HTMLElement).closest(".workspace-tree-creation")) return;
      if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
        event.preventDefault(); event.stopPropagation(); showContextMenu(event.target); return;
      }
      if (drawerSurface(event.target) || !fileActions || fileActions.busy || creationControls || renameControls || event.nativeEvent.isComposing || event.altKey) return;
      const row = (event.target as HTMLElement).closest<HTMLElement>("[data-workspace-path]");
      const node = row ? findWorkspaceNode(root, row.dataset.workspacePath!) : root;
      if (!node) return;
      if (row?.dataset.skillPath && (event.key === "ArrowRight" || event.key === "ArrowLeft")) {
        event.preventDefault();
        if (expanded.has(node.path) !== (event.key === "ArrowRight")) onToggle(node.path);
        return;
      }
      const primary = event.metaKey || event.ctrlKey;
      const key = event.key.toLowerCase();
      const mac = window.chalkLee.platform === "darwin";
      const trashKey = (mac && primary && key === "backspace") || (!mac && key === "delete");
      if (key === "escape" && selection.length) { event.preventDefault(); event.stopPropagation(); clearSelection(); return; }
      // Several selected rows: only moving them to the trash applies to all; one-entry shortcuts do nothing rather than pick one.
      if (multiple && (trashKey || (primary && ["c", "x", "d"].includes(key)) || key === "f2")) {
        event.preventDefault(); event.stopPropagation();
        if (trashKey) requestTrash(selected);
        return;
      }
      let action: (() => void) | undefined;
      if (primary && key === "v" && canPasteWorkspaceEntry(fileActions.clipboard, workspaceCreationDirectory(root, node.path).path)) action = () => fileActions.onPaste(workspaceCreationDirectory(root, node.path).path);
      if (key === "escape" && fileActions.clipboard?.operation === "cut") action = fileActions.onCancelCut;
      if (node.path !== root.path) {
        if (primary && (key === "c" || key === "x")) action = () => fileActions.onCopy(node, key === "c" ? "copy" : "cut");
        if (primary && key === "d") action = () => fileActions.onDuplicate(node);
        if (key === "f2") action = () => fileActions.onRename(node);
        if (trashKey) action = () => requestTrash([node]);
      }
      if (!action) return;
      event.preventDefault(); event.stopPropagation();
      // A shortcut on a row under 收藏夹 shows its result there, as for a click.
      if (row && inFavorites(row)) onSelectPath?.(node.path, keptRootOf(row));
      action();
    }}>
      <DocumentFileIconSprite prefix={iconPrefix} />
      <SidebarOverlayScrollArea ref={treeRef} as="nav" className={`workspace-tree${dropDirectory === root.path ? " drop-target" : ""}`} ariaLabel="文件夹目录" tabIndex={0}>
        {!keptCreation && creationControls?.creation.directoryPath === root.path ? <WorkspaceTreeCreateRow key={creationControls.creation.id} {...creationControls} depth={0} /> : null}
        <TreeRows nodes={visibleChildren} {...rowState} />
        {visibleChildren.length === 0 && !creationControls && (forceExpanded || !showDrawer || (!folders.archive && !folders.skills)) ? <div className="tree-empty">没有找到 ChalkLee、Word、PDF 或 Markdown</div> : null}
      </SidebarOverlayScrollArea>
      {showDrawer && favoriteList ? <TreeDrawer key={root.path} section={section} open={drawerOpen}
        count={section === "favorites" ? favoriteEntries.length : drawerChildren.length}
        expanded={section === "favorites" ? favoriteList.expanded : visibleExpanded} dropTarget={dropFavorites}
        onSelect={next => {
          clearSelection();
          if (drawerOpen && next === section) favoriteList.onOpenChange(false);
          else openDrawer(next);
        }} onDockedChange={favoriteList.onDockedChange}>
        {section === "favorites" ? favoriteEntries.length
          ? favoriteEntries.map(({ node, place, relative }) => node.kind === "directory"
            ? <TreeFolder key={node.id} node={node} depth={0} state={keptStateOf(node.path)} place={place} skills={relative === SKILLS_FOLDER} kept />
            : <KeptFileRow key={node.id} node={node} place={place} state={keptStateOf(node.path)} />)
          : <div className="tree-drawer-empty">还没有收藏</div>
        : <>
          {section === "archive" && fileActions?.onSearchArchive && drawerChildren.length > 0 &&
            <button type="button" className="tree-new-skill" onClick={fileActions.onSearchArchive}>
              <Search size={14} aria-hidden="true" />搜索归档题目
            </button>}
          {section === "skills" && fileActions?.createSkill && <button type="button" className="tree-new-skill" disabled={disableSkill}
            onClick={startSkill}><Plus size={15} aria-hidden="true" />新建技能</button>}
          {drawerRoot && creationControls && creationPath === drawerRoot.path
            ? <WorkspaceTreeCreateRow key={creationControls.creation.id} {...creationControls} depth={0} />
            : !drawerChildren.length && (section === "archive" || !fileActions?.createSkill) && <div className="tree-drawer-empty">{section === "archive" ? "归档后，删掉原文档也能搜到这些题。" : "还没有技能"}</div>}
          <TreeRows nodes={drawerChildren} {...rowState} archive={section === "archive"} skillList={section === "skills"} windowFiles={false} nearbyFiles={undefined} fileIcon={keptFileIcon} />
        </>}
      </TreeDrawer> : null}
    </div>
    {contextMenu && contextItems.length > 0 ? <AppContextMenu key={contextMenu.id} x={contextMenu.x} y={contextMenu.y} label={contextMenu.nodes ? `所选 ${contextMenu.nodes.length} 项的操作` : `${contextMenu.skillsOnly ? SKILLS_FOLDER : contextMenu.node.name}的操作`} items={contextItems} onClose={closeContextMenu} /> : null}
    {newSkill && fileActions?.createSkill && <NewSkillDialog onCreate={fileActions.createSkill} onClose={() => setNewSkill(false)} />}
    {pendingTrash ? <TrashDialog root={root} entries={pendingTrash} onClose={() => setPendingTrash(null)} onConfirm={(keepQuestions, preview, selected) => {
      clearSelection();
      if (preview) fileActions?.onTrash(pendingTrash, keepQuestions, preview, selected);
      else fileActions?.onTrash(pendingTrash, keepQuestions);
      setPendingTrash(null);
    }} /> : null}
    {pendingCombine && fileActions ? "merge" in pendingCombine
      ? <MergeDialog root={root} files={pendingCombine.merge} onClose={() => setPendingCombine(null)}
        onConfirm={async (paths, name) => { await fileActions.merge!(paths, name); setPendingCombine(null); }} />
      : pendingCombine.split.extension === "pdf"
        ? <PdfSplitDialog file={pendingCombine.split} load={() => fileActions.readForSplit!(pendingCombine.split.path)} onClose={() => setPendingCombine(null)}
          onConfirm={async parts => { await fileActions.split!(pendingCombine.split.path, parts); setPendingCombine(null); }} />
        : <ChalkLeeSplitDialog file={pendingCombine.split} onClose={() => setPendingCombine(null)}
          load={async () => (await readChalkLeeArchiveMetadata(await fileActions.readForSplit!(pendingCombine.split.path))).document}
          onConfirm={async parts => { await fileActions.split!(pendingCombine.split.path, parts); setPendingCombine(null); }} /> : null}</>
  );
}

interface TreeRowState {
  windowFiles: boolean;
  archive?: boolean;
  skillList?: boolean;
  revealPath?: string;
  expanded: ReadonlySet<string>;
  activePath: string | null;
  selectedPaths: ReadonlySet<string>;
  contextPath?: string;
  dropPath?: string | null;
  cutPath?: string;
  convertingPaths?: ReadonlySet<string>;
  redrawingPaths?: ReadonlySet<string>;
  renameControls?: WorkspaceTreeRenameControls;
  creationControls?: WorkspaceTreeCreationControls;
  forceExpanded: boolean;
  listChildren(children: WorkspaceNode[]): WorkspaceNode[];
  highlightName: ReturnType<typeof createTextHighlighter>;
  searchWords: readonly string[];
  notes?: ReadonlyMap<string, string>;
  nearbyFiles?: ReadonlySet<string>;
  fileIcon(kind: DocumentKind): ReturnType<typeof documentFileIconReference>;
  /** Kept entries, whose star is filled. */
  starredPaths: ReadonlySet<string>;
  /** Whether rows offer the star at all. */
  starring: boolean;
}

const FILES_PER_GROUP = 64;
const FILES_PER_SECTION = 1024;
const NO_PATHS: ReadonlySet<string> = new Set();

type TreeRowsProps = { nodes: WorkspaceNode[]; depth?: number } & TreeRowState;

// Keep a single viewport observer per scroll area, including the separate favorites tree.
const fileGroupObservers = new WeakMap<Element, IntersectionObserver>();
const fileGroupVisibility = new WeakMap<Element, (near: boolean) => void>();
function observeFileGroup(group: HTMLElement, onChange: (near: boolean) => void) {
  const root = group.closest(".sidebar-overlay-scroll-area");
  if (!root) return;
  let observer = fileGroupObservers.get(root);
  if (!observer) {
    observer = new IntersectionObserver(entries => {
      for (const entry of entries) fileGroupVisibility.get(entry.target)?.(entry.isIntersecting);
    }, { root, rootMargin: "800px 0px" });
    fileGroupObservers.set(root, observer);
  }
  fileGroupVisibility.set(group, onChange);
  observer.observe(group);
  return () => { observer.unobserve(group); fileGroupVisibility.delete(group); };
}

function FileGroup({ nodes, depth, ...state }: TreeRowsProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  const [tabTarget, setTabTarget] = useState<string>();
  const [focused, setFocused] = useState(false);
  const [dragging, setDragging] = useState(false);
  useLayoutEffect(() => ref.current ? observeFileGroup(ref.current, setNear) : undefined, []);
  const noteCount = useMemo(() => {
    if (!state.forceExpanded || !state.notes?.size) return 0;
    return nodes.reduce((count, node) => {
      const note = state.notes!.get(node.path);
      return note && matchDocumentSearch(state.searchWords, node.name, note).note ? count + 1 : count;
    }, 0);
  }, [nodes, state.forceExpanded, state.notes, state.searchWords]);
  const pin = (state.revealPath || state.renameControls) && nodes.some(node =>
    node.path === state.revealPath || node.path === state.renameControls?.node.path);
  const mounted = near || focused || dragging || pin;
  const height = `calc(${nodes.length} * var(--cm-tree-row-height) + ${noteCount} * (var(--cm-tree-note-line-height) + var(--cm-tree-note-padding)))`;
  return <div ref={ref} style={mounted ? undefined : { height }}
    tabIndex={mounted ? undefined : 0}
    onFocusCapture={event => {
      if (event.target !== ref.current) { setFocused(true); return; }
      // Native Tab can enter an unmounted group from either end.
      const fromBelow = event.relatedTarget instanceof Node && Boolean(ref.current!.compareDocumentPosition(event.relatedTarget) & Node.DOCUMENT_POSITION_FOLLOWING);
      flushSync(() => {
        setFocused(true);
        if (nodes.length > FILES_PER_GROUP) setTabTarget(nodes[fromBelow ? nodes.length - 1 : 0].path);
      });
      const buttons = ref.current!.querySelectorAll<HTMLElement>("button.tree-file");
      buttons[fromBelow ? buttons.length - 1 : 0]?.focus();
      setTabTarget(undefined);
    }}
    onBlurCapture={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFocused(false); }}
    onDragStartCapture={() => setDragging(true)} onDragEndCapture={() => setDragging(false)}>
    {mounted && (nodes.length > FILES_PER_GROUP
      ? <TreeRows nodes={nodes} depth={depth} {...state} windowFiles revealPath={tabTarget ?? state.revealPath} />
      : <TreeRowsContent nodes={nodes} depth={depth} {...state} />)}
  </div>;
}

const TreeRows = memo(function TreeRows({ nodes, depth = 0, ...state }: TreeRowsProps) {
  const groups = useMemo(() => {
    // A kept folder can expand independently of the main tree.
    if (!state.windowFiles && !(nodes.length > 1024 && typeof IntersectionObserver !== "undefined")) return null;
    const first = nodes.findIndex(node => node.kind === "file");
    if (first < 0) return null;
    const files: WorkspaceNode[][] = [];
    // Keep the first screen one observation away. Only nearby sections of a
    // large folder need individual file groups, each with its own observer.
    const sections = nodes.length - first > 4 * FILES_PER_SECTION;
    for (let start = first; start < nodes.length;) {
      const size = sections && start >= first + 2 * FILES_PER_GROUP ? FILES_PER_SECTION : FILES_PER_GROUP;
      files.push(nodes.slice(start, start + size));
      start += size;
    }
    return { folders: nodes.slice(0, first), files };
  }, [nodes, state.windowFiles]);
  if (!groups) return <TreeRowsContent nodes={nodes} depth={depth} {...state} />;
  return <>{groups.folders.map(node => node.kind === "directory" && <TreeFolder key={node.id} node={node} depth={depth} state={state} />)}
    {groups.files.map(files => <FileGroup key={files[0].id} nodes={files} depth={depth} {...state} />)}</>;
});

const TreeRowsContent = memo(function TreeRowsContent({ nodes, depth = 0, ...state }: TreeRowsProps) {
  const { activePath, selectedPaths, contextPath, cutPath, convertingPaths, redrawingPaths, renameControls, highlightName, searchWords, notes, nearbyFiles, forceExpanded, fileIcon, starredPaths, starring } = state;
  const showAllIcons = nearbyFiles === undefined;
  const monthlyFiles = state.archive && depth === 0;
  // Keep stable elements and keys for ordinary files while selection or a folder's drop target changes.
  const plainFiles = useMemo(() => nodes.map(node => node.kind === "file"
    ? <TreeFileRow key={node.id} path={node.path} name={forceExpanded && node.skill?.displayName ? node.skill.displayName : node.name} extension={node.extension} star={starring} icon={showAllIcons ? fileIcon(node.extension) : undefined}
      month={monthlyFiles ? archiveVolumeName(node.name)?.title : undefined} />
    : null), [nodes, fileIcon, showAllIcons, starring, monthlyFiles, forceExpanded]);
  const files = useMemo(() => plainFiles.map((row, index) => {
    if (!row) return null;
    const node = nodes[index];
    if (node.kind !== "file") return null;
    const { path } = node;
    if (renameControls?.node.path === path) return <WorkspaceTreeRenameRow key={row.key} {...renameControls} depth={depth} />;
    const active = activePath === path, selected = selectedPaths.has(path), contextTarget = contextPath === path;
    const cut = Boolean(cutPath && workspacePathContains(cutPath, path));
    const converting = Boolean(convertingPaths?.has(path)), redrawing = !converting && Boolean(redrawingPaths?.has(path));
    const near = !nearbyFiles || nearbyFiles.has(path);
    const mark = forceExpanded && near ? highlightName : undefined;
    // A document found by its note shows the part of the note that matched.
    const noteText = forceExpanded ? notes?.get(path) : undefined;
    const note = noteText && matchDocumentSearch(searchWords, node.name, noteText).note ? documentNoteExcerpt(noteText, searchWords) : undefined;
    const starred = starredPaths.has(path);
    if (!active && !selected && !contextTarget && !cut && !converting && !redrawing && !mark && !note && !starred) return row;
    return cloneElement(row, {
      active, selected, contextTarget, cut, converting, redrawing, highlightName: mark, note, starred,
      icon: near ? fileIcon(node.extension) : undefined
    });
  }), [nodes, plainFiles, activePath, selectedPaths, contextPath, cutPath, convertingPaths, redrawingPaths, renameControls, forceExpanded, highlightName, searchWords, notes, nearbyFiles, fileIcon, starredPaths, depth]);

  // Siblings are sorted with folders first. Wide lists keep their native buttons
  // and tab order while the browser lays out only nearby groups of file rows.
  const firstFile = nodes[0]?.kind === "directory" ? files.findIndex(Boolean) : 0;
  const folderCount = firstFile < 0 ? nodes.length : firstFile;
  const folders = nodes.slice(0, folderCount).map(node => node.kind === "directory"
    ? <TreeFolder key={node.id} node={node} depth={depth} state={state} /> : null);
  if (files.length - folderCount <= FILES_PER_GROUP * 2) return <>{folders}{files.slice(folderCount)}</>;
  const renameIndex = renameControls ? nodes.findIndex(node => node.path === renameControls.node.path) : -1;
  const groups = [];
  for (let start = folderCount; start < files.length; start += FILES_PER_GROUP) {
    const end = Math.min(start + FILES_PER_GROUP, files.length);
    const renaming = renameIndex >= start && renameIndex < end;
    groups.push(<div key={start - folderCount} className={renaming ? undefined : "tree-file-group"} style={{ "--tree-file-rows": end - start } as React.CSSProperties}>
      {files.slice(start, end)}
    </div>);
  }
  return <>{folders}{groups}</>;
});

/** `kept` marks a folder kept under 收藏夹: `place` tells apart those of the same name, `skills` marks the workspace's skills folder there. */
function TreeFolder({ node, depth, state, place, skills, kept }: { node: WorkspaceDirectoryNode; depth: number; state: TreeRowState; place?: string; skills?: boolean; kept?: boolean }) {
  const { expanded, selectedPaths, contextPath, dropPath, cutPath, renameControls, creationControls, forceExpanded, highlightName } = state;
  const renaming = renameControls?.node.path === node.path;
  const cut = Boolean(cutPath && workspacePathContains(cutPath, node.path));
  const entry = state.skillList ? skillPackageFile(node) : undefined;
  const title = entry?.skill?.displayName ?? node.name;
  const selected = selectedPaths.has(node.path) || Boolean(entry && !expanded.has(node.path) && state.activePath === entry.path);
  const contextTarget = contextPath === node.path;
  const isOpen = forceExpanded || expanded.has(node.path);
  const starred = state.starredPaths.has(node.path);
  return (
    <section className={`tree-folder${dropPath === node.path ? " drop-target" : ""}`} style={{ "--tree-depth": depth } as React.CSSProperties} data-kept-path={kept ? node.path : undefined}>
      {renaming ? <WorkspaceTreeRenameRow {...renameControls!} depth={depth} open={isOpen} /> : <button
        type="button"
        className={`tree-folder-label tree-folder-button${selected ? " selected" : ""}${contextTarget ? " context-target" : ""}${cut ? " tree-cut" : ""}`}
        data-workspace-path={node.path} data-skill-path={entry?.path}
        draggable
        aria-expanded={isOpen}
        aria-label={place ? `${title}，在“${place}”中` : starred ? `${title}，已收藏` : undefined}
        aria-description={entry ? "打开技能，按左右方向键收起或展开文件夹" : undefined}
      >
        <ChevronDown size={13} className={isOpen ? "" : "collapsed"} />
        <WorkspaceFolderIcon open={isOpen} skills={skills ?? (!!entry || depth === 0 && node.name === SKILLS_FOLDER)} />
        <strong data-overflow-tooltip={title}>{highlightName(title)}</strong>
        {place ? <em className="tree-row-place">{place}</em> : null}
        {state.starring ? <TreeRowStar starred={starred} /> : null}
      </button>}
      {isOpen ? (
        <div className="tree-folder-children" style={{ "--tree-depth": depth + 1 } as React.CSSProperties}>
          {creationControls?.creation.directoryPath === node.path ? <WorkspaceTreeCreateRow key={creationControls.creation.id} {...creationControls} depth={depth + 1} /> : null}
          <TreeRows nodes={state.listChildren(node.children)} depth={depth + 1} {...state} />
        </div>
      ) : null}
    </section>
  );
}

const TreeFileRow = memo(function TreeFileRow({ path, name, month, extension, active, selected, contextTarget, cut, converting, redrawing, highlightName, note, place, kept, star, starred, icon }: {
  month?: string;
  path: string; name: string; extension: DocumentKind; note?: string; place?: string; kept?: boolean; star?: boolean; starred?: boolean;
  active?: boolean; selected?: boolean; contextTarget?: boolean; cut?: boolean; converting?: boolean; redrawing?: boolean;
  highlightName?: TreeRowState["highlightName"]; icon?: ReturnType<typeof documentFileIconReference>;
}) {
  return <button type="button" className={`tree-file source${note ? " has-note" : ""}${place ? " has-place" : ""}${starred ? " starred" : ""}${active ? " active" : ""}${selected ? " selected" : ""}${contextTarget ? " context-target" : ""}${cut ? " tree-cut" : ""}${converting ? " converting" : ""}`}
    aria-label={converting ? `${name}，转换中` : redrawing ? `${name}，正在重画题图` : place ? `${name}，在“${place}”中` : starred ? `${name}，已收藏` : name} aria-description={note ? `备注：${note}` : undefined} data-workspace-path={path} data-kept-path={kept ? path : undefined} data-document-kind={extension} draggable>
    {converting || redrawing ? <LoaderCircle size={16} className="tree-file-converting ai-import-spinner" aria-hidden="true" /> : icon}
    <span data-overflow-tooltip={name}>{highlightName ? highlightName(name) : month ?? name}</span>
    {note ? <small className="tree-file-note" data-overflow-tooltip={`备注：${note}`}>备注：{highlightName ? highlightName(note) : note}</small> : null}
    {place ? <em className="tree-row-place">{place}</em> : null}
    {star ? <TreeRowStar starred={starred} /> : null}
  </button>;
});

/**
 * The star at the right end of a row, clicked to keep the entry or take it off: filled for one kept, else shown on hover.
 * Not a button of its own inside the row's; the tree handles its click, and the menu offers the same for the keyboard.
 */
function TreeRowStar({ starred }: { starred?: boolean }) {
  return <span className={`tree-row-star${starred ? " on" : ""}`} title={starred ? "取消收藏" : "收藏"} aria-hidden="true">
    {starred ? <FavoriteStar size={13} /> : null}
  </span>;
}

/** A file kept under 收藏夹, shown as in the tree. */
function KeptFileRow({ node, place, state }: { node: WorkspaceFileNode; place?: string; state: TreeRowState }) {
  const { path } = node;
  if (state.renameControls?.node.path === path) return <WorkspaceTreeRenameRow {...state.renameControls} depth={0} />;
  const converting = Boolean(state.convertingPaths?.has(path));
  return <TreeFileRow path={path} name={node.name} extension={node.extension} place={place} kept star={state.starring} starred={state.starredPaths.has(path)} icon={state.fileIcon(node.extension)}
    active={state.activePath === path} contextTarget={state.contextPath === path} cut={Boolean(state.cutPath && workspacePathContains(state.cutPath, path))}
    converting={converting} redrawing={!converting && Boolean(state.redrawingPaths?.has(path))} />;
}

function matchesTreeFile(node: WorkspaceFileNode, words: readonly string[], renamingPath?: string, notes?: ReadonlyMap<string, string>) {
  if (words.length && !matchDocumentSearch(words, node.skill?.displayName ? `${node.skill.displayName} ${node.name}` : node.name, notes?.get(node.path)).matched) return false;
  // A converted original (a Markdown converted as it is now too) stays behind its ChalkLee, unless a search finds it by
  // its own name and not the ChalkLee's name or note.
  return node.path === renamingPath || !node.convertedTo?.length
    || Boolean(words.length && !node.convertedTo.some(result => matchDocumentSearch(words, result.split(/[\\/]/).pop() ?? "", notes?.get(result)).matched));
}

/** Files whose name and note hold every word of the search, in the folders that lead to them. */
export function filterNodes(nodes: WorkspaceNode[], query: string, renamingPath?: string, notes?: ReadonlyMap<string, string>): WorkspaceNode[] {
  return filterWords(nodes, documentSearchWords(query), renamingPath, notes);
}

function filterWords(nodes: WorkspaceNode[], words: readonly string[], renamingPath?: string, notes?: ReadonlyMap<string, string>): WorkspaceNode[] {
  const filtered: WorkspaceNode[] = [];
  let changedChildren = false;
  for (const node of nodes) {
    if (node.kind === "file") {
      if (matchesTreeFile(node, words, renamingPath, notes)) filtered.push(node);
      continue;
    }
    const children = filterWords(node.children, words, renamingPath, notes);
    if (!words.length || children.length > 0 || matchDocumentSearch(words, node.name).matched) {
      if (children === node.children) filtered.push(node);
      else {
        changedChildren = true;
        filtered.push({ ...node, children });
      }
    }
  }
  return changedChildren || filtered.length !== nodes.length ? filtered : nodes;
}
