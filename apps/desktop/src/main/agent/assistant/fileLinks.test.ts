import { SessionManager } from "@earendil-works/pi-coding-agent";
import { parseHTML } from "linkedom";
import { describe, expect, it, vi } from "vitest";
import { AssistantFileLinks, withFileReferences } from "./fileLinks";
import { parseAssistantDocumentLink, renderAssistantMarkdown } from "../../../renderer/src/assistant/assistantMarkdown";

vi.mock("mathlive", () => ({ convertLatexToMarkup: () => "<span>公式</span>" }));

describe("assistant file links", () => {
  it("round-trips literal names and question ids without turning the name into markup or a formula", () => {
    const links = new AssistantFileLinks();
    const name = "练习 (上)（基础）[A] #1 50%20 $x$ & **题目**";
    const path = `高一/${name}.chalklee`;
    const ref = links.register(SessionManager.inMemory(), reference => reference(path))!;
    const reply = links.expand(`先看 ${ref}，再做 ${ref.replace("]]", "#q_2%3]]")} 第 2 题。`);
    const { document } = parseHTML(renderAssistantMarkdown(reply));
    const anchors = [...document.querySelectorAll("a")];
    expect(anchors.map(anchor => anchor.textContent)).toEqual([`《${name}》`, `《${name}》`]);
    expect(anchors.map(anchor => parseAssistantDocumentLink(anchor.getAttribute("href")!))).toEqual([{ path }, { path, questionId: "q_2%3" }]);
    expect(renderAssistantMarkdown("先看 [[F1#q_2", true)).not.toContain("F1");
    expect(renderAssistantMarkdown(links.expand("示例 `[[F1]]` 和 [[F99]]"))).not.toContain("href=");
  });

  it("only assigns numbers to workspace files and reuses them across directory and library results", () => {
    const links = new AssistantFileLinks(), manager = SessionManager.inMemory();
    const result = (name: string, value: unknown) => links.register(manager, reference => withFileReferences(name, { value }, "/w", reference)).value;
    const path = "高一/期中.chalklee";
    const excluded = [{ path: "目录.pdf", kind: "directory" }, { path: "../外部.pdf" }, { path: ".chalklee/内部.pdf" }, { path: "C:/外部.pdf" }];
    expect(result("workspace_list", { entries: [...excluded, { path }] })).toEqual({ entries: [...excluded, { path, fileRef: "[[F1]]" }] });
    const question = { path, questionId: "q1" };
    expect(result("question_search", { questions: [question] })).toEqual({ questions: [{ ...question, fileRef: "[[F1]]" }] });
    expect(result("question_basket", [question])).toEqual([{ ...question, fileRef: "[[F1]]" }]);
    const other = { path: "高二/期中.chalklee" };
    expect(result("web_search", { matches: [other] })).toEqual({ matches: [other] });
    expect(links.expand("[[F2]]")).not.toContain("chalklee:");
  });
});
