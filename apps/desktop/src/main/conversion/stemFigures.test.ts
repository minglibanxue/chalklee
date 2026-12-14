import { describe, expect, it } from "vitest";
import { assertImportDocument, importAppearance, importText } from "../../shared/conversion/importDocument";
import { makeDocument } from "./documentImport";
import { moveNamedFiguresToStems } from "./stemFigures";

let next = 0;
const id = () => `node_${++next}`;
const line = (value: string) => ({ type: "paragraph", attrs: { id: id() }, content: [{ type: "text", text: value }] });
const figure = (asset: string) => ({ type: "paragraph", attrs: { id: id() }, content: [{ type: "imageInline", attrs: { id: id(), assetId: asset, widthPt: 120, heightPt: 40 } }] });
const region = (type: string, ...content: object[]) => ({ type, attrs: { id: id() }, content });
const read = (block: any) => block.content[0]?.type === "imageInline" ? `[${block.content[0].attrs.assetId}]` : importText(block);

function settled(...regions: object[]) {
  const document = makeDocument("讲义", { sourcePath: "/w/book.pdf", sourceHash: "a".repeat(64), warnings: [], page: importAppearance().page, units: [] } as never, "/w/book.pdf");
  document.content.content = [{ type: "question", attrs: { id: id(), kind: "free-response", number: { mode: "fixed", label: "例5" } }, content: regions } as any];
  moveNamedFiguresToStems(document);
  assertImportDocument(document);
  return Object.fromEntries((document.content.content[0] as any).content.map((part: any) => [part.type, part.content.map(read)]));
}

describe("figures a stem names", () => {
  it("go from the analysis, where the next page put them, to the end of the stem with their caption; a solution's figures stay", () => {
    expect(settled(region("questionStem", line("观察图1-7，并按照变化规律在“?”处填上合适的图形.")),
      region("questionAnalysis", line("分析 首先，图中(a)与(d)成对……所以(f)中图形的位置也就可以得到．"), figure("abc"), figure("def"), line("图 1-7"),
        line("解 (c)、(f)处的图形分别如图 1-8．"), figure("solved"), line("图 1-8")))).toEqual({
      questionStem: ["观察图1-7，并按照变化规律在“?”处填上合适的图形.", "[abc]", "[def]", "图 1-7"],
      questionAnalysis: ["分析 首先，图中(a)与(d)成对……所以(f)中图形的位置也就可以得到．", "解 (c)、(f)处的图形分别如图 1-8．", "[solved]", "图 1-8"] });
  });

  it("stay where the stem does not name them, or shows them already", () => {
    const analysis = () => region("questionAnalysis", line("解 如图所示．"), figure("solved"), line("图 2"));
    expect(settled(region("questionStem", line("如图12，求阴影部分的面积．")), analysis()).questionAnalysis).toEqual(["解 如图所示．", "[solved]", "图 2"]);
    expect(settled(region("questionStem", line("如图2，求面积．"), figure("given"), line("图 2")), analysis()).questionAnalysis).toEqual(["解 如图所示．", "[solved]", "图 2"]);
  });
});
