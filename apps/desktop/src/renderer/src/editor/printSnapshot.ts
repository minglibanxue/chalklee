import { decodeChalkLeePrintImages, PRINT_IMAGE_SELECTOR } from "./printImages";

/** Keep a single snapshot mounted through the save dialog and the asynchronous PDF capture. */
export async function withChalkLeePrintRoot(root: HTMLElement, title: string, output: () => Promise<void>) {
  const doc = root.ownerDocument;
  if (doc.querySelector("#chalklee-print-root, #chalklee-paginated-print-root") || doc.documentElement.classList.contains("chalklee-pdf-export")) {
    throw new Error("已有文档正在打印或导出，请稍候再试。");
  }
  const previousTitle = doc.title;
  doc.body.append(root);
  try {
    await Promise.all([doc.fonts.ready, decodeChalkLeePrintImages(root.querySelectorAll<HTMLImageElement>(PRINT_IMAGE_SELECTOR))]);
    doc.title = title;
    doc.documentElement.classList.add("chalklee-pdf-export");
    await output();
  } finally {
    root.remove();
    doc.documentElement.classList.remove("chalklee-pdf-export");
    if (doc.title === title) doc.title = previousTitle;
  }
}
