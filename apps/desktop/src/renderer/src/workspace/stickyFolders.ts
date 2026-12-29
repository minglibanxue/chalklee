const MAX_HEADERS = 3;

// Leave at least half the tree for its contents, even above a tall favorites drawer.
function headerLimit(viewHeight: number, rowHeight: number) {
  return rowHeight > 0 ? Math.min(MAX_HEADERS, Math.floor(viewHeight / (2 * rowHeight))) : 0;
}

function headerSpace(depth: number, view: DOMRect, row: DOMRect) {
  return Math.min(depth, headerLimit(view.height, row.height)) * row.height;
}

// Search the sections, not their sticky buttons. Files may be represented by
// whole virtualized groups, so no file index or per-file measurement is needed.
function folderAt(container: Element, y: number, includeStart: boolean) {
  const children = container.children;
  let low = 0, high = children.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (children[mid].getBoundingClientRect().bottom <= y) low = mid + 1;
    else high = mid;
  }
  const folder = children[low];
  if (!folder?.classList.contains("tree-folder")) return null;
  const top = folder.getBoundingClientRect().top;
  return top < y || (includeStart && top === y) ? folder : null;
}

export function attachStickyFolders(tree: HTMLElement) {
  const content = tree.firstElementChild;
  if (!content) return;
  let pinned: HTMLElement[] = [];
  function clear() {
    for (const button of pinned) {
      delete button.dataset.pinned;
      button.style.removeProperty("--pin-index");
    }
    tree.style.removeProperty("scroll-padding-top");
  }
  function update() {
    const chain: HTMLElement[] = [];
    let container: Element | null = content;
    const view = tree.getBoundingClientRect();
    let height = 0, limit = MAX_HEADERS;
    while (container && tree.scrollTop > 0) {
      // When all slots are taken, a child exactly at the last slot would
      // otherwise sit behind its parent even with its first file in view.
      const folder = folderAt(container, view.top + Math.min(chain.length, limit - 1) * height, chain.length >= limit);
      if (!folder) break;
      const button = folder.firstElementChild;
      if (!button?.matches(".tree-folder-button[aria-expanded=true]")) break;
      if (!height) {
        height = button.getBoundingClientRect().height;
        limit = headerLimit(view.height, height);
        if (!limit) break;
      }
      chain.push(button as HTMLElement);
      container = folder.lastElementChild;
    }
    const next = chain.slice(-limit);
    if (next.length === pinned.length && next.every((button, i) => button === pinned[i])) return;
    clear();
    pinned = next;
    pinned.forEach((button, index) => {
      button.dataset.pinned = index === pinned.length - 1 ? "last" : "";
      button.style.setProperty("--pin-index", String(index));
    });
    if (pinned.length) tree.style.scrollPaddingTop = pinned.length * height + "px";
  }
  update();
  tree.addEventListener("scroll", update, { passive: true });
  const resize = new ResizeObserver(update);
  resize.observe(content);
  resize.observe(tree);
  return () => {
    resize.disconnect();
    tree.removeEventListener("scroll", update);
    clear();
  };
}

// The current scroll padding describes the branch we're leaving. A jump into
// another branch needs room for the destination's ancestors instead.
export function revealTreeRow(target: HTMLElement, options: ScrollIntoViewOptions) {
  const tree = target.closest<HTMLElement>(".workspace-tree");
  if (!tree) {
    // Favorites scroll independently and have no sticky rows.
    target.scrollIntoView(options);
    return;
  }
  const row = target.closest<HTMLElement>(".workspace-tree-create-row") ?? target;
  const view = tree.getBoundingClientRect(), rect = row.getBoundingClientRect();
  const parent = row.closest<HTMLElement>(".tree-folder-children");
  const depth = Number(parent?.style.getPropertyValue("--tree-depth") || 0);
  const inset = headerSpace(depth, view, rect);
  const covered = Math.min(inset, parseFloat(tree.style.scrollPaddingTop) || 0);
  if (rect.top >= view.top + covered && rect.bottom <= view.bottom) return;
  const top = options.block === "center"
    ? (rect.top + rect.bottom - view.top - view.bottom - inset) / 2
    : rect.top < view.top + covered ? rect.top - view.top - inset : rect.bottom - view.bottom;
  tree.scrollBy({ top, behavior: options.behavior });
}

// Restore the section's natural position before removing its descendants.
export function anchorPinnedFolder(tree: HTMLElement, target: Element) {
  const button = target.closest<HTMLElement>(".tree-folder-button[data-pinned]");
  if (!button) return;
  const depth = Number(button.parentElement!.style.getPropertyValue("--tree-depth"));
  const view = tree.getBoundingClientRect();
  const offset = headerSpace(depth, view, button.getBoundingClientRect());
  tree.scrollTop += button.parentElement!.getBoundingClientRect().top - view.top - offset;
}
