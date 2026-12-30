import { getDocument, GlobalWorkerOptions, PDFDataRangeTransport } from "pdfjs-dist/legacy/build/pdf.mjs";
import workerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import { EventBus, PDFLinkService, PDFViewer, RenderingStates, ScrollMode, SpreadMode } from "pdfjs-dist/legacy/web/pdf_viewer.mjs";
import { createPdfViewer } from "./PdfViewer";

GlobalWorkerOptions.workerSrc = workerUrl;
export const PdfViewer = createPdfViewer({ getDocument, PDFDataRangeTransport, EventBus, PDFLinkService, PDFViewer, RenderingStates, ScrollMode, SpreadMode });
