import { Editor, type Content } from "@tiptap/core";
import type { createContentComponent } from "@tiptap/react";
import type { Node } from "@tiptap/pm/model";
import { EditorState } from "@tiptap/pm/state";
import { chalkLeeElementScale } from "./viewport";
import { yieldToEditorInput } from "./editing";
import { trackMeasurementImages } from "./imageDisplayUrls";
import { ChalkLeeTransientAnswerSpaceExtension } from "./transientAnswerSpace";
import { ChalkLeeSolutionsAppendixExtension } from "./solutionsAppendix";
import { collectPaperFormulas } from "./paperFormulas";
import { chalkLeeLayoutAssetsLoading, syncChalkLeeMatchingPaginationLayout } from "./pagination";
import { fitChalkLeeWideFormulas, measureChalkLeeColumnHints, syncQuestionPaginationLayout } from "./paginationMeasure";
import { chooseChalkLeeOptionColumns } from "./extensions/optionNodeViews";
import { settleMeasuredPictures } from "./imageAnchors";
import { chalkLeeDesignLayoutCss } from "./designLayout";
import { paperRangeOrigin, seedPaperHeadings } from "./paperRange";
import { chalkLeeMeasurementTitlePreview } from "./titleAcross";

type PaperEditor = Editor & { contentComponent?: ReturnType<typeof createContentComponent> };

/** Use the paper's width, styles and node view providers, without changing
 * its document, DOM selection or active composition. */
export function createPaperMeasurer(editor: PaperEditor, initial: Node, mode: "pagination" | "print" = "pagination") {
  const surface = editor.view.dom.closest<HTMLElement>(".chalklee-editor-surface");
  if (!surface || !editor.contentComponent) throw new Error("Paper is not mounted");
  const host = surface.cloneNode(false) as HTMLElement;
  Object.assign(host.style, {
    position: "absolute", left: "0", right: "0", top: "0", opacity: "0",
    visibility: "hidden", contain: "strict", pointerEvents: "none", height: "1px", overflow: "clip", clipPath: "none"
  });
  host.dataset.paperMeasurement = "";
  host.setAttribute("aria-hidden", "true");
  const scroller = surface.closest<HTMLElement>(".chalklee-editor-scroll");
  host.inert = true;
  surface.appendChild(host);
  let measure: PaperEditor;
  let initialFormulas: ReturnType<typeof collectPaperFormulas> | undefined;
  try {
    measure = new Editor({
      element: null, injectCSS: false,
      // Measure the exact range supplied by the live paper. A new editor has no output
      // settings, so syncing these plugins would strip rooms and collected solutions,
      // invalidating both the block positions and the page heights.
      extensions: editor.options.extensions.filter(extension =>
        extension.name !== ChalkLeeTransientAnswerSpaceExtension.name && extension.name !== ChalkLeeSolutionsAppendixExtension.name),
      editorProps: { attributes: editor.options.editorProps.attributes },
      // Tiptap's createDocument accepts a ProseMirror node directly, though
      // EditorOptions narrows it to Content. JSON would lose the range origin.
      content: initial as unknown as Content,
      onBeforeCreate: ({ editor: next }: { editor: PaperEditor }) => {
        next.contentComponent = editor.contentComponent;
        trackMeasurementImages(next, mode);
      }
    });
    // An edit can restart measurement with a multi-page question. Its first
    // mount must yield between groups of formulas just like later ranges.
    initialFormulas = collectPaperFormulas(measure, () => measure.mount(host));
  } catch (error) {
    host.remove();
    throw error;
  }
  const content = measure.view.dom;
  content.style.position = "relative";
  const paper = surface.closest<HTMLElement>(".chalklee-paper");
  const scope = paper?.dataset.chalkleeDesign;
  const labels = scope && paper.querySelector("style[data-chalklee-design-sheet]") ? document.createElement("style") : null;
  if (labels) host.appendChild(labels);
  const destroy = () => {
    editor.off("destroy", destroy);
    try { if (!measure.isDestroyed) measure.destroy(); }
    finally { host.remove(); }
  };
  editor.on("destroy", destroy);
  return {
    measure, content, destroy,
    async readRange(doc: Node, height: number, current: () => boolean, columns = false, prefix = 0,
      beforeColumns?: (content: HTMLElement, scale: number) => void) {
      const stale = () => !host.isConnected || measure.isDestroyed || !current();
      if (stale()) return false;
      if (columns) content.classList.add("chalklee-column-measuring");
      const origin = paperRangeOrigin(doc);
      if (origin) seedPaperHeadings(host, origin.paper, origin.from, Number(paper?.dataset.headingFrom));
      let slice = performance.now();
      let tasks = initialFormulas;
      initialFormulas = undefined;
      if (measure.state.doc !== doc) {
        // A caller may request a different first range with overlapping nodes.
        if (tasks) for (const draw of tasks) draw();
        tasks = collectPaperFormulas(measure, () => {
          measure.view.updateState(EditorState.create({ doc, plugins: measure.state.plugins }));
        });
      }
      if (columns) {
        const preview = chalkLeeMeasurementTitlePreview(editor.state, measure.state);
        if (preview) measure.view.dispatch(preview);
      }
      if (tasks) {
        for (const draw of tasks) {
          draw();
          if (performance.now() - slice < 4) continue;
          await yieldToEditorInput();
          if (stale()) return false;
          slice = performance.now();
        }
      }
      await new Promise(requestAnimationFrame);
      if (stale()) return false;
      if (labels && scope) labels.textContent = chalkLeeDesignLayoutCss(content, scope, true);
      await chalkLeeLayoutAssetsLoading(content);
      if (stale()) return false;
      // The pane may have been resized while the formulas and images loaded. Read and normalize
      // this batch at the scale actually on screen, including its block offsets and line boxes.
      const started = performance.now();
      const scale = chalkLeeElementScale(content);
      // Keep local line coordinates precise even a thousand pages down.
      if (scroller) host.style.top = Math.round(scroller.scrollTop / scale - surface.offsetTop) + "px";
      chooseChalkLeeOptionColumns(Array.from(content.querySelectorAll('[data-chalklee-options][data-layout="auto"]')));
      fitChalkLeeWideFormulas(content, scale, columns);
      settleMeasuredPictures(measure.view);
      if (columns) {
        measureChalkLeeColumnHints(content, height, scale, false, false);
        beforeColumns?.(content, scale);
        if (prefix || origin?.from && mode !== "print") content.dataset.columnOffset = String(prefix);
        else delete content.dataset.columnOffset;
        content.classList.remove("chalklee-column-measuring");
        // Fragmenting a dense range can cost another full layout pass.
        // Let queued input cancel it before reading the column coordinates.
        if (performance.now() - started >= 8) {
          await yieldToEditorInput();
          if (stale()) return false;
        }
      } else {
        syncChalkLeeMatchingPaginationLayout(content, scale, height);
        syncQuestionPaginationLayout(content, scale, height);
      }
      return scale;
    }
  };
}
