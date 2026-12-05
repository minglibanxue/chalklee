import type { Editor } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";
import { blockInsertionLocationLabel, editorBlockInsertionDestination, insertContentsAt } from "./blockInsertion";
import { createTableTemplate } from "./editing";
import type { ChalkLeeLineInsertTarget } from "./lineInsert";

/** What an insertion did, for the notice shown after it. */
export interface CaretInsertion { inserted: boolean; notice: string | null }

/** A table after the caret's block, or on the empty line given, with the caret in its first cell. */
export function insertTableAtCaret(editor: Editor, rows: number, columns: number, lineTarget?: ChalkLeeLineInsertTarget): CaretInsertion {
  const destination = editorBlockInsertionDestination(editor, false);
  if (destination.scope === "unsupported") return { inserted: false, notice: "表格不能嵌套在单元格内；请将光标移到题干、选项、答案或解析的普通内容块后再试" };
  const table = createTableTemplate(rows, columns);
  if (!insertContentsAt(editor, lineTarget?.paragraphFrom ?? destination.position, [table], 0, "node", lineTarget?.paragraphTo)) return { inserted: false, notice: null };
  let tablePosition: number | null = null;
  editor.state.doc.descendants((node, position) => {
    if (tablePosition !== null) return false;
    if (node.type.name === "table" && node.attrs.id === table.attrs?.id) { tablePosition = position; return false; }
  });
  if (tablePosition !== null) editor.view.dispatch(editor.state.tr.setSelection(TextSelection.near(editor.state.doc.resolve(tablePosition + 1))));
  return { inserted: true, notice: `已在${lineTarget ? "当前行" : blockInsertionLocationLabel(destination)}插入 ${rows} 行 × ${columns} 列表格，可直接输入，Tab 到下一格` };
}
