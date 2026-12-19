import { parseHTML } from "linkedom";
import { describe, expect, it } from "vitest";
import { chalkLeeTypesetNone, chalkLeeTypesetPlaces } from "./ChalkLeeTypesetPlaces";

/** A paper of questions as the editor draws them, every element taken as drawn. */
function paper(html: string) {
  const { document, window } = parseHTML(`<html><body><div id="root">${html}</div></body></html>`);
  (window as unknown as { HTMLElement: { prototype: { getClientRects(): unknown[] } } }).HTMLElement.prototype.getClientRects = () => [{}];
  return document.getElementById("root") as unknown as HTMLElement;
}

const question = (stem: string[], answer = "A") => `<div class="chalklee-question-object">
  <div data-chalklee-region="stem">${stem.map(words => `<p>${words}</p>`).join("")}</div>
  <div data-chalklee-option="A"><p>选项一</p><p>选项一的第二行</p></div>
  <div data-chalklee-region="answer"><p>${answer}</p></div>
</div>`;

describe("排版时一类的几处", () => {
  it("counts a question's part once, however many paragraphs it has", () => {
    const root = paper(question(["已知函数", "求它的最小值"]) + question(["计算"]) + `<h2 data-pstyle="h2">一、选择题</h2>`);
    expect(chalkLeeTypesetPlaces(root, "q.stem", { attrs: {} } as never)).toHaveLength(2);
    expect(chalkLeeTypesetPlaces(root, "q.option", { attrs: {} } as never)).toHaveLength(2);
  });

  it("leaves out a part left empty", () => {
    const root = paper(question(["计算"], "") + question(["化简"]));
    expect(chalkLeeTypesetPlaces(root, "q.answer", { attrs: {} } as never)).toHaveLength(1);
  });

  it("says a kind the paper has none of, and not one only hidden or left empty", () => {
    const root = paper(question(["计算"], "") + `<h2 data-pstyle="h2">一、选择题</h2>`), doc = { attrs: {} } as never;
    expect(["class.3", "h3", "role.note"].map(kind => chalkLeeTypesetNone(root, kind, doc))).toEqual([true, true, true]);
    expect(["class.1", "h2", "q.answer"].map(kind => chalkLeeTypesetNone(root, kind, doc))).toEqual([false, false, false]);
  });

  it("counts each paragraph of a kind that is paragraphs", () => {
    const root = paper(`<h2 data-pstyle="h2">一、选择题</h2><p data-pstyle="body">说明</p><h2 data-pstyle="h2">二、填空题</h2>`);
    expect(chalkLeeTypesetPlaces(root, "h2", { attrs: {} } as never)).toHaveLength(2);
  });
});
