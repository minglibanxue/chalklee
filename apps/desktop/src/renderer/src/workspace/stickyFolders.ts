const MAX_HEADERS = 3;

// Search the sections, not their sticky buttons. Files may be represented by
// whole virtualized groups, so no file index or per-file measurement is needed.
function folderAt(container: Element, y: number) {
  const children = container.children;
  let low = 0, high = children.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (children[mid].getBoundingClientRect().bottom <= y) low = mid + 1;
    else high = mid;
  }
  const folder = children[low];
  return folder?.classList.contains("tree-folder") && folder.getBoundingClientRect().top < y ? folder : null;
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
    const top = tree.getBoundingClientRect().top;
    let height = 0;
    while (container && tree.scrollTop > 0) {
      const folder = folderAt(container, top + Math.min(chain.length, MAX_HEADERS - 1) * height);
      if (!folder) break;
      const button = folder.firstElementChild;
      if (!button?.matches(".tree-folder-button[aria-expanded=true]")) break;
      if (!height) height = button.getBoundingClientRect().height;
      chain.push(button as HTMLElement);
      container = folder.lastElementChild;
    }
    const next = chain.slice(-MAX_HEADERS);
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

// Restore the section's natural position before removing the files above the
// viewport. A deeper branch can regain a third ancestor when it closes.
export function anchorPinnedFolder(tree: HTMLElement, target: Element) {
  const button = target.closest<HTMLElement>(".tree-folder-button[data-pinned]");
  if (!button) return;
  const depth = Number(button.parentElement!.style.getPropertyValue("--tree-depth"));
  const offset = Math.min(depth, MAX_HEADERS) * button.getBoundingClientRect().height;
  tree.scrollTop += button.parentElement!.getBoundingClientRect().top - tree.getBoundingClientRect().top - offset;
}
