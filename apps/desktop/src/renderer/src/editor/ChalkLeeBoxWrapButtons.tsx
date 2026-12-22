import type { Editor } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import { ArrowLeftToLine, ArrowRightToLine, WrapText } from "lucide-react";
import { findChalkLeeBox } from "./extensions/boxNodes";
import { chalkLeeBoxWrap, chalkLeeBoxWrapTransaction, type ChalkLeeBoxWrapLayout } from "./boxWrap";

/**
 * 文字绕排 on a block's bar: the block stands beside the text after it, on the right as a note beside a list mostly is,
 * and the lines wrap round it. Once it is, a second button moves it to the other side. A box followed by another box
 * goes to the left instead, so that the next one, set beside the text in its turn, comes to stand beside it as a pair.
 */
export function ChalkLeeBoxWrapButtons({ editor, boxId }: { editor: Editor; boxId: string }) {
  const box = findChalkLeeBox(editor.state.doc, boxId);
  if (!box || !editor.isEditable) return null;
  const wrap = chalkLeeBoxWrap(box.node.attrs);
  const $box = editor.state.doc.resolve(box.position), index = $box.index();
  const before = index > 0 ? $box.parent.child(index - 1) : null, after = $box.parent.maybeChild(index + 1);
  const pairs = before?.type.name === "box" && chalkLeeBoxWrap(before.attrs)?.layout === "wrap-left";
  const first = !pairs && after?.type.name === "box" && !after.attrs.columns && chalkLeeBoxWrap(after.attrs)?.layout !== "wrap-left";
  const set = (layout: ChalkLeeBoxWrapLayout | null) => (event: React.MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    const transaction = chalkLeeBoxWrapTransaction(editor.state, boxId, layout);
    if (transaction) { editor.view.dispatch(transaction); editor.view.dispatch(closeHistory(editor.state.tr)); }
    window.requestAnimationFrame(() => { if (!editor.isDestroyed) editor.view.focus(); });
  };
  const toLeft = wrap?.layout === "wrap-right";
  return <>
    <button type="button" className={wrap ? "selected" : undefined} title={wrap ? "取消文字绕排，独占一行" : pairs ? "文字绕排：和上一个框并排" : "文字绕排：放在后面文字的旁边"}
      aria-label="文字绕排" aria-pressed={Boolean(wrap)} onMouseDown={(event) => event.preventDefault()}
      onClick={set(wrap ? null : first ? "wrap-left" : "wrap-right")}><WrapText size={15} strokeWidth={1.9} /></button>
    {wrap ? <button type="button" title={toLeft ? "放到左侧" : "放到右侧"} aria-label={toLeft ? "放到左侧" : "放到右侧"}
      onMouseDown={(event) => event.preventDefault()} onClick={set(toLeft ? "wrap-left" : "wrap-right")}>
      {toLeft ? <ArrowLeftToLine size={15} strokeWidth={1.9} /> : <ArrowRightToLine size={15} strokeWidth={1.9} />}
    </button> : null}
  </>;
}
