/**
 * React saves the focused contenteditable's selection before every commit,
 * walking all its descendants even for a caret in the first line. Expose the
 * same UTF-16 offsets on this surface so React can use its text control path.
 * Range.toString counts text nodes (including hidden text) without layout.
 * The less common restore path runs only if a commit moved focus elsewhere.
 */
export function installPaperTextSelection(root: HTMLElement) {
  if ("selectionStart" in root || "selectionEnd" in root || "value" in root) return;
  const document = root.ownerDocument;
  function offset(anchor: boolean) {
    const selection = document.getSelection();
    if (!selection || !root.contains(selection.anchorNode) || !root.contains(selection.focusNode)) return 0;
    const range = document.createRange();
    range.setStart(root, 0);
    if (anchor) range.setEnd(selection.anchorNode!, selection.anchorOffset);
    else range.setEnd(selection.focusNode!, selection.focusOffset);
    return range.toString().length;
  }
  function point(index: number) {
    const texts = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = texts.nextNode(); node; node = texts.nextNode()) {
      const length = (node as Text).length;
      if (index <= length) return { node, offset: index };
      index -= length;
    }
  }
  // Keep anchor and focus in their original order for backward selections.
  let anchor: number | undefined;
  Object.defineProperties(root, {
    value: { configurable: true, get: () => root.textContent ?? "" },
    selectionStart: {
      configurable: true,
      get: () => offset(true),
      set(start: number) { anchor = start; }
    },
    selectionEnd: {
      configurable: true,
      get: () => offset(false),
      set(end: number) {
        const start = Math.min(anchor ?? offset(true), root.textContent?.length ?? 0);
        anchor = undefined;
        const from = point(start);
        const to = start === end ? from : point(end);
        if (from && to) document.getSelection()?.setBaseAndExtent(from.node, from.offset, to.node, to.offset);
      }
    }
  });
  return () => {
    Reflect.deleteProperty(root, "selectionStart");
    Reflect.deleteProperty(root, "selectionEnd");
    Reflect.deleteProperty(root, "value");
  };
}
