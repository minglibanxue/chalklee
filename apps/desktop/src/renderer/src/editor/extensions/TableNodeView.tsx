import type { Editor } from "@tiptap/core";
import { NodeViewWrapper, type NodeViewProps } from "@tiptap/react";
import { ChalkLeeNodeViewContent } from "../ChalkLeeNodeViewContent";
import { CellSelection, deleteRow, mergeCells, selectedRect } from "@tiptap/pm/tables";
import { TextSelection } from "@tiptap/pm/state";
import { AlignCenterVertical, AlignEndVertical, AlignStartVertical, BetweenHorizontalEnd, BetweenHorizontalStart, BetweenVerticalEnd, BetweenVerticalStart, Check, ChevronDown, Columns3, Equal, Grip, ListEnd, Merge, MoreHorizontal, Repeat2, Rows3, Split, Trash2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { AppContextMenu, type AppContextMenuItem } from "../../ui/AppContextMenu";
import { CHALKLEE_TABLE_MIN_ROW_HEIGHT_PT, equalChalkLeeTableColumnWidths, readChalkLeeTableColumnWidths, resizeChalkLeeTableColumnBoundary, resizeChalkLeeTableRowHeight, resizeChalkLeeTableRowHeights, resizeChalkLeeTableWidth } from "../editing";
import { chalkLeeElementScale, usePaperToolScale } from "../viewport";
import { chalkLeeAutoTableColumnWeights } from "../tableLayout";
import { dispatchChalkLeeFreeAuthoringStatus } from "./authoringShared";
import { chalkLeeCanPutLoose } from "../intoQuestion";
import { openChalkLeePut } from "../putIntoQuestion";
import { selectTableAxis, selectWholeTable, tableRepeatHeaderRowCount, tableCanRepeatHeaderRows, setTableRepeatHeaderRows, setTableRowHeight, setTableSize, resetTableRowHeights, runTableCommand, runTableColumnCommand, tableLogicalColumnCount, tableColumnPercentages, CHALKLEE_TABLE_CLICK_SLOP_PX, placeChalkLeeCaretInCellAt, insertChalkLeeTableRows, mergeChalkLeeCells, splitChalkLeeCells, chalkLeeTableSelectionSize, chalkLeeTableLineRuns, chalkLeeTableCellElementAt } from "./tableCommands";
import { chalkLeeTableStyleAttributes, chalkLeeTableStyleVariables } from "../../../../shared/document/tableLooks";
import { closeHistory } from "@tiptap/pm/history";
import { chalkLeeAlignTableTransaction, chalkLeeAlignTablesTransaction, chalkLeeTableAlign } from "../blockAlign";
import type { ChalkLeeBlockAlign } from "../layoutAppearance";

export function TableNodeView({ editor, node, getPos, selected, updateAttributes, deleteNode }: NodeViewProps) {
  const resolvedPosition = typeof getPos === "function" ? getPos() : undefined;
  const position = typeof resolvedPosition === "number" ? resolvedPosition : false;
  const [deletePreview, setDeletePreview] = useState(false);
  const [openToolsMenu, setOpenToolsMenu] = useState<"row" | "column" | "more" | null>(null);
  const [activeCell, setActiveCell] = useState<TableCellContext | null>(() => position === false ? null : tableCellContext(editor, position));
  const [cellSelection, setCellSelection] = useState<TableSelectionContext | null>(() => position === false ? null : tableSelectionContext(editor, position));
  const [rowMetrics, setRowMetrics] = useState<TableRowMetric[]>([]);
  const [previewColumnWidths, setPreviewColumnWidths] = useState<number[] | null>(null);
  const [resizingBoundary, setResizingBoundary] = useState<number | null>(null);
  // While the table's right edge or corner is dragged: its width then, null for the whole width of the text.
  const [previewTableWidth, setPreviewTableWidth] = useState<{ widthPt: number | null; corner: boolean } | null>(null);
  const [resizingRow, setResizingRow] = useState<number | null>(null);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number } | null>(null);
  const [toolsOffsetPx, setToolsOffsetPx] = useState(0);
  const tableToolsAnchorRef = useRef<HTMLDivElement>(null);
  const tableToolsRef = useRef<HTMLDivElement>(null);
  const tableToolsMenuRef = useRef<HTMLDivElement>(null);
  const tableToolsTriggerRef = useRef<HTMLButtonElement | null>(null);
  const tableGridRef = useRef<HTMLDivElement>(null);
  const resizeCleanupRef = useRef<(() => void) | null>(null);
  const rowResizeCleanupRef = useRef<(() => void) | null>(null);
  const resizeStateRef = useRef<{
    boundaryIndex: number;
    pointerId: number;
    startX: number;
    tableWidthPx: number;
    widths: number[];
  } | null>(null);
  const rowResizeStateRef = useRef<{
    rowIndex: number;
    pointerId: number;
    startY: number;
    startHeightPt: number;
    scale: number;
  } | null>(null);
  const rowCount = node.childCount;
  const columnCount = tableLogicalColumnCount(node);
  const tableAlign = chalkLeeTableAlign(node);
  const savedColumnWidths = readChalkLeeTableColumnWidths(node.attrs.columnWidthsPt, columnCount);
  const renderedColumnWidths = previewColumnWidths ?? savedColumnWidths ?? chalkLeeAutoTableColumnWeights(node);
  const columnPercentages = tableColumnPercentages(renderedColumnWidths);
  const columnPercentagesKey = columnPercentages.join(",");
  const savedWidthsPt = savedColumnWidths?.join(",");
  useEffect(() => {
    const table = tableGridRef.current?.querySelector<HTMLTableElement>(":scope > table[data-chalklee-table]");
    if (!table) return;
    let colgroup = table.querySelector<HTMLTableColElement>(":scope > colgroup[data-chalklee-table-columns]");
    if (!colgroup) {
      colgroup = document.createElement("colgroup");
      colgroup.dataset.chalkleeTableColumns = "";
      table.insertBefore(colgroup, table.firstChild);
    }
    colgroup.replaceChildren(...columnPercentages.map((percentage) => {
      const column = document.createElement("col");
      column.style.width = `${percentage}%`;
      return column;
    }));
    if (savedWidthsPt) table.dataset.columnWidthsPt = savedWidthsPt;
    else delete table.dataset.columnWidthsPt;
  }, [columnPercentagesKey, savedWidthsPt]);
  useEffect(() => {
    const grid = tableGridRef.current;
    const table = grid?.querySelector<HTMLTableElement>(":scope > table[data-chalklee-table]");
    if (!grid || !table) return;
    const refresh = () => {
      const gridRect = grid.getBoundingClientRect();
      const zoomScale = chalkLeeElementScale(grid);
      const rows = Array.from(table.querySelectorAll<HTMLTableRowElement>(":scope > tbody > tr[data-node-id]:not(.chalklee-page-gap-table)"));
      const next = rows.slice(0, rowCount).map((row) => {
        const rect = row.getBoundingClientRect();
        return { topPx: (rect.top - gridRect.top) / zoomScale, heightPx: rect.height / zoomScale };
      });
      setRowMetrics((current) => current.length === next.length && current.every((metric, index) =>
        Math.abs(metric.topPx - next[index].topPx) < .25 && Math.abs(metric.heightPx - next[index].heightPx) < .25
      ) ? current : next);
    };
    const frame = window.requestAnimationFrame(refresh);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(refresh);
    observer?.observe(table);
    window.addEventListener("resize", refresh);
    return () => {
      window.cancelAnimationFrame(frame);
      observer?.disconnect();
      window.removeEventListener("resize", refresh);
    };
  }, [columnPercentagesKey, node, rowCount]);
  useEffect(() => {
    const refresh = () => {
      let next: TableCellContext | null = null;
      let nextSelection: TableSelectionContext | null = null;
      try {
        const { selection } = editor.state;
        // A text range can start in a cell and end outside the table.
        // Only skip position lookups when neither end can own table controls.
        const resolvedCurrentPosition = typeof getPos === "function" && (selectedTableRect(editor) || inTableRow(selection))
          ? getPos() : undefined;
        const currentPosition = typeof resolvedCurrentPosition === "number" ? resolvedCurrentPosition : false;
        next = currentPosition === false ? null : tableCellContext(editor, currentPosition);
        nextSelection = currentPosition === false ? null : tableSelectionContext(editor, currentPosition);
      } catch {
        next = null;
        nextSelection = null;
      }
      setActiveCell((current) => current?.rowIndex === next?.rowIndex
        && current?.columnIndex === next?.columnIndex
        && current?.logicalColumnIndex === next?.logicalColumnIndex
        && current?.colspan === next?.colspan
        && current?.rowspan === next?.rowspan ? current : next);
      setCellSelection((current) => current?.rowSpan === nextSelection?.rowSpan
        && current?.columnSpan === nextSelection?.columnSpan
        && current?.cellCount === nextSelection?.cellCount
        && current?.multiple === nextSelection?.multiple
        && current?.top === nextSelection?.top
        && current?.bottom === nextSelection?.bottom
        && current?.left === nextSelection?.left
        && current?.right === nextSelection?.right
        && current?.rowSelection === nextSelection?.rowSelection
        && current?.columnSelection === nextSelection?.columnSelection ? current : nextSelection);
    };
    refresh();
    editor.on("selectionUpdate", refresh);
    editor.on("transaction", refresh);
    return () => {
      editor.off("selectionUpdate", refresh);
      editor.off("transaction", refresh);
    };
  }, [editor, getPos]);
  // The toolbar follows a long table down the screen. Sticky positioning cannot do it: the paper is scaled, so the
  // stuck place drifts from the table by the zoom and lands on its rows. Work it out on screen and scale it back.
  const toolsShown = Boolean(activeCell || cellSelection || openToolsMenu) || selected;
  usePaperToolScale(editor, tableToolsRef, toolsShown);
  useEffect(() => {
    const anchor = tableToolsAnchorRef.current;
    const figure = anchor?.parentElement;
    const scroller = anchor?.closest<HTMLElement>(".chalklee-editor-scroll") ?? editor.view.dom.closest<HTMLElement>(".chalklee-editor-scroll");
    if (!toolsShown || !anchor || !figure || !scroller) {
      setToolsOffsetPx(0);
      return;
    }
    let frame = 0;
    const update = () => {
      frame = 0;
      const box = figure.getBoundingClientRect();
      const tools = tableToolsRef.current?.getBoundingClientRect();
      // How far the toolbar's top sits above the anchor, on screen, at the current zoom.
      const reach = tools ? anchor.getBoundingClientRect().top - tools.top : 0;
      const stickAt = scroller.getBoundingClientRect().top + TABLE_TOOLS_STICKY_GAP_PX + reach;
      const offset = Math.max(0, Math.min(box.height, stickAt - box.top)) / chalkLeeElementScale(figure);
      setToolsOffsetPx((current) => Math.abs(current - offset) < .5 ? current : offset);
    };
    const schedule = () => { if (!frame) frame = window.requestAnimationFrame(update); };
    if (anchor.isConnected) update();
    else schedule();
    scroller.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(schedule);
    observer?.observe(figure);
    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      scroller.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      observer?.disconnect();
    };
  }, [editor, toolsShown]);
  useEffect(() => {
    if (!openToolsMenu) return;
    const focusFrame = window.requestAnimationFrame(() => {
      tableToolsMenuRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')?.focus();
    });
    const closeForOutsidePointer = (event: PointerEvent) => {
      if (event.target && tableToolsRef.current?.contains(event.target as globalThis.Node)) return;
      setOpenToolsMenu(null);
    };
    const closeForEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      setOpenToolsMenu(null);
      window.requestAnimationFrame(() => tableToolsTriggerRef.current?.focus());
    };
    document.addEventListener("pointerdown", closeForOutsidePointer, true);
    document.addEventListener("keydown", closeForEscape, true);
    return () => {
      window.cancelAnimationFrame(focusFrame);
      document.removeEventListener("pointerdown", closeForOutsidePointer, true);
      document.removeEventListener("keydown", closeForEscape, true);
    };
  }, [openToolsMenu]);
  const measuredColumnWidths = () => {
    const table = tableGridRef.current?.querySelector<HTMLTableElement>(":scope > table[data-chalklee-table]");
    const measuredTotalPt = table ? table.offsetWidth * 72 / 96 : columnCount * 72;
    const total = Number(node.attrs.widthPt) || measuredTotalPt;
    return columnPercentages.map(percentage => percentage * total / 100);
  };
  const previewColumnResize = (pointerId: number, clientX: number) => {
    const state = resizeStateRef.current;
    if (!state || state.pointerId !== pointerId || state.tableWidthPx <= 0) return;
    const totalPt = state.widths.reduce((sum, width) => sum + width, 0);
    setPreviewColumnWidths(resizeChalkLeeTableColumnBoundary(
      state.widths,
      state.boundaryIndex,
      (clientX - state.startX) * totalPt / state.tableWidthPx
    ));
  };
  const completeColumnResize = (pointerId: number, clientX: number, commit: boolean) => {
    const state = resizeStateRef.current;
    if (!state || state.pointerId !== pointerId) return;
    const totalPt = state.widths.reduce((sum, width) => sum + width, 0);
    const next = resizeChalkLeeTableColumnBoundary(
      state.widths,
      state.boundaryIndex,
      (clientX - state.startX) * totalPt / state.tableWidthPx
    );
    resizeCleanupRef.current?.();
    resizeCleanupRef.current = null;
    resizeStateRef.current = null;
    setResizingBoundary(null);
    const at = commit ? getPos() : undefined;
    if (typeof at === "number") setTableSize(editor, at, { columnWidthsPt: next }, null);
    setPreviewColumnWidths(null);
  };
  const startColumnResize = (boundaryIndex: number) => (event: React.PointerEvent<HTMLButtonElement>) => {
    const table = tableGridRef.current?.querySelector<HTMLTableElement>(":scope > table[data-chalklee-table]");
    // A right-click (or Control-click) on a line opens the table menu instead.
    if (!table || event.button !== 0 || event.ctrlKey) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    resizeStateRef.current = {
      boundaryIndex,
      pointerId: event.pointerId,
      startX: event.clientX,
      tableWidthPx: table.getBoundingClientRect().width,
      widths: measuredColumnWidths()
    };
    setPreviewColumnWidths(resizeStateRef.current.widths);
    setResizingBoundary(boundaryIndex);
    const pointerId = event.pointerId;
    const move = (pointerEvent: PointerEvent) => {
      if (pointerEvent.pointerId !== pointerId) return;
      pointerEvent.preventDefault();
      previewColumnResize(pointerId, pointerEvent.clientX);
    };
    const startX = event.clientX;
    const finish = (pointerEvent: PointerEvent) => {
      if (pointerEvent.pointerId !== pointerId) return;
      pointerEvent.preventDefault();
      // A click on a cell border without dragging is a click in the cell, not a width change.
      const clicked = pointerEvent.type === "pointerup" && Math.abs(pointerEvent.clientX - startX) < CHALKLEE_TABLE_CLICK_SLOP_PX;
      completeColumnResize(pointerId, clicked ? startX : pointerEvent.clientX, pointerEvent.type === "pointerup" && !clicked);
      if (clicked) placeChalkLeeCaretInCellAt(editor, pointerEvent.clientX, pointerEvent.clientY, pointerEvent.shiftKey);
    };
    window.addEventListener("pointermove", move, { capture: true, passive: false });
    window.addEventListener("pointerup", finish, { capture: true, passive: false });
    window.addEventListener("pointercancel", finish, { capture: true, passive: false });
    resizeCleanupRef.current = () => {
      window.removeEventListener("pointermove", move, true);
      window.removeEventListener("pointerup", finish, true);
      window.removeEventListener("pointercancel", finish, true);
    };
  };
  /** The width of the text the table stands in. */
  const availableWidthPt = () => (tableGridRef.current?.parentElement?.clientWidth ?? 0) * 72 / 96;
  const setTableWidth = (widthPt: number, heightsPt: Array<number | null> | null = null) => {
    if (position === false) return;
    const next = resizeChalkLeeTableWidth(measuredColumnWidths(), widthPt, availableWidthPt());
    // Columns that follow their content go on doing so in the new width.
    setTableSize(editor, position, savedColumnWidths ? next : { widthPt: next.widthPt }, heightsPt);
  };
  /** Drags the table's right edge, or the corner that takes its height along: every row in proportion. */
  const startTableResize = (corner: boolean) => (event: React.PointerEvent<HTMLButtonElement>) => {
    const grid = tableGridRef.current;
    if (!grid || event.button !== 0 || event.ctrlKey) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    const { pointerId, clientX: startX, clientY: startY } = event, scale = chalkLeeElementScale(grid);
    const widths = measuredColumnWidths(), startPt = grid.offsetWidth * 72 / 96, availablePt = availableWidthPt();
    const startHeights = corner ? Array.from({ length: rowCount }, (_, index) => measuredRowHeightPt(index)) : [];
    // Either way the corner is dragged, the other only follows once it is meant to: a level drag leaves the heights alone.
    const moved = (delta: number) => !corner || Math.abs(delta) >= CHALKLEE_TABLE_CLICK_SLOP_PX;
    // A centred table grows equally on both sides. Its right edge follows the pointer.
    const widthPerPixel = (tableAlign === "center" ? 2 : 1) * 72 / 96 / scale;
    const widthAt = (clientX: number) => moved(clientX - startX) ? startPt + (clientX - startX) * widthPerPixel : null;
    const heightsAt = (clientY: number) => corner && moved(clientY - startY)
      ? resizeChalkLeeTableRowHeights(startHeights, (clientY - startY) / scale * 72 / 96) : null;
    const previewHeights = (heights: number[] | null) => startHeights.forEach((_, index) =>
      previewRowHeight(index, heights ? heights[index] : node.child(index).attrs.heightPt));
    setPreviewTableWidth({ widthPt: node.attrs.widthPt ?? null, corner });
    const move = (pointerEvent: PointerEvent) => {
      if (pointerEvent.pointerId !== pointerId) return;
      pointerEvent.preventDefault();
      const widthPt = widthAt(pointerEvent.clientX);
      setPreviewTableWidth({ widthPt: widthPt == null ? node.attrs.widthPt ?? null : resizeChalkLeeTableWidth(widths, widthPt, availablePt).widthPt, corner });
      previewHeights(heightsAt(pointerEvent.clientY));
    };
    const finish = (pointerEvent: PointerEvent) => {
      if (pointerEvent.pointerId !== pointerId) return;
      pointerEvent.preventDefault();
      resizeCleanupRef.current?.();
      resizeCleanupRef.current = null;
      setPreviewTableWidth(null);
      const { clientX, clientY, shiftKey, type } = pointerEvent, heights = heightsAt(clientY);
      previewHeights(heights);
      // A row its content keeps taller than it was dragged to stays as tall as its content, whatever is written in it later.
      const settled = heights?.map((height, index) => (tableRowElement(index)?.getBoundingClientRect().height ?? 0) / scale * 72 / 96 > height + 1 ? null : height) ?? null;
      previewHeights(null);
      if (type !== "pointerup") return;
      // A click on the edge without dragging is a click in the cell beside it.
      if (Math.abs(clientX - startX) < CHALKLEE_TABLE_CLICK_SLOP_PX && !heights) {
        const box = grid.getBoundingClientRect();
        placeChalkLeeCaretInCellAt(editor, Math.min(clientX, box.right - 2), Math.min(clientY, box.bottom - 2), shiftKey);
        return;
      }
      const widthPt = widthAt(clientX);
      if (widthPt != null) setTableWidth(widthPt, settled);
      else if (position !== false) setTableSize(editor, position, {}, settled);
    };
    window.addEventListener("pointermove", move, { capture: true, passive: false });
    window.addEventListener("pointerup", finish, { capture: true, passive: false });
    window.addEventListener("pointercancel", finish, { capture: true, passive: false });
    resizeCleanupRef.current = () => {
      window.removeEventListener("pointermove", move, true);
      window.removeEventListener("pointerup", finish, true);
      window.removeEventListener("pointercancel", finish, true);
    };
  };
  const resizeTableWithKeyboard = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    event.stopPropagation();
    setTableWidth((tableGridRef.current?.offsetWidth ?? 0) * 72 / 96 + (event.key === "ArrowLeft" ? -6 : 6));
  };
  useEffect(() => () => {
    resizeCleanupRef.current?.();
    rowResizeCleanupRef.current?.();
  }, []);
  const resizeColumnWithKeyboard = (boundaryIndex: number) => (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    event.stopPropagation();
    updateAttributes({
      columnWidthsPt: resizeChalkLeeTableColumnBoundary(measuredColumnWidths(), boundaryIndex, event.key === "ArrowLeft" ? -6 : 6)
    });
  };
  const tableRowElement = (rowIndex: number) => tableGridRef.current
    ?.querySelectorAll<HTMLTableRowElement>(":scope > table[data-chalklee-table] > tbody > tr[data-node-id]:not(.chalklee-page-gap-table)")
    .item(rowIndex) ?? null;
  /** Shows heights while they are dragged. The editor draws a row again when it sees its style change, so it does not look. */
  const previewRowHeight = (rowIndex: number, heightPt: number | null | undefined) => {
    const rowElement = tableRowElement(rowIndex), { domObserver } = editor.view as unknown as { domObserver: { stop(): void; start(): void } };
    if (!rowElement) return;
    domObserver.stop();
    try { rowElement.style.height = heightPt == null ? "" : `${heightPt}pt`; } finally { domObserver.start(); }
  };
  const measuredRowHeightPt = (rowIndex: number) => {
    const rowElement = tableRowElement(rowIndex);
    const measuredPx = rowMetrics[rowIndex]?.heightPx
      ?? (rowElement ? rowElement.getBoundingClientRect().height / chalkLeeElementScale(rowElement) : 0);
    return Math.max(CHALKLEE_TABLE_MIN_ROW_HEIGHT_PT, measuredPx * 72 / 96);
  };
  const previewRowResize = (pointerId: number, clientY: number) => {
    const state = rowResizeStateRef.current;
    if (!state || state.pointerId !== pointerId) return null;
    const next = resizeChalkLeeTableRowHeight(
      state.startHeightPt,
      (clientY - state.startY) / state.scale * 72 / 96
    );
    previewRowHeight(state.rowIndex, next);
    return next;
  };
  const completeRowResize = (pointerId: number, clientY: number, commit: boolean) => {
    const state = rowResizeStateRef.current;
    if (!state || state.pointerId !== pointerId) return;
    const next = previewRowResize(pointerId, clientY);
    rowResizeCleanupRef.current?.();
    rowResizeCleanupRef.current = null;
    rowResizeStateRef.current = null;
    setResizingRow(null);
    if (commit && next != null && position !== false) {
      setTableRowHeight(editor, position, state.rowIndex, next);
    } else {
      previewRowHeight(state.rowIndex, node.child(state.rowIndex)?.attrs.heightPt);
    }
  };
  const startRowResize = (rowIndex: number) => (event: React.PointerEvent<HTMLButtonElement>) => {
    const rowElement = tableRowElement(rowIndex);
    if (!rowElement || event.button !== 0 || event.ctrlKey) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    rowResizeStateRef.current = {
      rowIndex,
      pointerId: event.pointerId,
      startY: event.clientY,
      startHeightPt: measuredRowHeightPt(rowIndex),
      scale: chalkLeeElementScale(rowElement)
    };
    setResizingRow(rowIndex);
    const pointerId = event.pointerId;
    const move = (pointerEvent: PointerEvent) => {
      if (pointerEvent.pointerId !== pointerId) return;
      pointerEvent.preventDefault();
      previewRowResize(pointerId, pointerEvent.clientY);
    };
    const startY = event.clientY;
    const finish = (pointerEvent: PointerEvent) => {
      if (pointerEvent.pointerId !== pointerId) return;
      pointerEvent.preventDefault();
      // A click near the row border without dragging goes into the cell and leaves its height automatic.
      const clicked = pointerEvent.type === "pointerup" && Math.abs(pointerEvent.clientY - startY) < CHALKLEE_TABLE_CLICK_SLOP_PX;
      completeRowResize(pointerId, clicked ? startY : pointerEvent.clientY, pointerEvent.type === "pointerup" && !clicked);
      if (clicked) placeChalkLeeCaretInCellAt(editor, pointerEvent.clientX, pointerEvent.clientY, pointerEvent.shiftKey);
    };
    window.addEventListener("pointermove", move, { capture: true, passive: false });
    window.addEventListener("pointerup", finish, { capture: true, passive: false });
    window.addEventListener("pointercancel", finish, { capture: true, passive: false });
    rowResizeCleanupRef.current = () => {
      window.removeEventListener("pointermove", move, true);
      window.removeEventListener("pointerup", finish, true);
      window.removeEventListener("pointercancel", finish, true);
    };
  };
  const resizeRowWithKeyboard = (rowIndex: number) => (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    event.preventDefault();
    event.stopPropagation();
    if (position === false) return;
    setTableRowHeight(editor, position, rowIndex, resizeChalkLeeTableRowHeight(
      measuredRowHeightPt(rowIndex),
      event.key === "ArrowUp" ? -3 : 3
    ));
  };
  /** The stretches of a column line to put drag handles on: not through merged cells, not across a page gap. */
  const columnLineSegments = (boundaryIndex: number): Array<{ key: string; style: React.CSSProperties }> => {
    if (rowMetrics.length !== rowCount) return [{ key: "all", style: {} }];
    const segments: Array<{ key: string; style: React.CSSProperties }> = [];
    for (const [start, end] of chalkLeeTableLineRuns(node, "column", boundaryIndex)) {
      let from = start;
      for (let row = start + 1; row <= end; row += 1) {
        const previous = rowMetrics[row - 1];
        if (row < end && rowMetrics[row].topPx <= previous.topPx + previous.heightPx + 1) continue;
        const top = rowMetrics[from].topPx;
        segments.push({ key: String(from), style: { top, height: previous.topPx + previous.heightPx - top, bottom: "auto" } });
        from = row;
      }
    }
    return segments;
  };
  const selectAxis = (axis: "row" | "column", index: number) => (event: React.MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
    if (position !== false) selectTableAxis(editor, position, axis, index, event.shiftKey);
  };
  const selectAllCells = (event: React.MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
    if (position !== false) selectWholeTable(editor, position);
  };
  const tableWidthPt: number | null = previewTableWidth ? previewTableWidth.widthPt : node.attrs.widthPt ?? null;
  const selectedRowTop = cellSelection?.top ?? activeCell?.rowIndex ?? 0;
  const selectedRowBottom = cellSelection?.bottom ?? (activeCell ? activeCell.rowIndex + 1 : 0);
  const repeatHeaderRowCount = tableRepeatHeaderRowCount(node);
  const requestedRepeatHeaderRowCount = selectedRowTop === 0 ? selectedRowBottom : 0;
  const canSetRepeatHeaderRows = requestedRepeatHeaderRowCount > 0
    && tableCanRepeatHeaderRows(node, requestedRepeatHeaderRowCount);
  const canResetSelectedRowHeight = selectedRowBottom > selectedRowTop
    && Array.from({ length: selectedRowBottom - selectedRowTop }, (_, offset) => node.child(selectedRowTop + offset))
      .some((row) => row?.attrs.heightPt != null);
  const toggleToolsMenu = (menu: "row" | "column" | "more") => (event: React.MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
    tableToolsTriggerRef.current = event.currentTarget;
    setOpenToolsMenu((current) => current === menu ? null : menu);
  };
  const openToolsMenuWithKeyboard = (menu: "row" | "column" | "more") => (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== "ArrowDown") return;
    event.preventDefault();
    event.stopPropagation();
    tableToolsTriggerRef.current = event.currentTarget;
    setOpenToolsMenu(menu);
  };
  const runMenuAction = (action: () => void) => (event: React.MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
    setOpenToolsMenu(null);
    action();
    window.requestAnimationFrame(() => editor.view.focus());
  };
  const navigateToolsMenu = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)'));
    if (!items.length) return;
    event.preventDefault();
    event.stopPropagation();
    const currentIndex = items.indexOf(document.activeElement as HTMLButtonElement);
    const nextIndex = event.key === "Home" ? 0
      : event.key === "End" ? items.length - 1
        : event.key === "ArrowUp" ? (currentIndex <= 0 ? items.length - 1 : currentIndex - 1)
          : currentIndex < 0 || currentIndex >= items.length - 1 ? 0 : currentIndex + 1;
    items[nextIndex]?.focus();
  };
  const run = (action: () => void) => (event: React.MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    action();
  };
  const hasTableSelection = Boolean(activeCell && cellSelection);
  // A table narrower than the line stands at its left, centre or right; aligning it offers the same for the others,
  // beside the buttons, until the table is left.
  const [alignedTables, countAlignedTables] = useState(0);
  useEffect(() => { if (!toolsShown) countAlignedTables(0); }, [toolsShown]);
  const allTables = alignedTables ? chalkLeeAlignTablesTransaction(editor.state, tableAlign) : null;
  const alignTable = (align: ChalkLeeBlockAlign) => {
    const transaction = position === false ? null : chalkLeeAlignTableTransaction(editor.state, position, align);
    if (transaction) { editor.view.dispatch(transaction); editor.view.dispatch(closeHistory(editor.state.tr)); }
    countAlignedTables(count => count + 1);
  };
  const alignAllTables = () => {
    const all = chalkLeeAlignTablesTransaction(editor.state, tableAlign);
    if (!all?.changed) return;
    editor.view.dispatch(all.transaction); editor.view.dispatch(closeHistory(editor.state.tr));
    dispatchChalkLeeFreeAuthoringStatus(editor.view, "tables-aligned", String(all.changed));
  };
  const canMergeSelection = Boolean(cellSelection?.multiple && mergeCells(editor.state));
  const canSplitSelection = Boolean(hasTableSelection && splitChalkLeeCells(editor.state));
  // Read out for screen readers only; the highlighted cells already show it on the paper.
  const selectionStatus = !activeCell
    ? ""
    : cellSelection?.rowSelection && cellSelection.columnSelection
      ? "已选整张表格"
      : cellSelection?.rowSelection
        ? `已选第 ${cellSelection.top + 1}${cellSelection.rowSpan > 1 ? `–${cellSelection.bottom}` : ""} 行`
        : cellSelection?.columnSelection
          ? `已选第 ${cellSelection.left + 1}${cellSelection.columnSpan > 1 ? `–${cellSelection.right}` : ""} 列`
          : cellSelection?.multiple
            ? `已选 ${cellSelection.rowSpan} 行 ${cellSelection.columnSpan} 列`
            : `第 ${activeCell.rowIndex + 1} 行第 ${activeCell.logicalColumnIndex + 1} 列`;
  const selectedRowCount = cellSelection?.multiple ? cellSelection.rowSpan : 1;
  const selectedColumnCount = cellSelection?.multiple ? cellSelection.columnSpan : 1;
  const rowsWord = selectedRowCount > 1 ? ` ${selectedRowCount} 行` : "行";
  const columnsWord = selectedColumnCount > 1 ? ` ${selectedColumnCount} 列` : "列";
  const mergeSelection = () => runTableCommand(editor, mergeChalkLeeCells);
  const splitSelection = () => runTableCommand(editor, splitChalkLeeCells);
  const insertRows = (side: "before" | "after") => insertChalkLeeTableRows(editor, side);
  const insertColumns = (side: "before" | "after") => {
    if (position !== false) runTableColumnCommand(editor, position, side === "before" ? "add-before" : "add-after");
  };
  const deleteRows = () => runTableCommand(editor, deleteRow);
  const deleteColumns = () => {
    if (position !== false) runTableColumnCommand(editor, position, "delete");
  };
  const closeContextMenu = useCallback((restoreFocus?: boolean) => {
    setContextMenu(null);
    if (restoreFocus) window.requestAnimationFrame(() => { if (!editor.isDestroyed) editor.view.focus(); });
  }, [editor]);
  useEffect(() => {
    const grid = tableGridRef.current;
    if (!grid) return;
    const open = (event: MouseEvent) => {
      // On a cell's border the click lands on the handle for dragging the line; the menu is for the cell beneath.
      const cell = (event.target as Element | null)?.closest?.("td") ?? chalkLeeTableCellElementAt(editor, event.clientX, event.clientY);
      if (!cell || cell.closest(".chalklee-table-grid") !== grid || !editor.isEditable) return;
      event.preventDefault();
      // Right-clicking outside the selected cells first puts the caret where the click was, as Word does.
      if (!cell.classList.contains("selectedCell") && !cell.hasAttribute("data-chalklee-active-cell")) {
        const found = editor.view.posAtCoords({ left: event.clientX, top: event.clientY });
        if (found && cell.contains(editor.view.domAtPos(found.pos).node)) {
          editor.view.dispatch(editor.state.tr.setSelection(TextSelection.near(editor.state.doc.resolve(found.pos))));
          editor.view.focus();
        } else {
          placeChalkLeeCaretInCellAt(editor, event.clientX, event.clientY);
        }
      }
      setOpenToolsMenu(null);
      setContextMenu({ x: event.clientX, y: event.clientY });
    };
    grid.addEventListener("contextmenu", open);
    return () => grid.removeEventListener("contextmenu", open);
  }, [editor]);
  const contextMenuItems = (): AppContextMenuItem[] => {
    const size = chalkLeeTableSelectionSize(editor.state);
    const rows = size.rows > 1 ? ` ${size.rows} 行` : "行";
    const columns = size.columns > 1 ? ` ${size.columns} 列` : "列";
    const canMerge = editor.state.selection instanceof CellSelection
      && editor.state.selection.$anchorCell.pos !== editor.state.selection.$headCell.pos && mergeCells(editor.state);
    const canSplit = splitChalkLeeCells(editor.state);
    return [
      ...(canMerge ? [{ value: "merge", label: "合并单元格", icon: <Merge size={14} />, onSelect: mergeSelection }] : []),
      ...(canSplit ? [{ value: "split", label: "拆分单元格", icon: <Split size={14} />, onSelect: splitSelection }] : []),
      { value: "row-before", label: `在上方插入${rows}`, icon: <BetweenHorizontalStart size={14} />, separatorBefore: canMerge || canSplit, onSelect: () => insertRows("before") },
      { value: "row-after", label: `在下方插入${rows}`, icon: <BetweenHorizontalEnd size={14} />, onSelect: () => insertRows("after") },
      { value: "column-before", label: `在左侧插入${columns}`, icon: <BetweenVerticalStart size={14} />, onSelect: () => insertColumns("before") },
      { value: "column-after", label: `在右侧插入${columns}`, icon: <BetweenVerticalEnd size={14} />, onSelect: () => insertColumns("after") },
      { value: "delete-rows", label: "删除所选行", icon: <Trash2 size={14} />, tone: "danger", separatorBefore: true, disabled: rowCount <= size.rows, onSelect: deleteRows },
      { value: "delete-columns", label: "删除所选列", icon: <Trash2 size={14} />, tone: "danger", disabled: columnCount <= size.columns, onSelect: deleteColumns }
    ];
  };
  return (
    <NodeViewWrapper as="figure" className={`chalklee-table-node${selected ? " selected" : ""}${deletePreview ? " is-delete-preview" : ""}`} data-node-id={node.attrs.id}>
      <div ref={tableToolsAnchorRef} className="chalklee-table-tools-anchor" contentEditable={false} data-chalklee-table-controls="" style={toolsOffsetPx ? { top: toolsOffsetPx } : undefined}>
        <div ref={tableToolsRef} className="chalklee-table-tools" data-active={toolsShown || undefined} role="toolbar" aria-label="表格操作" contentEditable={false}>
        <span className="chalklee-table-tools-status" role="status" aria-live="polite">{selectionStatus}</span>
        <div className="chalklee-table-tool-group row-menu">
          <button
            type="button"
            className={`chalklee-table-tool-trigger${openToolsMenu === "row" ? " active" : ""}`}
            disabled={!hasTableSelection}
            aria-haspopup="menu"
            aria-expanded={openToolsMenu === "row"}
            aria-controls={`chalklee-table-row-menu-${String(node.attrs.id)}`}
            title="行操作"
            onClick={toggleToolsMenu("row")}
            onKeyDown={openToolsMenuWithKeyboard("row")}
          ><Rows3 size={15} strokeWidth={1.9} /><span>行</span><ChevronDown size={11} /></button>
          {openToolsMenu === "row" ? (
            <div
              ref={tableToolsMenuRef}
              id={`chalklee-table-row-menu-${String(node.attrs.id)}`}
              className="chalklee-table-tools-menu"
              role="menu"
              aria-label="行操作"
              onKeyDown={navigateToolsMenu}
            >
              <header><Rows3 size={13} /><span>行操作</span></header>
              <TableToolsMenuItem icon={<BetweenHorizontalStart size={14} />} label={`在上方插入${rowsWord}`} disabled={!hasTableSelection} onClick={runMenuAction(() => insertRows("before"))} />
              <TableToolsMenuItem icon={<BetweenHorizontalEnd size={14} />} label={`在下方插入${rowsWord}`} disabled={!hasTableSelection} onClick={runMenuAction(() => insertRows("after"))} />
              <TableToolsMenuItem icon={<Rows3 size={14} />} label="选择所在行" disabled={!activeCell || position === false} onClick={runMenuAction(() => {
                if (activeCell && position !== false) selectTableAxis(editor, position, "row", activeCell.rowIndex, false);
              })} />
              <div className="chalklee-table-tools-menu-separator" role="separator" />
              <TableToolsMenuItem
                icon={repeatHeaderRowCount > 0 ? <Check size={14} /> : <Repeat2 size={14} />}
                label={repeatHeaderRowCount > 0
                  ? `取消重复标题行（前 ${repeatHeaderRowCount} 行）`
                  : requestedRepeatHeaderRowCount > 1
                    ? `将前 ${requestedRepeatHeaderRowCount} 行设为重复标题行`
                    : "重复标题行"}
                disabled={position === false || (repeatHeaderRowCount === 0 && !canSetRepeatHeaderRows)}
                onClick={runMenuAction(() => {
                  if (position !== false) setTableRepeatHeaderRows(
                    editor,
                    position,
                    repeatHeaderRowCount > 0 ? 0 : requestedRepeatHeaderRowCount
                  );
                })}
              />
              <div className="chalklee-table-tools-menu-separator" role="separator" />
              <TableToolsMenuItem icon={<Trash2 size={14} />} label="删除所选行" danger disabled={!hasTableSelection || rowCount <= (cellSelection?.rowSpan ?? 1)} onClick={runMenuAction(deleteRows)} />
            </div>
          ) : null}
        </div>
        <div className="chalklee-table-tool-group column-menu">
          <button
            type="button"
            className={`chalklee-table-tool-trigger${openToolsMenu === "column" ? " active" : ""}`}
            disabled={!hasTableSelection}
            aria-haspopup="menu"
            aria-expanded={openToolsMenu === "column"}
            aria-controls={`chalklee-table-column-menu-${String(node.attrs.id)}`}
            title="列操作"
            onClick={toggleToolsMenu("column")}
            onKeyDown={openToolsMenuWithKeyboard("column")}
          ><Columns3 size={15} strokeWidth={1.9} /><span>列</span><ChevronDown size={11} /></button>
          {openToolsMenu === "column" ? (
            <div
              ref={tableToolsMenuRef}
              id={`chalklee-table-column-menu-${String(node.attrs.id)}`}
              className="chalklee-table-tools-menu"
              role="menu"
              aria-label="列操作"
              onKeyDown={navigateToolsMenu}
            >
              <header><Columns3 size={13} /><span>列操作</span></header>
              <TableToolsMenuItem icon={<BetweenVerticalStart size={14} />} label={`在左侧插入${columnsWord}`} disabled={!hasTableSelection} onClick={runMenuAction(() => insertColumns("before"))} />
              <TableToolsMenuItem icon={<BetweenVerticalEnd size={14} />} label={`在右侧插入${columnsWord}`} disabled={!hasTableSelection} onClick={runMenuAction(() => insertColumns("after"))} />
              <TableToolsMenuItem icon={<Columns3 size={14} />} label="选择所在列" disabled={!activeCell || position === false} onClick={runMenuAction(() => {
                if (activeCell && position !== false) selectTableAxis(editor, position, "column", activeCell.logicalColumnIndex, false);
              })} />
              <div className="chalklee-table-tools-menu-separator" role="separator" />
              <TableToolsMenuItem icon={<Trash2 size={14} />} label="删除所选列" danger disabled={!hasTableSelection || columnCount <= (cellSelection?.columnSpan ?? 1)} onClick={runMenuAction(deleteColumns)} />
            </div>
          ) : null}
        </div>
        <i className="chalklee-table-tools-divider" aria-hidden="true" />
        <button
          type="button"
          className="chalklee-table-tool-action"
          disabled={!canMergeSelection}
          title={canMergeSelection ? "合并单元格" : "拖过几个格子或按住 Shift 点选，再合并"}
          aria-label="合并单元格"
          onClick={run(mergeSelection)}
        ><Merge size={15} strokeWidth={1.9} /><span>合并</span></button>
        <button
          type="button"
          className="chalklee-table-tool-action"
          disabled={!canSplitSelection}
          title="拆分单元格"
          aria-label="拆分单元格"
          onClick={run(splitSelection)}
        ><Split size={15} strokeWidth={1.9} /><span>拆分</span></button>
        <i className="chalklee-table-tools-divider" aria-hidden="true" />
        {tableWidthPt != null ? <>
          {(["left", "center", "right"] as const).map(align => {
            const Icon = TABLE_ALIGN_ICONS[align];
            return <button key={align} type="button" className={`chalklee-table-tool-trigger icon-only${tableAlign === align ? " active" : ""}`}
              title={`表格${TABLE_ALIGN_NAMES[align]}`} aria-label={`表格${TABLE_ALIGN_NAMES[align]}`} aria-pressed={tableAlign === align}
              onClick={run(() => alignTable(align))}><Icon size={15} strokeWidth={1.9} /></button>;
          })}
          {allTables?.changed ? <button type="button" className="chalklee-table-tool-action chalklee-table-align-all"
            title={`把另外 ${allTables.changed} 张表格也${TABLE_ALIGN_NAMES[tableAlign]}，以后插入的表格也这样，可撤销`}
            onClick={run(alignAllTables)}>全部{TABLE_ALIGN_NAMES[tableAlign]}</button> : null}
          <i className="chalklee-table-tools-divider" aria-hidden="true" />
        </> : null}
        <button
          type="button"
          className="chalklee-table-tool-trigger icon-only chalklee-table-tools-delete"
          title="删除整张表格（可撤销）"
          aria-label="删除整张表格"
          onMouseDown={(event) => event.preventDefault()}
          onMouseEnter={() => setDeletePreview(true)}
          onMouseLeave={() => setDeletePreview(false)}
          onFocus={() => setDeletePreview(true)}
          onBlur={() => setDeletePreview(false)}
          onClick={run(() => {
            setDeletePreview(false);
            deleteNode();
            dispatchChalkLeeFreeAuthoringStatus(editor.view, "part-deleted", "表格");
          })}
        ><Trash2 size={15} strokeWidth={1.9} /></button>
        <div className="chalklee-table-tool-group more-menu">
          <button
            type="button"
            className={`chalklee-table-tool-trigger icon-only${openToolsMenu === "more" ? " active" : ""}`}
            aria-label="更多表格操作"
            title="更多表格操作"
            aria-haspopup="menu"
            aria-expanded={openToolsMenu === "more"}
            aria-controls={`chalklee-table-more-menu-${String(node.attrs.id)}`}
            onClick={toggleToolsMenu("more")}
            onKeyDown={openToolsMenuWithKeyboard("more")}
          ><MoreHorizontal size={16} strokeWidth={1.9} /></button>
          {openToolsMenu === "more" ? (
            <div
              ref={tableToolsMenuRef}
              id={`chalklee-table-more-menu-${String(node.attrs.id)}`}
              className="chalklee-table-tools-menu"
              role="menu"
              aria-label="更多表格操作"
              onKeyDown={navigateToolsMenu}
            >
              <header><MoreHorizontal size={14} /><span>更多表格操作</span></header>
              {chalkLeeCanPutLoose(editor.state) ? <TableToolsMenuItem icon={<ListEnd size={14} />} label="放进题目" onClick={event => {
                event.preventDefault();
                event.stopPropagation();
                setOpenToolsMenu(null);
                // Its list takes the keyboard, which the menu's other actions give back to the paper.
                if (tableToolsRef.current) openChalkLeePut(editor.view, tableToolsRef.current);
              }} /> : null}
              <TableToolsMenuItem icon={<Grip size={14} />} label="选择整张表格" disabled={position === false} onClick={runMenuAction(() => {
                if (position !== false) selectWholeTable(editor, position);
              })} />
              <TableToolsMenuItem icon={<Equal size={14} />} label="平均分布列宽" onClick={runMenuAction(() => updateAttributes({ columnWidthsPt: equalChalkLeeTableColumnWidths(columnCount, measuredColumnWidths().reduce((a, b) => a + b, 0)) }))} />
              <TableToolsMenuItem icon={<Columns3 size={14} />} label="按内容调整列宽" disabled={!savedColumnWidths} onClick={runMenuAction(() => updateAttributes({ columnWidthsPt: null }))} />
              <TableToolsMenuItem icon={<Rows3 size={14} />} label="恢复所选行自动高度" disabled={!canResetSelectedRowHeight || position === false} onClick={runMenuAction(() => {
                if (position !== false) resetTableRowHeights(editor, position, selectedRowTop, selectedRowBottom);
              })} />
              <TableToolsMenuItem icon={<Grip size={14} />} label={node.attrs.borderless === true ? "显示边框" : "隐藏边框"} onClick={runMenuAction(() => updateAttributes({ borderless: node.attrs.borderless === true ? null : true }))} />
            </div>
          ) : null}
        </div>
        </div>
      </div>
      <div
        ref={tableGridRef}
        className={`chalklee-table-grid${previewTableWidth?.corner ? " resizing-corner" : resizingBoundary == null && !previewTableWidth ? "" : " resizing-columns"}${resizingRow == null ? "" : " resizing-rows"}`}
        style={tableWidthPt == null ? undefined : { width: `${tableWidthPt}pt`, maxWidth: "100%", ...TABLE_PLACES[tableAlign] }}
      >
        <ChalkLeeNodeViewContent as="table" nodeView={{ editor, node, getPos }} data-chalklee-table="" data-table-id={node.attrs.id ?? undefined}
          data-borderless={node.attrs.borderless === true ? "true" : undefined}
          // Drawn its own way, every part of it: none of the paper's look or colour shows through.
          {...node.attrs.style ? chalkLeeTableStyleAttributes(node.attrs.style) : {}}
          style={node.attrs.style ? chalkLeeTableStyleVariables(node.attrs.style, true) as CSSProperties : undefined} />
        <button
          type="button"
          className={`chalklee-table-select-all${cellSelection?.rowSelection && cellSelection.columnSelection ? " active" : ""}`}
          aria-label="选择整张表格"
          aria-pressed={Boolean(cellSelection?.rowSelection && cellSelection.columnSelection)}
          title="选择整张表格"
          contentEditable={false}
          data-chalklee-table-controls=""
          onMouseDown={(event) => event.preventDefault()}
          onClick={selectAllCells}
        ><Grip size={10} /></button>
        <div className="chalklee-table-column-selector-layer" data-chalklee-table-controls="" aria-label="选择表格列" contentEditable={false}>
          {columnPercentages.map((width, columnIndex) => {
            const left = columnPercentages.slice(0, columnIndex).reduce((sum, value) => sum + value, 0);
            const active = Boolean(cellSelection?.columnSelection && cellSelection.left <= columnIndex && cellSelection.right > columnIndex);
            return <button
              key={columnIndex}
              type="button"
              className={`chalklee-table-column-selector${active ? " active" : ""}`}
              style={{ left: `${left}%`, width: `${width}%` }}
              aria-label={`选择第 ${columnIndex + 1} 列`}
              aria-pressed={active}
              title={`选择第 ${columnIndex + 1} 列；按住 Shift 连续选择`}
              onMouseDown={(event) => event.preventDefault()}
              onClick={selectAxis("column", columnIndex)}
            />;
          })}
        </div>
        <div className="chalklee-table-row-selector-layer" data-chalklee-table-controls="" aria-label="选择表格行" contentEditable={false}>
          {rowMetrics.map((metric, rowIndex) => {
            const active = Boolean(cellSelection?.rowSelection && cellSelection.top <= rowIndex && cellSelection.bottom > rowIndex);
            return <button
              key={rowIndex}
              type="button"
              className={`chalklee-table-row-selector${active ? " active" : ""}`}
              style={{ top: metric.topPx, height: metric.heightPx }}
              aria-label={`选择第 ${rowIndex + 1} 行`}
              aria-pressed={active}
              title={`选择第 ${rowIndex + 1} 行；按住 Shift 连续选择`}
              onMouseDown={(event) => event.preventDefault()}
              onClick={selectAxis("row", rowIndex)}
            />;
          })}
        </div>
        <div className="chalklee-table-row-resize-layer" data-chalklee-table-controls="" aria-label="表格行高调整" contentEditable={false}>
          {rowMetrics.flatMap((metric, rowIndex) => chalkLeeTableLineRuns(node, "row", rowIndex).map(([start, end], run) => (
            <button
              key={`${rowIndex}-${start}`}
              type="button"
              tabIndex={run === 0 ? undefined : -1}
              className={`chalklee-table-row-resize-handle${resizingRow === rowIndex ? " active" : ""}`}
              style={{
                top: metric.topPx + metric.heightPx,
                left: `${columnPercentages.slice(0, start).reduce((sum, value) => sum + value, 0)}%`,
                width: `${columnPercentages.slice(start, end).reduce((sum, value) => sum + value, 0)}%`
              }}
              role="separator"
              aria-orientation="horizontal"
              aria-label={`调整第 ${rowIndex + 1} 行高度`}
              aria-valuemin={CHALKLEE_TABLE_MIN_ROW_HEIGHT_PT}
              aria-valuenow={Math.round(measuredRowHeightPt(rowIndex))}
              title="拖动调整行高；双击恢复自动行高"
              onPointerDown={startRowResize(rowIndex)}
              onKeyDown={resizeRowWithKeyboard(rowIndex)}
              onDoubleClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                if (position !== false) setTableRowHeight(editor, position, rowIndex, null);
              }}
            />
          )))}
        </div>
        <div className="chalklee-table-column-resize-layer" data-chalklee-table-controls="" aria-label="表格列宽调整" contentEditable={false}>
          {columnPercentages.slice(0, -1).flatMap((_, boundaryIndex) => {
            const cumulativePercentage = columnPercentages.slice(0, boundaryIndex + 1).reduce((sum, width) => sum + width, 0);
            const cumulativeWidth = renderedColumnWidths.slice(0, boundaryIndex + 1).reduce((sum, width) => sum + width, 0);
            const totalWidth = renderedColumnWidths.reduce((sum, width) => sum + width, 0);
            return columnLineSegments(boundaryIndex).map((segment, run) => (
              <button
                key={`${boundaryIndex}-${segment.key}`}
                type="button"
                tabIndex={run === 0 ? undefined : -1}
                className={`chalklee-table-column-resize-handle${resizingBoundary === boundaryIndex ? " active" : ""}`}
                style={{ left: `${cumulativePercentage}%`, ...segment.style }}
                role="separator"
                aria-orientation="vertical"
                aria-label={`调整第 ${boundaryIndex + 1} 列和第 ${boundaryIndex + 2} 列宽度`}
                aria-valuemin={36}
                aria-valuemax={Math.max(36, Math.round(totalWidth - 36))}
                aria-valuenow={Math.round(cumulativeWidth)}
                title="拖动调整列宽；双击恢复等宽"
                onPointerDown={startColumnResize(boundaryIndex)}
                onKeyDown={resizeColumnWithKeyboard(boundaryIndex)}
                onDoubleClick={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  updateAttributes({ columnWidthsPt: equalChalkLeeTableColumnWidths(columnCount, measuredColumnWidths().reduce((a, b) => a + b, 0)) });
                }}
              />
            ));
          })}
          {columnLineSegments(columnCount - 1).map((segment, run) => (
            <button
              key={`edge-${segment.key}`}
              type="button"
              tabIndex={run === 0 ? undefined : -1}
              className={`chalklee-table-column-resize-handle${previewTableWidth && !previewTableWidth.corner ? " active" : ""}`}
              style={{ left: "100%", ...segment.style }}
              role="separator"
              aria-orientation="vertical"
              aria-label="调整表格宽度"
              aria-valuenow={tableWidthPt == null ? undefined : Math.round(tableWidthPt)}
              title="拖动调整表格宽度；双击占满整行"
              onPointerDown={startTableResize(false)}
              onKeyDown={resizeTableWithKeyboard}
              onDoubleClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                if (node.attrs.widthPt != null) setTableWidth(Infinity);
              }}
            />
          ))}
          <button
            type="button"
            tabIndex={-1}
            className="chalklee-table-corner-resize-handle"
            aria-label="调整表格宽度和高度"
            title="拖动调整表格宽度和高度；双击恢复自动大小"
            onPointerDown={startTableResize(true)}
            onDoubleClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              setTableWidth(Infinity, Array.from({ length: rowCount }, () => null));
            }}
          />
        </div>
      </div>
      {contextMenu ? <AppContextMenu x={contextMenu.x} y={contextMenu.y} label="表格操作" items={contextMenuItems()} onClose={closeContextMenu} /> : null}
    </NodeViewWrapper>
  );
}

const TABLE_ALIGN_NAMES = { left: "居左", center: "居中", right: "居右" } as const;
const TABLE_ALIGN_ICONS = { left: AlignStartVertical, center: AlignCenterVertical, right: AlignEndVertical } as const;
/** A narrower table's grid across the line. */
const TABLE_PLACES: Record<ChalkLeeBlockAlign, CSSProperties> = { left: {}, center: { marginLeft: "auto", marginRight: "auto" }, right: { marginLeft: "auto" } };

/** Room left above the toolbar at the top of the scrolling paper area once the table's top has gone past. */
const TABLE_TOOLS_STICKY_GAP_PX = 8;

function TableToolsMenuItem({
  icon,
  label,
  disabled = false,
  danger = false,
  onClick
}: {
  icon: React.ReactNode;
  label: string;
  disabled?: boolean;
  danger?: boolean;
  onClick: React.MouseEventHandler<HTMLButtonElement>;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      className={danger ? "danger" : undefined}
      disabled={disabled}
      aria-label={label}
      onClick={onClick}
    >{icon}<span>{label}</span></button>
  );
}

type TableCellContext = {
  rowIndex: number;
  columnIndex: number;
  logicalColumnIndex: number;
  colspan: number;
  rowspan: number;
};

type TableRowMetric = {
  topPx: number;
  heightPx: number;
};

type TableSelectionContext = {
  top: number;
  bottom: number;
  left: number;
  right: number;
  rowSpan: number;
  columnSpan: number;
  cellCount: number;
  multiple: boolean;
  rowSelection: boolean;
  columnSelection: boolean;
};

function tableCellContext(editor: Editor, tablePosition: number): TableCellContext | null {
  const selection = editor.state.selection;
  const resolved = selection instanceof CellSelection ? selection.$anchorCell : selection.$from;
  let tableDepth = -1;
  let rowDepth = -1;
  let cellDepth = -1;
  for (let depth = resolved.depth; depth > 0; depth -= 1) {
    const name = resolved.node(depth).type.name;
    if (cellDepth < 0 && name === "tableCell") cellDepth = depth;
    if (rowDepth < 0 && name === "tableRow") rowDepth = depth;
    if (name === "table") {
      tableDepth = depth;
      break;
    }
  }
  if (tableDepth < 0 || rowDepth < 0 || resolved.before(tableDepth) !== tablePosition) return null;
  const row = resolved.node(rowDepth);
  const columnIndex = resolved.index(rowDepth);
  const cell = selection instanceof CellSelection ? resolved.nodeAfter : cellDepth >= 0 ? resolved.node(cellDepth) : null;
  if (!cell || cell.type.name !== "tableCell") return null;
  let logicalColumnIndex = 0;
  for (let index = 0; index < columnIndex; index += 1) logicalColumnIndex += Number(row.child(index).attrs.colspan ?? 1);
  return {
    rowIndex: resolved.index(tableDepth),
    columnIndex,
    logicalColumnIndex,
    colspan: Number(cell.attrs.colspan ?? 1),
    rowspan: Number(cell.attrs.rowspan ?? 1)
  };
}

// A ProseMirror selection is immutable and bound to a particular document.
// All table views see it on both transaction and selection notifications.
type TableSelection = Editor["state"]["selection"];
const selectionRects = new WeakMap<TableSelection, ReturnType<typeof selectedRect> | null>();

function selectedTableRect(editor: Editor) {
  const state = editor.state;
  const cached = selectionRects.get(state.selection);
  if (cached !== undefined) return cached;
  let rect = null;
  try {
    rect = selectedRect(state);
  } catch {
    // selectedRect throws for ordinary text or a picture outside a table.
  }
  selectionRects.set(state.selection, rect);
  return rect;
}

function inTableRow(selection: TableSelection) {
  const resolved = selection instanceof CellSelection ? selection.$anchorCell : selection.$from;
  for (let depth = resolved.depth; depth > 0; depth--) {
    if (resolved.node(depth).type.name === "tableRow") return true;
  }
  return false;
}

function tableSelectionContext(editor: Editor, tablePosition: number): TableSelectionContext | null {
  try {
    const rect = selectedTableRect(editor);
    if (!rect || rect.tableStart - 1 !== tablePosition) return null;
    const selection = editor.state.selection;
    let cellCount = 1;
    let multiple = false;
    if (selection instanceof CellSelection) {
      cellCount = 0;
      selection.forEachCell(() => { cellCount += 1; });
      multiple = selection.$anchorCell.pos !== selection.$headCell.pos;
    }
    return {
      top: rect.top,
      bottom: rect.bottom,
      left: rect.left,
      right: rect.right,
      rowSpan: rect.bottom - rect.top,
      columnSpan: rect.right - rect.left,
      cellCount,
      multiple,
      rowSelection: selection instanceof CellSelection && selection.isRowSelection(),
      columnSelection: selection instanceof CellSelection && selection.isColSelection()
    };
  } catch {
    return null;
  }
}
