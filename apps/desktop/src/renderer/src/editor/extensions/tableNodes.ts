import { Node } from "@tiptap/core";
import { ReactNodeViewRenderer } from "@tiptap/react";
import type { NodeView } from "@tiptap/pm/view";
import { readChalkLeeTableColumnWidths } from "../editing";
import { chalkLeeAutoTableColumnWeights } from "../tableLayout";
import { commonIdAttribute } from "./nodes";
import { chalkLeeTableStyleSettled } from "../../../../shared/document/tableLooks";
import { TableNodeView } from "./TableNodeView";
import { tableLogicalColumnCount, tableColumnPercentages, parseTableColumnWidths } from "./tableCommands";

export const ChalkLeeTableNode = Node.create({
  name: "table",
  group: "block questionBlock cellBlock",
  content: "tableRow+",
  isolating: true,
  extendNodeSchema: (extension) => extension.name === "table" ? { tableRole: "table" } : {},
  addAttributes: () => ({
    ...commonIdAttribute,
    widthPt: { default: null },
    // Where a table narrower than the line stands: "center" or "right"; null at the left.
    align: {
      default: null,
      parseHTML: (element: HTMLElement) => ["center", "right"].includes(element.getAttribute("data-align") ?? "") ? element.getAttribute("data-align") : null
    },
    columnWidthsPt: {
      default: null,
      parseHTML: (element: HTMLElement) => parseTableColumnWidths(element.getAttribute("data-column-widths-pt"))
    },
    borderless: {
      default: null,
      parseHTML: (element: HTMLElement) => element.getAttribute("data-borderless") === "true" ? true : null
    },
    // The table drawn its own way, as the format's table.attrs.style; carried through copy and paste.
    style: {
      default: null,
      rendered: false,
      parseHTML: (element: HTMLElement) => {
        try { return chalkLeeTableStyleSettled(JSON.parse(element.getAttribute("data-table-style") ?? "null")) ?? null; } catch { return null; }
      }
    }
  }),
  parseHTML: () => [{ tag: "table[data-chalklee-table]" }],
  renderHTML: ({ node }) => {
    const savedWidths = readChalkLeeTableColumnWidths(node.attrs.columnWidthsPt, tableLogicalColumnCount(node));
    const widths = savedWidths ?? chalkLeeAutoTableColumnWeights(node);
    return ["table", {
      "data-chalklee-table": "",
      "data-node-id": node.attrs.id,
      ...(savedWidths ? { "data-column-widths-pt": savedWidths.join(",") } : {}),
      ...(node.attrs.borderless === true ? { "data-borderless": "true" } : {}),
      ...(node.attrs.align === "center" || node.attrs.align === "right" ? { "data-align": node.attrs.align } : {}),
      ...(node.attrs.style ? { "data-table-style": JSON.stringify(node.attrs.style) } : {}),
      style: tableStyle(node.attrs)
    }, ...(widths ? [["colgroup", {}, ...tableColumnPercentages(widths).map((width) => ["col", { style: `width:${width}%` }])]] : []), ["tbody", 0]];
  },
  addNodeView: () => {
    const render = ReactNodeViewRenderer(TableNodeView, { contentDOMElementTag: "tbody" });
    return (props) => {
      const view = render(props) as NodeView;
      const stopEvent = view.stopEvent?.bind(view);
      if (stopEvent) view.stopEvent = (event) => chalkLeeTableControlsEvent(event) ?? stopEvent(event);
      return view;
    };
  }
});

/**
 * The toolbar, its menus and the bars and handles along the table act on the selection as it stands. A press on a
 * button's icon or label must not reach the editor as a click on the page, or the selected cells give way to a caret
 * before 合并 or 拆分 can act on them. Null for events anywhere else, which the node view handles as usual.
 */
function chalkLeeTableControlsEvent(event: Event) {
  if (!(event.target instanceof Element) || !event.target.closest("[data-chalklee-table-controls]")) return null;
  return !event.type.startsWith("drag") && event.type !== "drop";
}

export const ChalkLeeTableRowNode = Node.create({
  name: "tableRow",
  content: "tableCell+",
  extendNodeSchema: (extension) => extension.name === "tableRow" ? { tableRole: "row" } : {},
  addAttributes: () => ({
    id: { default: null },
    heightPt: { default: null },
    repeatAsHeader: {
      default: null,
      parseHTML: (element: HTMLElement) => element.getAttribute("data-repeat-header") === "true" ? true : null
    }
  }),
  parseHTML: () => [{ tag: "tr" }],
  renderHTML: ({ node }) => ["tr", {
    "data-node-id": node.attrs.id,
    ...(node.attrs.repeatAsHeader === true ? { "data-repeat-header": "true" } : {}),
    ...(node.attrs.heightPt == null ? {} : { "data-row-height-pt": node.attrs.heightPt }),
    style: tableRowStyle(node.attrs)
  }, 0]
});

export const ChalkLeeTableCellNode = Node.create({
  name: "tableCell",
  // Any cell blocks, but a cell created empty (new rows and columns) starts with a paragraph, not a formula.
  content: "paragraph cellBlock* | cellBlock+",
  isolating: true,
  allowGapCursor: true,
  extendNodeSchema: (extension) => extension.name === "tableCell" ? { tableRole: "cell" } : {},
  addAttributes: () => ({ id: { default: null }, colspan: { default: 1 }, rowspan: { default: 1 } }),
  parseHTML: () => [{ tag: "td" }],
  renderHTML: ({ node }) => ["td", {
    "data-node-id": node.attrs.id,
    colspan: node.attrs.colspan,
    rowspan: node.attrs.rowspan
  }, 0]
});

function tableStyle(attrs: Record<string, unknown>) {
  if (attrs.widthPt == null) return undefined;
  const place = attrs.align === "center" ? ";margin-left:auto;margin-right:auto" : attrs.align === "right" ? ";margin-left:auto;margin-right:0" : "";
  return `width:${attrs.widthPt}pt;max-width:100%${place}`;
}

function tableRowStyle(attrs: Record<string, unknown>) {
  return attrs.heightPt == null ? undefined : `height:${attrs.heightPt}pt`;
}
