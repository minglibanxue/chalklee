import { ChevronDown } from "lucide-react";
import type { ReactNode } from "react";

export interface WorkspaceTreeFavoriteList {
  /** The kept entries as stored; those no longer in the workspace are left out. */
  paths: readonly string[];
  open: boolean;
  onOpenChange(open: boolean): void;
  /** Folders opened within 收藏夹, apart from the tree below, so opening one there does not open it twice. */
  expanded: ReadonlySet<string>;
  onToggle(path: string): void;
}

/** A gold star in the folders' own colours: the favorites are a list of their own, not a folder of the workspace. */
/** The gold star of 收藏夹, also marking the kept entries in the tree below. */
export function FavoriteStar({ size = 16, className }: { size?: number; className?: string }) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <path d="M8 2.3L9.62 6.38L13.99 6.65L10.62 9.45L11.7 13.7L8 11.35L4.3 13.7L5.38 9.45L2.01 6.65L6.38 6.38Z"
        fill="var(--cm-folder-icon-front)" stroke="var(--cm-folder-icon-back)" strokeWidth={1} strokeLinejoin="round" />
    </svg>
  );
}

/**
 * 收藏夹 above the workspace's folders. The rows under it are the kept folders and files themselves, as in the tree:
 * a folder opens in place, and every action of the tree works on them.
 */
export function TreeFavorites({ open, dropTarget, onOpenChange, children }: {
  open: boolean;
  /** Entries dragged from the tree would be kept on dropping on the heading. */
  dropTarget: boolean;
  onOpenChange(open: boolean): void;
  children: ReactNode;
}) {
  return (
    <section className={`tree-folder tree-favorites${dropTarget ? " drop-target" : ""}`} style={{ "--tree-depth": 0 } as React.CSSProperties}>
      <button type="button" className="tree-folder-label tree-folder-button tree-favorites-label" aria-expanded={open} onClick={() => onOpenChange(!open)}>
        <ChevronDown size={13} className={open ? "" : "collapsed"} />
        <FavoriteStar className="tree-favorites-icon" />
        <strong>收藏夹</strong>
      </button>
      {open ? <div className="tree-folder-children" style={{ "--tree-depth": 1 } as React.CSSProperties}>{children}</div> : null}
    </section>
  );
}
