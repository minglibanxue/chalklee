import { describe, expect, it } from "vitest";
import type { WhiteboardItem, WhiteboardShapeItem, WhiteboardStrokeItem, WhiteboardStrokePoint } from "../../../shared/whiteboard/types";
import { buildStrokeOutline, eraseItems, exportFrame, hitTestItem, partialEraseStroke, recognizeHeldShape, scaleItem, snapLineEndpoint, translateItem, whiteboardZoomPivot } from "./geometry";
import { resolveReadableInkColor, whiteboardDisplayItems, WHITEBOARD_SURFACES } from "./palette";
import { hasWhiteboardMath, renderWhiteboardRichTextHtml } from "./textMath";

describe("whiteboard geometry & ink helpers", () => {
  it("keeps the visible question in place on consecutive zooms and follows ink on other pages", () => {
    const view = { width: 1440, height: 900 }, question = { x: 48, y: 40 };
    const ink: WhiteboardStrokeItem = { id: "1", kind: "stroke", tool: "pen", color: "red", width: 3, points: [[160, 85], [210, 85]] };
    const initial = { x: 0, y: 0, zoom: 1 };
    expect(whiteboardZoomPivot(view, initial, question, [ink])).toEqual(question);
    const closer = { x: -9.6, y: -8, zoom: 1.2 };
    expect(whiteboardZoomPivot(view, closer, question, [ink])).toEqual({ x: expect.closeTo(48), y: expect.closeTo(40) });
    expect(whiteboardZoomPivot(view, initial, null, [ink])).toEqual({ x: 185, y: 85 });
    expect(whiteboardZoomPivot(view, { ...initial, x: -100 }, question, [ink])).toEqual({ x: 85, y: 85 });
    expect(whiteboardZoomPivot(view, initial, null, [])).toEqual({ x: 720, y: 450 });
  });

  it("keeps ink readable across surfaces without changing stored colors, coordinates, or annotations", () => {
    const light = WHITEBOARD_SURFACES.light.defaultInk, dark = WHITEBOARD_SURFACES.chalkboard.defaultInk;
    const stroke: WhiteboardStrokeItem = { id: "1", kind: "stroke", tool: "pen", color: dark, width: 3, points: [[160, 85], [210, 85]] };
    const items: WhiteboardItem[] = [stroke, { ...stroke, id: "2", color: "#ea3456" }, { ...stroke, id: "3", tool: "highlighter" },
      { id: "4", kind: "shape", color: light, shapeType: "line", width: 3, points: [[1, 3], [12, 18]] },
      { id: "5", kind: "text", color: dark, x: 1, y: 3, width: 130, text: "$x$", fontSize: 20 }];
    const original = structuredClone(items);
    for (const background of ["light", "warm", "chalkboard"] as const) {
      const color = WHITEBOARD_SURFACES[background].defaultInk;
      expect(whiteboardDisplayItems(items, background)).toEqual(original.map((item, i) => i === 1 || i === 2 ? item : { ...item, color }));
    }
    expect(items).toEqual(original);
  });

  it("recognizes a held straight line and snaps near-horizontal lines", () => {
    const pts: WhiteboardStrokePoint[] = Array.from({ length: 20 }, (_, i) => [10 + i * 10, 50 + Math.sin(i) * 1.5]);
    const shape = recognizeHeldShape(pts);
    expect(shape?.shapeType).toBe("line");
    expect(shape?.points[0][1]).toBeCloseTo(shape!.points[1][1], 0);
  });

  it("recognizes a held circle and ellipse", () => {
    const circlePts: WhiteboardStrokePoint[] = Array.from({ length: 48 }, (_, i) => {
      const a = (i / 47) * Math.PI * 2;
      return [200 + Math.cos(a) * 60, 200 + Math.sin(a) * 60];
    });
    expect(recognizeHeldShape(circlePts)?.shapeType).toBe("circle");

    const ellipsePts: WhiteboardStrokePoint[] = Array.from({ length: 48 }, (_, i) => {
      const a = (i / 47) * Math.PI * 2;
      return [200 + Math.cos(a) * 110, 200 + Math.sin(a) * 50];
    });
    expect(recognizeHeldShape(ellipsePts)?.shapeType).toBe("ellipse");
  });

  it("recognizes a held rectangle and triangle", () => {
    const seg = (ax: number, ay: number, bx: number, by: number, n = 10): WhiteboardStrokePoint[] =>
      Array.from({ length: n }, (_, i) => [ax + ((bx - ax) * i) / n, ay + ((by - ay) * i) / n]);
    const rectPts = [
      ...seg(0, 0, 140, 0),
      ...seg(140, 0, 140, 90),
      ...seg(140, 90, 0, 90),
      ...seg(0, 90, 2, 2)
    ];
    expect(recognizeHeldShape(rectPts)?.shapeType).toBe("rect");

    const triPts = [
      ...seg(100, 10, 190, 140),
      ...seg(190, 140, 10, 140),
      ...seg(10, 140, 98, 12)
    ];
    expect(recognizeHeldShape(triPts)?.shapeType).toBe("triangle");
  });

  it("partially erases the middle of a stroke into two remaining strokes", () => {
    const stroke: WhiteboardStrokeItem = {
      id: "s1",
      kind: "stroke",
      tool: "pen",
      color: "#111",
      width: 4,
      points: Array.from({ length: 21 }, (_, i) => [i * 10, 0])
    };
    let seq = 0;
    const split = partialEraseStroke(stroke, 100, 0, 18, () => `part_${++seq}`);
    expect(split).not.toBeNull();
    expect(split!.length).toBe(2);
    expect(split![0].points[split![0].points.length - 1][0]).toBeLessThan(85);
    expect(split![1].points[0][0]).toBeGreaterThan(115);
  });

  it("generates stroke outline, hit tests, translates and scales items", () => {
    const stroke: WhiteboardStrokeItem = {
      id: "s2",
      kind: "stroke",
      tool: "pen",
      color: "#111",
      width: 4,
      points: [[0, 0], [50, 0], [100, 0]]
    };
    expect(buildStrokeOutline(stroke.points, stroke.width).length).toBe(6);
    expect(hitTestItem(stroke, 50, 2)).toBe(true);
    expect(hitTestItem(stroke, 50, 40)).toBe(false);

    const moved = translateItem(stroke, 10, 20) as WhiteboardStrokeItem;
    expect(moved.points[0]).toEqual([10, 20]);
    const scaled = scaleItem(moved, 10, 20, 2, 2) as WhiteboardStrokeItem;
    expect(scaled.points[2]).toEqual([210, 20]);
  });

  it("auto-adjusts invisible ink on dark chalkboard and light surfaces", () => {
    expect(resolveReadableInkColor("#1c2024", "chalkboard")).toMatchObject({ color: "#eceeed", adjusted: true });
    expect(resolveReadableInkColor("#ffffff", "light")).toMatchObject({ adjusted: true });
    expect(resolveReadableInkColor("#e5484d", "chalkboard")).toMatchObject({ color: "#e5484d", adjusted: false });
  });

  it("snaps straight line endpoints to 15-degree increments and hit-tests arrow shapes", () => {
    const snapped = snapLineEndpoint([0, 0], [100, 5], 15);
    expect(snapped[1]).toBeCloseTo(0, 3);
    expect(snapped[0]).toBeCloseTo(Math.hypot(100, 5), 2);

    const arrow: WhiteboardShapeItem = {
      id: "a1",
      kind: "shape",
      shapeType: "arrow",
      color: "#fff",
      width: 3,
      dashed: true,
      points: [[0, 0], [100, 0]]
    };
    expect(hitTestItem(arrow, 50, 3)).toBe(true);
    expect(hitTestItem(arrow, 50, 30)).toBe(false);
  });

  it("renders inline and display LaTeX math safely while escaping plain HTML", () => {
    expect(hasWhiteboardMath("普通笔记")).toBe(false);
    expect(hasWhiteboardMath("由 $a^2+b^2=c^2$ 得")).toBe(true);

    const html = renderWhiteboardRichTextHtml("<script>x</script> 解得 $x=1$ 与 $$y=\\frac{1}{2}$$");
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
    expect(html.match(/ML__latex/g)).toHaveLength(2);
    expect(html).toContain("wb-math-display");
  });
});

describe("erasing on a page", () => {
  const stroke: WhiteboardStrokeItem = { id: "s", kind: "stroke", tool: "pen", color: "#000", width: 3, points: Array.from({ length: 21 }, (_, i) => [i * 10, 50]) };
  const picture: WhiteboardItem = { id: "p", kind: "image", x: 0, y: 0, width: 200, height: 100, assetId: "a" };

  it("rubs out ink on a picture without the picture", () => {
    for (const mode of ["stroke", "partial"] as const) {
      const left = eraseItems([picture, stroke], 100, 50, 15, mode, () => "part");
      expect(left[0]).toBe(picture);
      expect(left.length).toBe(mode === "stroke" ? 1 : 3);
    }
  });

  it("gives the same items back when nothing is touched", () => {
    const items = [picture, stroke];
    expect(eraseItems(items, 100, 90, 15, "stroke", () => "part")).toBe(items);
  });
});

describe("what an exported page shows", () => {
  const view = { width: 1200, height: 800 };

  it("is the screen as it is when everything can be seen", () => {
    const viewport = { x: 40, y: 20, zoom: 1.5 };
    expect(exportFrame(view, viewport, { minX: 0, minY: 0, maxX: 700, maxY: 500 })).toEqual({ ...view, viewport });
    expect(exportFrame(view, viewport, null)).toEqual({ ...view, viewport });
  });

  it("is the whole page when some of it is out of sight", () => {
    const content = { minX: -100, minY: 60, maxX: 700, maxY: 1500 };
    for (const viewport of [{ x: 0, y: -900, zoom: 1 }, { x: 0, y: 0, zoom: 1 }, { x: -300, y: 0, zoom: 3 }]) {
      const frame = exportFrame(view, viewport, content);
      expect(frame.viewport.zoom).toBe(1);
      expect(frame.viewport.x + content.minX).toBeGreaterThan(0);
      expect(frame.width).toBeGreaterThanOrEqual(view.width);
      expect(frame.viewport.x + content.maxX).toBeLessThan(frame.width);
      expect(frame.viewport.y + content.maxY).toBeLessThan(frame.height);
    }
  });
});
