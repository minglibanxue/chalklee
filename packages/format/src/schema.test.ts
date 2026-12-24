import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { expect, it } from "vitest";
import schema from "../schema/document.schema.json";
import { CHALKLEE_STANDARD_APPEARANCE } from "./appearance";
import { chalkLeeSchemaErrors, createChalkLeeFragmentSchema } from "./schema";
import { validateChalkLeeSemantics } from "./validate";

it("defines valid draft 2020-12 schemas for full documents and fragments", () => {
  const ajv = addFormats(new Ajv2020({ allErrors: true, strict: false }));
  expect(ajv.validateSchema(schema), ajv.errorsText()).toBe(true);
  expect(ajv.validateSchema(createChalkLeeFragmentSchema()), ajv.errorsText()).toBe(true);
});

it("keeps fragment and complete validation independent, including errors on nested nodes", () => {
  const stem = { type: "questionStem", attrs: { id: "stem" }, content: [] };
  const question = { type: "question", attrs: { id: "question", kind: "free-response", number: { mode: "auto" } }, content: [stem] };
  const date = "2026-01-01T00:00:00.000Z";
  const paper = (block: unknown) => ({
    schemaVersion: "chalklee/0.3", id: "test",
    metadata: { title: "测试", createdAt: date, updatedAt: date },
    appearance: CHALKLEE_STANDARD_APPEARANCE,
    content: { type: "doc", content: [block] }
  });
  const incomplete = paper(question);
  expect(chalkLeeSchemaErrors(incomplete, { fragment: true })).toEqual([]);
  expect(chalkLeeSchemaErrors(incomplete).join(" ")).toContain("/content/content/0/content/0/content");

  const paragraph = { type: "paragraph", attrs: { id: "paragraph" }, content: [{ type: "text", text: "题干" }] };
  const complete = paper({ ...question, content: [{ ...stem, content: [paragraph] }] });
  expect(chalkLeeSchemaErrors(complete)).toEqual([]);

  const misplacedHeading = paper({ ...question, content: [{ ...stem, content: [{ ...paragraph, type: "heading", attrs: { id: "heading", level: 1 } }] }] });
  const diagnostic = "/content/content/0/content/0/content/0: questionStem 中不能放 heading，标题请作为独立块放在题目之外";
  expect(chalkLeeSchemaErrors(misplacedHeading)).toContain(diagnostic);
  expect(chalkLeeSchemaErrors(misplacedHeading, { fragment: true })).toContain(diagnostic);
  expect(chalkLeeSchemaErrors(incomplete, { fragment: true })).toEqual([]);

  const borderlessTable = paper({
    type: "table",
    attrs: { id: "grid", borderless: true },
    content: [{ type: "tableRow", attrs: { id: "r1" }, content: [{ type: "tableCell", attrs: { id: "c1" }, content: [paragraph] }] }]
  });
  expect(chalkLeeSchemaErrors(borderlessTable)).toEqual([]);

  const checkboxChoice = paper({
    ...question,
    attrs: { ...question.attrs, kind: "choice" },
    content: [
      { ...stem, content: [paragraph] },
      {
        type: "optionGroup",
        attrs: { id: "opts", layout: "auto", styleRef: "option.checkbox" },
        content: [{ type: "option", attrs: { id: "opt1", label: "A" }, content: [{ type: "paragraph", attrs: { id: "op1" }, content: [{ type: "text", text: "5个" }] }] }]
      }
    ]
  });
  expect(chalkLeeSchemaErrors(checkboxChoice)).toEqual([]);

  const slots = (shape: string) => paper({ type: "paragraph", attrs: { id: "sum" }, content: [
    { type: "blank", attrs: { id: "b1", shape } }, { type: "text", text: "+3=7" }] });
  expect(chalkLeeSchemaErrors(slots("box"))).toEqual([]);
  expect(chalkLeeSchemaErrors(slots("circle"))).toEqual([]);
  expect(chalkLeeSchemaErrors(slots("triangle"))).not.toEqual([]);
});

it("applies the document's node restrictions at every depth in a table", () => {
  const date = "2026-01-01T00:00:00.000Z";
  const paragraph = (child: unknown) => ({ type: "paragraph", attrs: { id: "p" }, content: [child] });
  const cell = (child: unknown) => ({
    type: "table", attrs: { id: "t" }, content: [{
      type: "tableRow", attrs: { id: "r" }, content: [{ type: "tableCell", attrs: { id: "c" }, content: [child] }]
    }]
  });
  const text = { type: "text", text: "数值" };
  const paper = (child: unknown) => ({
    schemaVersion: "chalklee/0.3", id: "test",
    metadata: { title: "表格", createdAt: date, updatedAt: date },
    appearance: CHALKLEE_STANDARD_APPEARANCE, content: { type: "doc", content: [child] }
  });
  const malformed = [null, false, [], {}, { type: 4 }, { type: "unknown" }, { type: "text", text: 2 }];
  const valid = paper(cell(paragraph(text)));
  const invalid = [
    paper(cell(cell(text))), paper(cell(text)), paper(text), paper(paragraph(paragraph(text))),
    ...malformed.flatMap(value => [paper(value), paper(cell(value)), paper(cell(paragraph(value)))])
  ];
  for (const fragment of [false, true]) {
    const check = (value: unknown) => chalkLeeSchemaErrors(value, { fragment });
    expect(check(valid)).toEqual([]);
    expect(check(paper(cell(cell(paragraph(text)))))).toEqual([]);
    for (const value of invalid) expect(check(value).length).toBeGreaterThan(0);
    expect(check(paper(cell(paragraph({ type: "text", text: 2 })))).join()).toContain(
      "/content/content/0/content/0/content/0/content/0/content/0/text");
    expect(check(valid)).toEqual([]);
  }
});

it("names what a question is for in the lesson, and nothing else", () => {
  const date = "2026-01-01T00:00:00.000Z";
  const paragraph = { type: "paragraph", attrs: { id: "p" }, content: [{ type: "text", text: "解方程" }] };
  const question = (attrs: Record<string, unknown>) => ({
    type: "question", attrs: { id: "q", number: { mode: "auto" }, ...attrs },
    content: [{ type: "questionStem", attrs: { id: "stem" }, content: [paragraph] }]
  });
  const paper = (attrs: Record<string, unknown>) => ({
    schemaVersion: "chalklee/0.3", id: "test",
    metadata: { title: "测试", createdAt: date, updatedAt: date },
    appearance: CHALKLEE_STANDARD_APPEARANCE,
    content: { type: "doc", content: [question(attrs)] }
  });
  // A question keeps which kind it is; what the kind is called lives with the document's styles.
  for (const category of [1, 2, 20]) expect(chalkLeeSchemaErrors(paper({ category }))).toEqual([]);
  for (const category of [0, 21, 1.5, "例题", "", null]) expect(chalkLeeSchemaErrors(paper({ category }))).not.toEqual([]);
});

it("accepts a paragraph style sheet and refuses one written for something no paragraph is", () => {
  const date = "2026-01-01T00:00:00.000Z";
  const paper = (appearance: unknown) => ({
    schemaVersion: "chalklee/0.3", id: "test",
    metadata: { title: "测试", createdAt: date, updatedAt: date },
    appearance, content: { type: "doc", content: [{ type: "paragraph", attrs: { id: "p" }, content: [{ type: "text", text: "正文" }] }] }
  });
  const styles = (key: string) => ({ styles: { version: 1, paragraphs: { [key]: { id: key, name: "样式", look: { fontSizePt: 12 } } } } });
  expect(chalkLeeSchemaErrors(paper({ ...CHALKLEE_STANDARD_APPEARANCE, ...styles("body") }))).toEqual([]);
  expect(chalkLeeSchemaErrors(paper({ ...CHALKLEE_STANDARD_APPEARANCE, ...styles("q.stem") }))).toEqual([]);
  expect(chalkLeeSchemaErrors(paper({ ...CHALKLEE_STANDARD_APPEARANCE, ...styles("role.key") }))).toEqual([]);
  expect(chalkLeeSchemaErrors(paper({ ...CHALKLEE_STANDARD_APPEARANCE, ...styles("q.2.stem") }))).toEqual([]);
  expect(chalkLeeSchemaErrors(paper({ ...CHALKLEE_STANDARD_APPEARANCE, ...styles("q.练习.stem") }))).not.toEqual([]);
  expect(chalkLeeSchemaErrors(paper({ ...CHALKLEE_STANDARD_APPEARANCE, ...styles("q.stem.deep") }))).not.toEqual([]);
  expect(chalkLeeSchemaErrors(paper({ ...CHALKLEE_STANDARD_APPEARANCE, styles: { version: 1, paragraphs: { body: { id: "body", name: "正文", look: { fontSizePt: 999 } } } } }))).not.toEqual([]);
  // The sheet's own checks name what the schema cannot: a base that is not there.
  const document = paper({ ...CHALKLEE_STANDARD_APPEARANCE, styles: { version: 1, paragraphs: { body: { id: "body", name: "正文", basedOn: "gone", look: {} } } } }) as never;
  expect(chalkLeeSchemaErrors(document)).toEqual([]);
  expect(validateChalkLeeSemantics(document).map(issue => issue.code)).toContain("style-table");

  // 文档的题类按名字随样式表一起存，各带编号写法；不能当题类名的写不进来。
  const categories = (value: unknown) => paper({ ...CHALKLEE_STANDARD_APPEARANCE, styles: { version: 1, paragraphs: {}, categories: value } });
  expect(chalkLeeSchemaErrors(categories({ 1: { name: "例题", label: "例", labelColor: "#aa0000", brackets: true }, 3: { name: "变式", numberStyle: "sub" }, 4: {} }))).toEqual([]);
  expect(chalkLeeSchemaErrors(categories({ 例题: { label: "考" } }))).not.toEqual([]);
  expect(chalkLeeSchemaErrors(categories({ 1: { name: "a b" } }))).not.toEqual([]);
  expect(chalkLeeSchemaErrors(categories({ 1: { numberStyle: "roman" } }))).not.toEqual([]);
  expect(chalkLeeSchemaErrors(categories({ 例题: { labelColor: "red" } }))).not.toEqual([]);
});
