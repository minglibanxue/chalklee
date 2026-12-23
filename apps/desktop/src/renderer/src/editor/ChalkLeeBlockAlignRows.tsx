import type { Editor } from "@tiptap/core";
import { AlignCenterVertical } from "lucide-react";
import { AppSelect } from "../ui/AppSelect";
import { chalkLeeAlignTableTransaction, chalkLeeAlignTablesTransaction, chalkLeeTableAlign } from "./blockAlign";
import { chalkLeeAlignPicturesTransaction } from "./imageLayout";
import { isChalkLeeBlockAlign, type ChalkLeeBlockAlign } from "./layoutAppearance";
import { chalkLeeApplyStyle } from "./styleSteps";

/** Chosen again, it puts back any picture or table moved since. */
const PLACES = [{ value: "left", label: "居左", again: true }, { value: "center", label: "居中", again: true }, { value: "right", label: "居右", again: true }];

/**
 * 图片, under 正文和其他: where the paper's pictures stand, all of them and those put in later. Until chosen, each stands
 * where its template or its own button put it, 自动. Pictures wrapped by text, side by side, dragged to a place, or in
 * an option or a cell keep theirs, as with 全部居中 on a picture.
 */
export function ChalkLeePictureAlignRow({ editor, align }: { editor: Editor; align: ChalkLeeBlockAlign | undefined }) {
  return <div className="chalklee-property-row" title="单独成行的图片放在哪，以后插入的图片也这样。文字环绕、并排和拖动过位置的图片不变">
    <span>图片</span>
    <AppSelect className="chalklee-property-select" label="图片" menuWidth="fit" menuAlign="end" value={align ?? ""} placeholder="自动" options={PLACES}
      onChange={value => { if (isChalkLeeBlockAlign(value)) chalkLeeApplyStyle(editor, chalkLeeAlignPicturesTransaction(editor.state, value)?.transaction ?? null); }} />
  </div>;
}

/**
 * 位置, on the page of the paper's tables or of one table: where a table narrower than the line stands. For the paper
 * it is every table drawn as one, and those put in later; until chosen, 自动, each as it is.
 */
export function ChalkLeeTableAlignRow({ editor, align, table }: { editor: Editor; align: ChalkLeeBlockAlign | undefined; table?: { pos: number } | null }) {
  const node = table ? editor.state.doc.nodeAt(table.pos) : null;
  const choose = (value: string) => {
    if (!isChalkLeeBlockAlign(value)) return;
    chalkLeeApplyStyle(editor, table ? chalkLeeAlignTableTransaction(editor.state, table.pos, value) : chalkLeeAlignTablesTransaction(editor.state, value)?.transaction ?? null);
  };
  return <div className="chalklee-property-row" title={table ? "比正文窄时这张表格放在哪；拖表格右边缘可改宽度" : "比正文窄的表格放在哪，以后插入的表格也这样；拖表格右边缘可改宽度"}>
    <AlignCenterVertical size={16} strokeWidth={1.75} aria-hidden="true" /><span>位置</span>
    <AppSelect className="chalklee-property-select" label="表格位置" menuWidth="fit" menuAlign="end" value={node ? chalkLeeTableAlign(node) : align ?? ""} placeholder="自动"
      options={PLACES} onChange={choose} />
  </div>;
}
