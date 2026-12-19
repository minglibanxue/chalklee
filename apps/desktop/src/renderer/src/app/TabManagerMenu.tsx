import { documentKindLabel } from "../../../shared/document/kinds";
import { Clock3, FileCheck2, ListX, PanelTopClose, Search, X } from "lucide-react";
import { useState } from "react";
import type { WorkspaceFileNode } from "../../../shared/contracts";
import { DocumentFileIcon } from "../ui/DocumentFileIcon";
import { type OpenTab, isSavedTab, withoutDocumentExtension, formatRelativeOpenedAt } from "./tabs";

/** An open document, or a search by its title. */
export type MenuTab = { id: string; document: OpenTab; search?: undefined } | { id: string; document?: undefined; search: string; total?: number };

const titleOf = (tab: MenuTab) => tab.document ? withoutDocumentExtension(tab.document.file.name) : tab.search;

function tabState({ document: tab }: MenuTab & { document: OpenTab }) {
  return `${tab.file.extension === "chalklee" ? "ChalkLee" : documentKindLabel(tab.file.extension)} · ${tab.missing ? "源文件不可用" : tab.stale ? "源文件有更新" : tab.dirty ? "未保存" : tab.file.extension === "chalklee" ? "可编辑" : "只读"}`;
}

export function TabManagerMenu({
  tabs,
  frontId,
  recentFiles,
  onActivate,
  onClose,
  onCloseOthers,
  onCloseSaved,
  onCloseAll,
  onOpenRecent
}: {
  tabs: MenuTab[];
  frontId: string | null;
  recentFiles: { file: WorkspaceFileNode; openedAt: number }[];
  onActivate(id: string): void;
  onClose(id: string): void;
  onCloseOthers(): void;
  onCloseSaved(): void;
  onCloseAll(): void;
  onOpenRecent(file: WorkspaceFileNode): void;
}) {
  const [menuQuery, setMenuQuery] = useState("");
  const savedTabCount = tabs.filter(tab => tab.document && isSavedTab(tab.document)).length;
  const normalizedQuery = menuQuery.trim().toLocaleLowerCase();
  const filteredTabs = normalizedQuery
    ? tabs.filter((tab) => titleOf(tab).toLocaleLowerCase().includes(normalizedQuery))
    : tabs;
  const filteredRecentFiles = normalizedQuery
    ? recentFiles.filter(({ file }) => withoutDocumentExtension(file.name).toLocaleLowerCase().includes(normalizedQuery))
    : recentFiles;

  return (
    <div className="unified-tab-menu" role="menu" aria-label="标签页操作菜单">
      <div className="unified-tab-menu-actions" role="group" aria-label="批量关闭标签页">
        <button type="button" role="menuitem" disabled={!tabs.some(tab => tab.id === frontId) || tabs.length < 2} onClick={onCloseOthers}>
          <PanelTopClose size={17} />
          <span>关闭其他</span>
        </button>
        <button type="button" role="menuitem" disabled={!savedTabCount} onClick={onCloseSaved}>
          <FileCheck2 size={17} />
          <span>关闭已保存</span>
        </button>
        <button type="button" role="menuitem" disabled={!tabs.length} onClick={onCloseAll}>
          <ListX size={17} />
          <span>关闭全部</span>
        </button>
      </div>

      <label className="unified-tab-menu-search">
        <Search size={14} aria-hidden="true" />
        <input
          type="search"
          value={menuQuery}
          autoFocus
          placeholder="搜索标签页"
          aria-label="搜索标签页"
          onChange={(event) => setMenuQuery(event.target.value)}
        />
        {menuQuery ? (
          <button type="button" title="清空搜索" aria-label="清空搜索" onClick={() => setMenuQuery("")}>
            <X size={12} />
          </button>
        ) : null}
      </label>

      <section className="unified-tab-menu-section" role="group" aria-labelledby="open-tab-menu-heading">
        <header id="open-tab-menu-heading">
          <strong>已打开的标签页</strong>
          <span>{filteredTabs.length}</span>
        </header>
        <div className="unified-tab-menu-list">
          {filteredTabs.length ? filteredTabs.map((tab) => {
            const displayName = titleOf(tab), detail = tab.document ? tabState(tab) : tab.total === undefined ? "搜题" : `搜题，${tab.total} 题`;
            return (
              <div key={tab.id} className={`unified-tab-menu-row${tab.id === frontId ? " active" : ""}`}>
                <button type="button" role="menuitem" className="unified-tab-menu-row-target" onClick={() => onActivate(tab.id)}>
                  <span className="unified-tab-menu-file-icon">{tab.document ? <DocumentFileIcon kind={tab.document.file.extension} /> : <Search size={15} />}</span>
                  <span className="unified-tab-menu-file-copy">
                    <strong data-overflow-tooltip={displayName}>{displayName}</strong>
                    <small>{detail}</small>
                  </span>
                </button>
                <button
                  type="button"
                  className="unified-tab-menu-row-close"
                  title={`关闭 ${displayName}`}
                  aria-label={`关闭 ${displayName}`}
                  onClick={() => onClose(tab.id)}
                >
                  <X size={15} />
                </button>
              </div>
            );
          }) : <span className="unified-tab-menu-empty">{normalizedQuery ? "没有匹配的标签页" : "暂无打开的标签页"}</span>}
        </div>
      </section>

      <section className="unified-tab-menu-section recent" role="group" aria-labelledby="recent-tab-menu-heading">
        <header id="recent-tab-menu-heading">
          <strong>最近关闭</strong>
          <span>{filteredRecentFiles.length}</span>
        </header>
        <div className="unified-tab-menu-list">
          {filteredRecentFiles.length ? filteredRecentFiles.map(({ file, openedAt }) => {
            const displayName = withoutDocumentExtension(file.name);
            return (
              <button key={file.path} type="button" role="menuitem" className="unified-tab-menu-recent-row" onClick={() => onOpenRecent(file)}>
                <span className="unified-tab-menu-file-icon recent"><Clock3 size={15} /></span>
                <span className="unified-tab-menu-file-copy">
                  <strong data-overflow-tooltip={displayName}>{displayName}</strong>
                  <small>{file.extension === "chalklee" ? "ChalkLee" : documentKindLabel(file.extension)} · {formatRelativeOpenedAt(openedAt)}</small>
                </span>
              </button>
            );
          }) : <span className="unified-tab-menu-empty">{normalizedQuery ? "没有匹配的最近文档" : "关闭过的文档会出现在这里"}</span>}
        </div>
      </section>
    </div>
  );
}
