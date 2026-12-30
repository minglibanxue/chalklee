import type { Editor } from "@tiptap/core";
import type { Node } from "@tiptap/pm/model";
import { paperRangeOrigin } from "./paperRange";
import { paperViewport } from "./paperViewport";
import type { PaperWindow } from "./paperWindow";
import { CHALKLEE_OUTPUT_APPENDIX_OUTLINE_ID } from "./solutionsAppendix";

type MountPosition = (doc: Node, position: number, current: () => boolean) => Promise<void>;
type Session = { paper: PaperWindow; mount: MountPosition; failed: boolean; request: number };
const sessions = new WeakMap<Editor, Session>();

/** Link the editable view to its whole-paper history before the first transaction. */
export function bindPaperWindow(editor: Editor, paper: PaperWindow, mount: MountPosition) {
  if (sessions.has(editor)) throw new Error("Paper window already bound");
  const session = { paper, mount, failed: false, request: 0 };
  sessions.set(editor, session);
  editor.on("transaction", ({ transaction, appendedTransactions }) => {
    try {
      paper.apply(transaction, appendedTransactions);
    } catch (error) {
      session.failed = true;
      throw error;
    }
  });
}

/** A save can outlive both the edited viewport and the current revision.
 * Capture one immutable, synchronized document before serialization starts. */
export function paperSnapshot(editor: Editor): Node {
  const visible = editor.state.doc, session = sessions.get(editor);
  if (session) {
    if (!session.failed && session.paper.visible.doc === visible) return session.paper.doc;
  } else if (!paperRangeOrigin(visible)) return visible;
  throw new Error("当前卷面与完整文档不同步，无法读取完整内容。");
}

/** A mounted destination can be selected immediately. A remote one must
 * still belong to this revision and this click after its page is ready. */
export function preparePaperTarget(editor: Editor, id: string | number): Promise<boolean> | undefined {
  const session = sessions.get(editor);
  const viewport = paperViewport(editor);
  const target = viewport ?? session;
  if (!target) return;
  const request = ++target.request;
  // A review can point at an inline picture without a node id. Its position
  // already comes from the live document, so don't look it up in the outline.
  const mounted = () => typeof id === "number" ? !viewport || id >= viewport.start && id < viewport.end
    : editor.view.dom.querySelector(`[data-node-id="${CSS.escape(id)}"]`);
  if (mounted()) return;
  const doc = paperSnapshot(editor);
  let position: number | undefined = typeof id === "number" ? id : undefined;
  if (position === undefined) doc.descendants((node, at) => {
    if (position !== undefined) return false;
    if (node.attrs.id === id || node.type.name === "outputAppendix" && id === CHALKLEE_OUTPUT_APPENDIX_OUTLINE_ID) {
      position = at;
      return false;
    }
    return node.isBlock && node.type.name !== "question";
  });
  if (position === undefined) return Promise.resolve(false);
  const current = () => !editor.isDestroyed && target.request === request &&
    (session ? !session.failed && session.paper.doc === doc : editor.state.doc === doc);
  if (viewport) {
    const pos = position;
    return (async () => {
      while (current() && paperViewport(editor) === viewport && !viewport.reveal?.(pos, false))
        await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
      return current() && Boolean(mounted());
    })();
  }
  if (!session) return;
  return session.mount(doc, position, current).then(() => {
    if (!current()) return false;
    if (!mounted()) throw new Error("未找到目录对应的内容。");
    return true;
  });
}
