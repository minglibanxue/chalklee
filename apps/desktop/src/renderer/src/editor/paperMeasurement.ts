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
import { fitChalkLeeWideFormulas, syncQuestionPaginationLayout } from "./paginationMeasure";
import { chooseChalkLeeOptionColumns } from "./extensions/optionNodeViews";
import { settleMeasuredPictures } from "./imageAnchors";
import { chalkLeeDesignLayoutCss } from "./designLayout";
import { paperRangeOrigin, seedPaperHeadings } from "./paperRange";

type PaperEditor = Editor & { contentComponent?: ReturnType<typeof createContentComponent> };

/** Use the paper's width, styles and node view providers, without changing
 * its document, DOM selection or active composition. */
export function createPaperMeasurer(editor: PaperEditor, initial: Node) {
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
  try {
    measure = new Editor({
      element: host, injectCSS: false,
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
        trackMeasurementImages(next, "pagination");
      }
    });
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
    async readRange(doc: Node, height: number, current: () => boolean) {
      const stale = () => !host.isConnected || measure.isDestroyed || !current();
      if (stale()) return false;
      const origin = paperRangeOrigin(doc);
      if (origin) seedPaperHeadings(host, origin.paper, origin.from, Number(paper?.dataset.headingFrom));
      if (measure.state.doc !== doc) {
        let slice = performance.now();
        const tasks = collectPaperFormulas(measure, () => {
          measure.view.updateState(EditorState.create({ doc, plugins: measure.state.plugins }));
        });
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
      const scale = chalkLeeElementScale(content);
      // Keep local line coordinates precise even a thousand pages down.
      if (scroller) host.style.top = Math.round(scroller.scrollTop / scale - surface.offsetTop) + "px";
      chooseChalkLeeOptionColumns(Array.from(content.querySelectorAll('[data-chalklee-options][data-layout="auto"]')));
      fitChalkLeeWideFormulas(content, scale);
      settleMeasuredPictures(measure.view);
      syncChalkLeeMatchingPaginationLayout(content, scale, height);
      syncQuestionPaginationLayout(content, scale, height);
      return scale;
    }
  };
}
