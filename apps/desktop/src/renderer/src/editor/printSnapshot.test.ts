import { parseHTML } from "linkedom";
import { expect, it } from "vitest";
import { withChalkLeePrintRoot } from "./printSnapshot";

function snapshot() {
  const { document } = parseHTML("<html><head><title>编辑器</title></head><body><article>未保存内容</article></body></html>");
  Object.defineProperty(document, "fonts", { value: { ready: Promise.resolve() } });
  const root = document.createElement("main") as unknown as HTMLElement;
  root.id = "chalklee-paginated-print-root";
  root.innerHTML = "<section>已选择的第二页</section>";
  return { document, root };
}

it("keeps the selected sheets through an asynchronous capture and releases them on cancellation", async () => {
  const { document, root } = snapshot();
  const before = document.body.innerHTML;
  await withChalkLeePrintRoot(root, "试卷", async () => {
    await Promise.resolve();
    expect(document.title).toBe("试卷");
    expect(document.body.lastElementChild?.textContent).toBe("已选择的第二页");
    const other = root.cloneNode(true) as HTMLElement;
    await expect(withChalkLeePrintRoot(other, "另一份试卷", async () => {})).rejects.toThrow("已有文档");
    expect(root.isConnected).toBe(true);
  });
  expect(document.body.innerHTML).toBe(before);
  expect(document.title).toBe("编辑器");
  expect(document.documentElement.classList.contains("chalklee-pdf-export")).toBe(false);
});

it("cleans up a failed capture without overwriting a newly active document's title", async () => {
  const { document, root } = snapshot();
  await expect(withChalkLeePrintRoot(root, "试卷", async () => {
    document.title = "新文档";
    throw new Error("保存失败");
  })).rejects.toThrow("保存失败");
  expect(document.title).toBe("新文档");
  expect(document.body.textContent).toBe("未保存内容");
  expect(root.isConnected).toBe(false);
});
