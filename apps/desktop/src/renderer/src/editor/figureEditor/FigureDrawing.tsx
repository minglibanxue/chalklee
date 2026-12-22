import { useLayoutEffect, useRef } from "react";
import type { Box } from "./geometry";
import { onScreen, type View } from "./view";

export const placed = (box: Box, view: View) => {
  const from = onScreen(view, { x: box.x0, y: box.y0 });
  return { left: from.x, top: from.y, width: (box.x1 - box.x0) * view.k, height: (box.y1 - box.y0) * view.k };
};

/** The drawing itself. The styles of the app do not reach it, as on the page, where it is a picture. */
export function FigureDrawing({ svg, frame, view }: { svg: string; frame: Box; view: View }) {
  const host = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = host.current;
    if (!element) return;
    const root = element.shadowRoot ?? element.attachShadow({ mode: "open" });
    root.innerHTML = `<style>svg{display:block;width:100%;height:100%;overflow:visible}</style>${svg}`;
  }, [svg]);
  return <div ref={host} className="figure-editor-drawing" style={placed(frame, view)} aria-hidden="true" />;
}
