import { DEFAULT_SIDEBAR_WIDTHS, normalizeSidebarWidths, SIDEBAR_LIMITS } from "./sidebarSizing";
import type { SidebarWidths } from "./sidebarSizing";
import type { RecentDocument } from "./tabs";

export const SESSION_KEY = "chalklee.session";
export const EXPANDED_KEY = "chalklee.expanded";
/** The workspace drawer keeps the former favorites drawer's open state and height. */
export const FAVORITES_OPEN_KEY = "chalklee.favorites-open";
export const DRAWER_SECTION_KEY = "chalklee.workspace-drawer-section";
/** Height once dragged by the drawer's top edge, on this computer. */
export const FAVORITES_HEIGHT_KEY = "chalklee.favorites-drawer-height";
/** Folders opened under 收藏夹, by workspace, apart from those opened in the tree. */
export const FAVORITES_EXPANDED_KEY = "chalklee.favorites-expanded";
export const RECENT_DOCUMENTS_KEY = "chalklee.recent-documents";
/** Width of the 排版 panel beside the paper once dragged, on this computer; it keeps the right pane's limits. */
export const TYPESET_WIDTH_KEY = "chalklee.typeset-width";
export const SIDEBAR_WIDTHS_KEY = "chalklee.sidebar-widths";
export const MAX_RECENT_DOCUMENTS = 8;

/**
 * The tabs a workspace had open. The last session is also kept on its own, for warming up the viewer before the
 * workspace is known; a workspace without its own record yet takes it only if it was that workspace's or is from
 * before records were kept per workspace.
 */
export function loadSession(root?: string, resolve = (path: string) => path): { paths: string[]; activePath: string | null; besidePaths: string[]; mainActivePath: string | null; besideActivePath: string | null; originalPaths: string[] } {
  const read = (key: string) => {
    try {
      const parsed = JSON.parse(localStorage.getItem(key) ?? "null") as { root?: unknown; paths?: unknown; activePath?: unknown; besidePaths?: unknown; mainActivePath?: unknown; besideActivePath?: unknown; originalPaths?: unknown } | null;
      return parsed && typeof parsed === "object" ? parsed : null;
    } catch {
      return null;
    }
  };
  const last = read(SESSION_KEY);
  const parsed = (root ? read(`${SESSION_KEY}:${root}`) : null)
    ?? (!root || last?.root === undefined || last.root === root ? last : null) ?? {};
  const paths = (value: unknown) => Array.isArray(value) ? value.filter((item): item is string => typeof item === "string").map(resolve) : [];
  return {
    paths: paths(parsed.paths),
    activePath: typeof parsed.activePath === "string" ? resolve(parsed.activePath) : null,
    // Split, the tabs on the side beside, the ones shown on each, and the originals opened only to compare with.
    besidePaths: paths(parsed.besidePaths),
    mainActivePath: typeof parsed.mainActivePath === "string" ? resolve(parsed.mainActivePath) : null,
    besideActivePath: typeof parsed.besideActivePath === "string" ? resolve(parsed.besideActivePath) : null,
    originalPaths: paths(parsed.originalPaths)
  };
}

export function loadRecentDocuments(): RecentDocument[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(RECENT_DOCUMENTS_KEY) ?? "[]") as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is RecentDocument => Boolean(item)
        && typeof item === "object"
        && typeof (item as RecentDocument).path === "string"
        && typeof (item as RecentDocument).openedAt === "number")
      .slice(0, MAX_RECENT_DOCUMENTS);
  } catch {
    return [];
  }
}

export function loadSidebarWidths(): SidebarWidths {
  try {
    return normalizeSidebarWidths(JSON.parse(localStorage.getItem(SIDEBAR_WIDTHS_KEY) ?? "{}") as Partial<SidebarWidths>);
  } catch {
    return DEFAULT_SIDEBAR_WIDTHS;
  }
}

export function clampTypesetWidth(width: number): number {
  const { min, max, default: fallback } = SIDEBAR_LIMITS.right;
  return Number.isFinite(width) && width > 0 ? Math.round(Math.min(max, Math.max(min, width))) : fallback;
}

export function loadTypesetWidth(): number {
  try {
    return clampTypesetWidth(Number(localStorage.getItem(TYPESET_WIDTH_KEY)));
  } catch {
    return SIDEBAR_LIMITS.right.default;
  }
}

export function saveTypesetWidth(width: number): void {
  try {
    localStorage.setItem(TYPESET_WIDTH_KEY, String(clampTypesetWidth(width)));
  } catch {
    // The width still holds for this session when storage is unavailable.
  }
}

export function loadExpanded(rootPath: string, key = EXPANDED_KEY, resolve = (path: string) => path): Set<string> {
  try {
    const parsed = JSON.parse(localStorage.getItem(`${key}:${rootPath}`) ?? "[]") as unknown;
    return new Set([rootPath, ...(Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string").map(resolve) : [])]);
  } catch {
    return new Set([rootPath]);
  }
}
