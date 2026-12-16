import { ChevronDown, FolderRoot } from "lucide-react";
import type { RecentWorkspace } from "../../../shared/contracts";
import { AppSelect } from "../ui/AppSelect";
import type { AppSelectOption } from "../ui/appSelectBehavior";

/** Not a path, so it cannot be taken for a folder. */
const CHOOSE_FOLDER = "\u0000choose-folder";

/** Menu entries: the recent folders, the current one first if missing, then a way to open any other folder. */
export function workspaceSwitcherOptions(current: RecentWorkspace | null, recent: readonly RecentWorkspace[]): AppSelectOption[] {
  const folders = current && !recent.some(item => item.path === current.path) ? [current, ...recent] : [...recent];
  const named = new Map<string, number>();
  for (const folder of folders) named.set(folder.name, (named.get(folder.name) ?? 0) + 1);
  return [
    // Two folders of the same name are told apart by the folder each is in.
    // Any folder but the one in use can be taken off the list; the folder itself is left alone.
    ...folders.map(folder => ({ value: folder.path, label: folder.name, title: folder.path, meta: named.get(folder.name)! > 1 ? parentName(folder.path) : undefined,
      removeLabel: folder.path === current?.path ? undefined : "从列表中移除" })),
    { value: CHOOSE_FOLDER, label: "打开文件夹…", group: "", action: true }
  ];
}

function parentName(folder: string) {
  const parts = folder.split(/[\\/]+/).filter(Boolean);
  return parts.length > 1 ? parts[parts.length - 2] : undefined;
}

/** The pane header's title: the current workspace, opening a menu of recent ones. */
export function WorkspaceSwitcher({ current, recent, fixed = false, openRequest, onOpenRequestHandled, onMenuOpen, onOpenFolder, onChooseFolder, onForgetFolder }: {
  current: RecentWorkspace | null;
  /** In a browser the workspace is the one ChalkLee has open on its computer: shown, not switched. */
  fixed?: boolean;
  recent: readonly RecentWorkspace[];
  openRequest?: number | null;
  onOpenRequestHandled?(): void;
  /** The list is read again each time the menu opens. */
  onMenuOpen(): void;
  onOpenFolder(path: string): void;
  onChooseFolder(): void;
  onForgetFolder(path: string): void;
}) {
  if (fixed) {
    return <div className="sidebar-pane-workspace fixed" title={current?.name}>
      <FolderRoot size={15} aria-hidden="true" />
      <strong>{current?.name ?? ""}</strong>
    </div>;
  }
  // With nothing to list, the folder dialog opens directly.
  if (!current && !recent.length) {
    return <button type="button" className="sidebar-pane-workspace" title="打开本地文件夹" onClick={onChooseFolder}>
      <FolderRoot size={15} aria-hidden="true" />
      <strong>打开文件夹</strong>
    </button>;
  }
  const label = current ? "切换本地工作区" : "打开本地文件夹";
  return <AppSelect className="sidebar-pane-workspace-select" label={label} title={label} menuWidth={220}
    value={current?.path ?? ""} options={workspaceSwitcherOptions(current, recent)}
    triggerIcon={<>
      <FolderRoot size={15} aria-hidden="true" />
      <strong>{current?.name ?? "打开文件夹"}</strong>
      <ChevronDown size={12} aria-hidden="true" />
    </>}
    openRequest={openRequest} onOpenRequestHandled={onOpenRequestHandled} onOpen={onMenuOpen}
    onChange={value => value === CHOOSE_FOLDER ? onChooseFolder() : onOpenFolder(value)}
    onRemoveOption={option => onForgetFolder(option.value)} />;
}
