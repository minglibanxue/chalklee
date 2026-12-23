import { ChevronDown, FolderRoot } from "lucide-react";
import type { RecentWorkspace, RemoteConnection } from "../../../shared/contracts";
import { AppSelect } from "../ui/AppSelect";
import type { AppSelectOption } from "../ui/appSelectBehavior";

/** Not paths, so they cannot be taken for a folder. */
const CHOOSE_FOLDER = "\u0000choose-folder";
const CONNECT = "\u0000connect";
const REMOTE = "\u0000remote:";

/** Menu entries: the recent folders, the current one first if missing, then a way to open any other folder. */
export function workspaceSwitcherOptions(current: RecentWorkspace | null, recent: readonly RecentWorkspace[], connections: readonly RemoteConnection[] = [], remote = false): AppSelectOption[] {
  const folders = current && !recent.some(item => item.path === current.path) ? [current, ...recent] : [...recent];
  const named = new Map<string, number>();
  for (const folder of folders) named.set(folder.name, (named.get(folder.name) ?? 0) + 1);
  // Two folders of the same name are told apart by the folder each is in.
  const options = folders.map(folder => ({ value: folder.path, label: folder.name, title: folder.path, meta: named.get(folder.name)! > 1 ? parentName(folder.path) : undefined,
    removeLabel: remote || folder.path === current?.path ? undefined : "从列表中移除" }));
  if (remote) return options;
  return [
    ...options,
    { value: CHOOSE_FOLDER, label: "打开文件夹…", group: "", action: true },
    // Other computers open in windows of their own; with none opened before, the way to one sits beside 打开文件夹.
    ...connections.map(item => ({ value: REMOTE + item.url, label: item.name, title: item.url, group: "其他电脑", action: true, removeLabel: "从列表中移除" })),
    { value: CONNECT, label: "连接到其他电脑…", group: connections.length ? "其他电脑" : "", action: true }
  ];
}

function parentName(folder: string) {
  const parts = folder.split(/[\\/]+/).filter(Boolean);
  return parts.length > 1 ? parts[parts.length - 2] : undefined;
}

/** The pane header's title: the current workspace, opening a menu of recent ones. */
export function WorkspaceSwitcher({ current, recent, connections = [], fixed = false, remoteTitle, openRequest, onOpenRequestHandled, onMenuOpen, onOpenFolder, onChooseFolder, onForgetFolder, onConnect, onForgetConnection }: {
  current: RecentWorkspace | null;
  /** Other computers' ChalkLee opened before. */
  connections?: readonly RemoteConnection[];
  /** Local document links and servers without a workspace list have a fixed title. */
  fixed?: boolean;
  remoteTitle?: string;
  recent: readonly RecentWorkspace[];
  openRequest?: number | null;
  onOpenRequestHandled?(): void;
  /** The list is read again each time the menu opens. */
  onMenuOpen(): void;
  onOpenFolder(path: string): void;
  onChooseFolder(): void;
  onForgetFolder(path: string): void;
  /** Opens another computer's ChalkLee: one opened before, or, without a url, asks for the address. */
  onConnect?(url?: string): void;
  onForgetConnection?(url: string): void;
}) {
  if (fixed) {
    return <div className={`sidebar-pane-workspace fixed${remoteTitle ? " remote" : ""}`} title={remoteTitle ?? current?.name}>
      {remoteTitle ? <span className="workspace-remote-label">远程</span> : <FolderRoot size={15} aria-hidden="true" />}
      <strong>{current?.name ?? ""}</strong>
    </div>;
  }
  // With nothing to list, the folder dialog opens directly; the start page offers connecting to another computer.
  if (!remoteTitle && !current && !recent.length && !connections.length) {
    return <button type="button" className="sidebar-pane-workspace" title="打开本地文件夹" onClick={onChooseFolder}>
      <FolderRoot size={15} aria-hidden="true" />
      <strong>打开文件夹</strong>
    </button>;
  }
  const label = remoteTitle ? "切换远程工作区" : current ? "切换本地工作区" : "打开本地文件夹";
  return <AppSelect className={`sidebar-pane-workspace-select${remoteTitle ? " remote" : ""}`} label={label} title={remoteTitle ?? label} menuWidth={220}
    value={current?.path ?? ""} options={workspaceSwitcherOptions(current, recent, onConnect ? connections : [], Boolean(remoteTitle))}
    triggerIcon={<>
      {remoteTitle ? <span className="workspace-remote-label">远程</span> : <FolderRoot size={15} aria-hidden="true" />}
      <strong>{current?.name ?? (remoteTitle ? "选择工作区" : "打开文件夹")}</strong>
      <ChevronDown size={12} aria-hidden="true" />
    </>}
    openRequest={openRequest} onOpenRequestHandled={onOpenRequestHandled} onOpen={onMenuOpen}
    onChange={value => value === CHOOSE_FOLDER ? onChooseFolder() : value === CONNECT ? onConnect?.() : value.startsWith(REMOTE) ? onConnect?.(value.slice(REMOTE.length)) : onOpenFolder(value)}
    onRemoveOption={option => option.value.startsWith(REMOTE) ? onForgetConnection?.(option.value.slice(REMOTE.length)) : onForgetFolder(option.value)} />;
}
