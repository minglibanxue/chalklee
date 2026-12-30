import { getSchema, type JSONContent } from "@tiptap/core";
import type { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { Fragment } from "@tiptap/pm/model";
import { EditorState, Plugin, TextSelection, type Transaction } from "@tiptap/pm/state";
import { history, undo, redo } from "@tiptap/pm/history";
import { describe, expect, it } from "vitest";
import { ChalkLeeDocumentNode, ChalkLeeParagraphNode } from "./extensions/nodes";
import { chalkLeeStructuralExtensions } from "./extensions/questionNodes";
import { ChalkLeeGroupSolutionsExtension, showSubquestionSolutions, chalkLeeGroupAnswerColumns, chalkLeeQuestionWithSolutions, chalkLeeSolutionForQuestion, chalkLeeSolutionsForQuestion, chalkLeeSolutionTextSlice, normalizeChalkLeeGroupSolutions, rememberProjectedSolutions } from "./groupSolutions";
import { projectChalkLeeGroupSolutions, restoreChalkLeeGroupSolutions } from "./groupSolutionContent";
import { sanitizeChalkLeeEditorJson, snapshotChalkLeeEditorContent } from "./editing";
import { chalkLeeQuestionRegionTransaction, selectedChalkLeeQuestionContext, findChalkLeeQuestionContext } from "./editorContext";
import { editorQuestionStats, hasSubquestionSolutions } from "./paperSolutions";
import { chalkLeeQuestionStats } from "../../../shared/document/questionStats";
import { setQuestionRegion } from "./extensions/questionCommands";

const schema = getSchema([StarterKit.configure({ document: false, paragraph: false }), ChalkLeeDocumentNode, ChalkLeeParagraphNode, ...chalkLeeStructuralExtensions]);
const region = (type: string, id: string, text = id) => schema.nodes[type].create({id}, schema.nodes.paragraph.create({id: `${id}-p`}, schema.text(text)));
const question = (id: string, label?: string, regions = ["questionAnswer", "questionAnalysis"]) => schema.nodes.question.create({id, number: label ? {mode:"fixed", label} : {mode:"auto"}}, [
  region("questionStem", `${id}-stem`), ...regions.map(type => region(type, `${id}-${type}`))
]);
const group = (id: string, children = [question("a", "1"), question("b", "（2）")]) => schema.nodes.questionGroup.create({id}, [
  region("questionMaterial", `${id}-material`), schema.nodes.subQuestionList.create({id:`${id}-list`}, children), region("questionAnswer", `${id}-answer`)
]);
const layoutPlugin = () => new Plugin({appendTransaction: (transactions, _old, state) => transactions.some(tr => tr.docChanged) ? normalizeChalkLeeGroupSolutions(state) : null});
const editingState = (node = group("g")) => EditorState.create({schema, doc:schema.nodeFromJSON(projectChalkLeeGroupSolutions(schema.nodes.doc.create(null, node).toJSON())), plugins:[history(), layoutPlugin()]});

describe("question group answer and analysis summaries", () => {
  it("offers placement only for a subquestion's own solution, including analysis alone", () => {
    expect(hasSubquestionSolutions(editingState(group("g", [question("a", "1", [])])).doc)).toBe(false);
    expect(hasSubquestionSolutions(schema.nodes.doc.create(null, question("q")))).toBe(false);
    const node = group("g", [question("a", "1", ["questionAnalysis"])]);
    expect(hasSubquestionSolutions(editingState(node).doc)).toBe(true);
    expect(hasSubquestionSolutions(schema.nodes.doc.create(null, node))).toBe(true);
  });

  it.each(["each", "together"] as const)("previews %s without changing the saved layout or losing undo for moved content", async placement => {
    const plugins = (ChalkLeeGroupSolutionsExtension.config.addProseMirrorPlugins as unknown as () => Plugin[])();
    const runtimeLayout = placement === "each" ? {} : { subquestionSolutions: "each" };
    const original = schema.nodes.doc.create({ runtimeLayout }, group("g"));
    let state = EditorState.create({ schema, doc: schema.nodeFromJSON(projectChalkLeeGroupSolutions(original.toJSON())), plugins: [history(), ...plugins] });
    const apply = (tr: Transaction) => { state = state.apply(tr); };
    const at = (id: string) => {
      let at = -1;
      state.doc.descendants((node, pos) => { if (node.attrs.id === id) at = pos + 1; });
      return at;
    };
    const edit = (id: string, text: string) => {
      apply(state.tr.setSelection(TextSelection.create(state.doc, at(id))).insertText(text));
    };
    edit("b-questionAnalysis-p", "先");
    const saved = await snapshotChalkLeeEditorContent(state.doc);
    apply(showSubquestionSolutions(state, placement)!);
    expect(state.doc.attrs.runtimeLayout).toEqual(runtimeLayout);
    expect(state.selection.from).toBe(at("b-questionAnalysis-p") + 1);
    expect(await snapshotChalkLeeEditorContent(state.doc)).toEqual(saved);
    expect(Boolean(chalkLeeSolutionForQuestion(state.doc, "b"))).toBe(placement === "together");
    edit("a-stem-p", "后");
    apply(showSubquestionSolutions(state, undefined)!);
    expect(undo(state, apply)).toBe(true);
    expect(await snapshotChalkLeeEditorContent(state.doc)).toEqual(saved);
    apply(showSubquestionSolutions(state, placement)!);
    expect(undo(state, apply)).toBe(true);
    expect(await snapshotChalkLeeEditorContent(state.doc)).toEqual(sanitizeChalkLeeEditorJson(original.toJSON()));
    expect(undo(state, apply)).toBe(false);
    expect(redo(state, apply)).toBe(true);
    expect(await snapshotChalkLeeEditorContent(state.doc)).toEqual(saved);
    expect(redo(state, apply)).toBe(true);
    expect(state.doc.textContent).toContain("后a-stem");
  });

  it("prints each subquestion's answer and analysis under it when the paper says so, and saves them the same", () => {
    const canonical = schema.nodes.doc.create(null, group("g")).toJSON();
    const paper = { ...canonical, attrs: { ...canonical.attrs, runtimeLayout: { subquestionSolutions: "each" } } };
    const parts = (node: JSONContent) => node.content!.map(child => child.type);
    const each = projectChalkLeeGroupSolutions(paper).content![0], together = projectChalkLeeGroupSolutions(canonical).content![0];
    const subquestions = (node: JSONContent) => node.content!.find(part => part.type === "subQuestionList")!.content!;
    expect(subquestions(each).map(parts)).toEqual([["questionStem", "questionAnswer", "questionAnalysis"], ["questionStem", "questionAnswer", "questionAnalysis"]]);
    expect(subquestions(together).map(parts)).toEqual([["questionStem"], ["questionStem"]]);
    // The group's own answer is still after the group, and only it.
    expect(each.content!.filter(part => part.type === "questionSolution").map(part => part.attrs!.questionId)).toEqual(["g"]);
    for (const shown of [each, together]) expect(sanitizeChalkLeeEditorJson(restoreChalkLeeGroupSolutions({ type: "doc", content: [shown] })).content)
      .toEqual(sanitizeChalkLeeEditorJson(canonical).content);
  });

  it("keeps an edited group's answers under its subquestions, through undo", () => {
    const canonical = schema.nodes.doc.create(null, group("g")).toJSON();
    const paper = { ...canonical, attrs: { ...canonical.attrs, runtimeLayout: { subquestionSolutions: "each" } } };
    let state = EditorState.create({ schema, doc: schema.nodeFromJSON(projectChalkLeeGroupSolutions(paper)), plugins: [history(), layoutPlugin()] });
    const before = state.doc.toJSON();
    let at = -1;
    state.doc.descendants((node, position) => { if (node.isText && node.text === "a-questionAnalysis") at = position; });
    state = state.apply(state.tr.insertText("新", at));
    const list = state.doc.firstChild!.children.find(part => part.type.name === "subQuestionList")!;
    expect(list.firstChild!.children.map(part => part.type.name)).toEqual(["questionStem", "questionAnswer", "questionAnalysis"]);
    expect(list.firstChild!.textContent).toContain("新a-questionAnalysis");
    undo(state, transaction => { state = state.apply(transaction); });
    expect(state.doc.toJSON()).toEqual(before);
  });

  it("counts current answers and keeps missing IDs in paper order after a group moves and an answer is cleared", () => {
    const first = editingState(group("g", [question("a", "1", []), question("b")])).doc.firstChild!;
    const empty = question("empty", "4", []);
    const lines = Array.from({ length: 130 }, () => schema.nodes.paragraph.create());
    let state = EditorState.create({ doc: schema.nodes.doc.create(null, [empty, ...lines, first]) });
    expect(editorQuestionStats(state.doc)).toEqual(chalkLeeQuestionStats(state.doc));
    state = state.apply(state.tr.delete(0, empty.nodeSize).insert(state.doc.content.size - empty.nodeSize, empty));
    expect(editorQuestionStats(state.doc)).toEqual(chalkLeeQuestionStats(state.doc));
    const solution = chalkLeeSolutionForQuestion(state.doc, "b", "questionAnalysis")!;
    state = state.apply(state.tr.delete(solution.position, solution.position + solution.node.nodeSize));
    expect(editorQuestionStats(state.doc)).toEqual(chalkLeeQuestionStats(state.doc));
    expect(editorQuestionStats(state.doc).withoutAnalysisIds).toEqual(["g", "empty"]);
  });

  it("saves grouped answers and marks from the revision where a long save began", async () => {
    const paragraph = schema.nodes.paragraph.create(null, schema.text("paper ".repeat(600), [schema.marks.bold.create()]));
    const blocks = [...Array.from({length: 12}, () => paragraph), group("group")];
    const canonical = schema.nodes.doc.create(null, blocks);
    let state = EditorState.create({ doc: schema.nodeFromJSON(projectChalkLeeGroupSolutions(canonical.toJSON())) });
    const saving = snapshotChalkLeeEditorContent(state.doc);
    state = state.apply(state.tr.insertText("newer edit", 1));
    expect(await saving).toEqual(sanitizeChalkLeeEditorJson(canonical.toJSON()));
    expect((await snapshotChalkLeeEditorContent(state.doc)).content?.[0].content?.[0].text).toContain("newer edit");
  });
  it("copies a partial answer selection without runtime group ownership wrappers", () => {
    const state = editingState();
    const solution = chalkLeeSolutionForQuestion(state.doc,"a")!;
    const start = solution.position + 3;
    const selection = TextSelection.create(state.doc,start,start+4);
    const copied = chalkLeeSolutionTextSlice(selection.content());
    expect(copied.content.textBetween(0,copied.content.size)).toBe("a-qu");
    expect(copied.content.firstChild!.type.name).toBe("paragraph");
    expect(copied.openStart).toBe(1);
    expect(copied.openEnd).toBe(1);
    expect(JSON.stringify(copied.toJSON())).not.toContain("questionSolution");
  });
  it("copies a group dragged over into its summaries as a group, each answer back with its subquestion", () => {
    const doc = schema.nodeFromJSON(projectChalkLeeGroupSolutions(schema.nodes.doc.create(null, [group("g"), question("next")]).toJSON()));
    const at = (text: string) => { let found = -1; doc.descendants((node, position) => { if (found < 0 && node.isText && node.text === text) found = position; }); return found; };
    const copied = (from: string, to: string) => chalkLeeSolutionTextSlice(doc.slice(at(from), at(to) + to.length, true)).content.content;
    const parts = (node: typeof doc) => node.children.map(child => child.type.name);
    const ids = (node: typeof doc) => node.children.map(child => child.attrs.id);

    const [whole, ...none] = copied("g-material", "a-questionAnalysis");
    expect([none.length, parts(whole)]).toEqual([0, ["questionMaterial", "subQuestionList", "questionAnswer"]]);
    expect(whole.child(1).children.map(ids)).toEqual([["a-stem", "a-questionAnswer", "a-questionAnalysis"], ["b-stem", "b-questionAnswer"]]);
    expect(copied("g-material", "next-stem").map(node => node.attrs.id)).toEqual(["g", "next"]);

    // From the second subquestion on, the answers of the group and of the first one are words.
    const some = copied("b-stem", "next-stem");
    expect(some.map(node => [node.type.name, node.textContent])).toEqual([["question", "b-stemb-questionAnswerb-questionAnalysis"],
      ["paragraph", "g-answer"], ["paragraph", "a-questionAnswer"], ["paragraph", "a-questionAnalysis"], ["question", "next-stem"]]);
    // From inside the summaries on, only they are words.
    expect(copied("b-questionAnalysis", "next-questionAnswer").map(node => node.type.name)).toEqual(["paragraph", "question"]);
  });
  it("does not collide with authored IDs or repeatedly rebuild a repaired summary", () => {
    const source = schema.nodes.doc.create(null, [schema.nodes.paragraph.create({id:"solution_a"}), group("g")]);
    const projected = schema.nodeFromJSON(projectChalkLeeGroupSolutions(source.toJSON()));
    expect(chalkLeeSolutionForQuestion(projected,"a")?.node.attrs.id).toBe("solution_a_2");
    const state = EditorState.create({schema,doc:projected});
    expect(normalizeChalkLeeGroupSolutions(state)).toBeNull();
  });
  it("collects both regions in child order, preserves ownership and keeps the group's own answer", () => {
    const doc = schema.nodes.doc.create(null, [question("standalone"), group("g")]);
    const original = doc.toJSON();
    const projected = schema.nodeFromJSON(projectChalkLeeGroupSolutions(original));
    const summaries = projected.lastChild!.content.content.filter(node => node.type.name === "questionSolution");
    expect(summaries.map(q => [q.attrs.questionId, q.attrs.label, q.attrs.heading])).toEqual([
      ["g", "", "答案"], ["a", "1", ""], ["b", "（2）", ""], ["a", "1", "解析"], ["b", "（2）", ""]
    ]);
    expect(summaries.flatMap(q => q.content.content.map(r => r.attrs.id))).toEqual(["g-answer", "a-questionAnswer", "b-questionAnswer", "a-questionAnalysis", "b-questionAnalysis"]);
    expect(chalkLeeSolutionForQuestion(projected, "a")?.node).toBe(summaries[1]);
    expect(sanitizeChalkLeeEditorJson(projected.toJSON())).toEqual(sanitizeChalkLeeEditorJson(original));
    expect(schema.nodeFromJSON(restoreChalkLeeGroupSolutions(projected.toJSON())).eq(doc)).toBe(true);
    expect(doc.toJSON()).toEqual(original);
    expect(projectChalkLeeGroupSolutions(projected.toJSON())).toEqual(projected.toJSON());
  });

  it.each(["参考答案", ""])("uses the region's styled label %j for a group heading", label => {
    const source: JSONContent = group("g").toJSON();
    const answer = source.content!.find(node => node.type === "questionAnswer")!;
    answer.attrs = { ...answer.attrs, runtimeLabel: label };
    const projected = projectChalkLeeGroupSolutions(source);
    const summaries = projected.content!.filter(node => node.type === "questionSolution");
    expect(summaries.filter(node => node.attrs?.regionType === "questionAnswer").map(node => node.attrs?.heading))
      .toEqual([label, "", ""]);
    expect(restoreChalkLeeGroupSolutions(projected)).toEqual(source);
    expect(projectChalkLeeGroupSolutions(projected)).toEqual(projected);
  });

  it("skips missing regions without numbering gaps incorrectly or mixing groups", () => {
    const doc = schema.nodes.doc.create(null, [group("g", [question("empty", undefined, []), question("answer", undefined, ["questionAnswer"]), question("analysis", "B", ["questionAnalysis"])]), group("other", [question("other-child")])]);
    const projected = schema.nodeFromJSON(projectChalkLeeGroupSolutions(doc.toJSON()));
    const summaries = projected.firstChild!.content.content.filter(node => node.type.name === "questionSolution");
    expect(summaries.map(q => q.attrs.label)).toEqual(["", "(2)", "B"]);
    expect(summaries.map(q => q.attrs.heading)).toEqual(["答案", "", "解析"]);
    expect(summaries.map(q => q.childCount)).toEqual([1, 1, 1]);
    expect(chalkLeeSolutionForQuestion(projected, "other-child")?.node.attrs.questionId).toBe("other-child");
    expect(chalkLeeSolutionForQuestion(projected, "empty")).toBeNull();
  });

  it("numbers answers as the subquestions print their numbers, and not where those print none or the answer opens with its own", () => {
    const part = (id: string, number: object, text: string) => schema.nodes.question.create({ id, number }, [region("questionStem", `${id}-stem`), region("questionAnswer", `${id}-answer`, text)]);
    const shown = (number: object, text = "略", groupNumber: object = { mode: "auto" }) => {
      const source = schema.nodes.questionGroup.create({ id: "g", number: groupNumber }, [region("questionMaterial", "m"), schema.nodes.subQuestionList.create({ id: "l" }, [part("a", number, text)])]);
      const solution = editingState(source).doc.firstChild!.lastChild!;
      return [solution.attrs.label, solution.attrs.numberValue, solution.attrs.continues];
    };
    expect(shown({ mode: "auto" })).toEqual(["(1)", 1, false]);
    expect(shown({ mode: "fixed", label: "③" })).toEqual(["③", 3, false]);
    expect(shown({ mode: "fixed", label: "(ⅰ)" })).toEqual(["(ⅰ)", null, false]);
    expect(shown({ mode: "fixed", label: "21" }, "略", { mode: "continue" })).toEqual(["21", 21, true]);
    for (const [number, text] of [[{ mode: "none" }, "略"], [{ mode: "fixed", label: "" }, "略"], [{ mode: "auto" }, "（1）略"], [{ mode: "fixed", label: "③" }, "③略"]] as const)
      expect(shown(number, text)).toEqual(["", null, false]);
  });

  it("takes the number off as the teacher writes it in the answer, and puts it back", () => {
    let state = editingState(schema.nodes.questionGroup.create({ id: "g" }, [region("questionMaterial", "m"), schema.nodes.subQuestionList.create({ id: "l" }, [question("a", undefined, ["questionAnswer"])])]));
    const solution = () => chalkLeeSolutionForQuestion(state.doc, "a")!;
    const start = solution().position + 3;
    state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, start)));
    for (const typed of "（1）") state = state.applyTransaction(state.tr.insertText(typed)).state;
    expect([solution().node.textContent, solution().node.attrs.label, state.selection.from]).toEqual(["（1）a-questionAnswer", "", start + 3]);
    state = state.applyTransaction(state.tr.delete(start, start + 3)).state;
    expect([solution().node.textContent, solution().node.attrs.label]).toEqual(["a-questionAnswer", "(1)"]);
  });

  it("shares one analysis heading between the group's introduction and each child's explanation", () => {
    const source = group("g"), introduction = region("questionAnalysis", "g-analysis", "材料导语");
    const original = source.copy(source.content.append(Fragment.from(introduction)));
    let state = editingState(original);
    const projected = state.doc;
    const summaries = projected.firstChild!.content.content.filter(node => node.type.name === "questionSolution");
    expect(summaries.filter(node => node.attrs.heading === "解析")).toHaveLength(1);
    expect(summaries.filter(node => node.attrs.regionType === "questionAnalysis").map(node => [node.attrs.questionId, node.attrs.label, node.attrs.heading]))
      .toEqual([["g", "", "解析"], ["a", "1", ""], ["b", "（2）", ""]]);
    expect(chalkLeeQuestionWithSolutions(projected, projected.firstChild!).eq(original)).toBe(true);
    expect(schema.nodeFromJSON(restoreChalkLeeGroupSolutions(projected.toJSON())).firstChild!.eq(original)).toBe(true);
    state = state.applyTransaction(chalkLeeQuestionRegionTransaction(state, "g", "questionAnalysis")!).state;
    expect(selectedChalkLeeQuestionContext(state)).toMatchObject({id:"g", region:"questionAnalysis"});
    state = state.applyTransaction(state.tr.insertText("补充")).state;
    expect(chalkLeeSolutionForQuestion(state.doc, "g", "questionAnalysis")?.node.textContent).toBe("补充材料导语");
    expect(chalkLeeSolutionForQuestion(state.doc, "a", "questionAnalysis")?.node.textContent).toBe("a-questionAnalysis");
    undo(state, tr => {state = state.applyTransaction(tr).state});
    expect(state.doc.eq(projected)).toBe(true);
    redo(state, tr => {state = state.applyTransaction(tr).state});
    expect(chalkLeeSolutionForQuestion(state.doc, "g", "questionAnalysis")?.node.textContent).toBe("补充材料导语");
  });

  it("adds and removes common solution regions without disturbing the children's answers", () => {
    let state = editingState();
    const original = state.doc;
    rememberProjectedSolutions(original);
    state = state.applyTransaction(chalkLeeQuestionRegionTransaction(state, "g", "questionAnalysis")!).state;
    expect(() => state.doc.check()).not.toThrow();
    expect(selectedChalkLeeQuestionContext(state)).toMatchObject({id:"g", region:"questionAnalysis"});
    expect(chalkLeeSolutionsForQuestion(state.doc, "g")).toHaveLength(2);
    undo(state, tr => {state = state.applyTransaction(tr).state});
    expect(state.doc.eq(original)).toBe(true);
    const editor = { get state() { return state; }, schema, view: { dispatch: (tr: Transaction) => { state = state.applyTransaction(tr).state; } } } as unknown as Editor;
    const context = findChalkLeeQuestionContext(state.doc, "g")!;
    setQuestionRegion(editor, context.position, "questionAnswer", false);
    expect(chalkLeeSolutionForQuestion(state.doc, "g", "questionAnswer")).toBeNull();
    expect(chalkLeeSolutionForQuestion(state.doc, "a", "questionAnswer")?.node.textContent).toBe("a-questionAnswer");
    setQuestionRegion(editor, context.position, "questionAnswer", true);
    expect(() => state.doc.check()).not.toThrow();
    expect(chalkLeeSolutionForQuestion(state.doc, "g", "questionAnswer")?.node.textContent).toBe("");
    expect(chalkLeeSolutionForQuestion(state.doc, "b", "questionAnalysis")?.node.textContent).toBe("b-questionAnalysis");
  });

  it("keeps edits, added regions and undo attached to the original subquestion", () => {
    let state = editingState(group("g", [question("a", "1", ["questionAnswer"])]));
    const original = state.doc;
    state = state.applyTransaction(chalkLeeQuestionRegionTransaction(state, "a", "questionAnalysis")!).state;
    state = state.applyTransaction(state.tr.insertText("补充解析")).state;
    expect(selectedChalkLeeQuestionContext(state)).toMatchObject({id:"a", region:"questionAnalysis"});
    expect(chalkLeeSolutionsForQuestion(state.doc, "a")).toHaveLength(2);
    expect(chalkLeeSolutionForQuestion(state.doc,"a","questionAnalysis")?.node.textContent).toBe("补充解析");
    undo(state, tr => {state = state.applyTransaction(tr).state});
    undo(state, tr => {state = state.applyTransaction(tr).state});
    expect(state.doc.eq(original)).toBe(true);
    redo(state, tr => {state = state.applyTransaction(tr).state});
    redo(state, tr => {state = state.applyTransaction(tr).state});
    expect(chalkLeeSolutionsForQuestion(state.doc, "a")).toHaveLength(2);
  });

  it("lays out newly inserted answers without losing their caret and undoes creation together with layout", () => {
    let state = editingState(group("g", [question("a", "1", [])]));
    const original = state.doc;
    state = state.applyTransaction(chalkLeeQuestionRegionTransaction(state, "a", "questionAnswer")!).state;
    expect(selectedChalkLeeQuestionContext(state)).toMatchObject({id:"a", region:"questionAnswer"});
    state = state.applyTransaction(state.tr.insertText("新答案")).state;
    expect(chalkLeeSolutionForQuestion(state.doc, "a")?.node.textContent).toBe("新答案");
    undo(state, tr => {state = state.applyTransaction(tr).state});
    expect(chalkLeeSolutionForQuestion(state.doc, "a")?.node.textContent).toBe("");
    undo(state, tr => {state = state.applyTransaction(tr).state});
    expect(state.doc.eq(original)).toBe(true);
    redo(state, tr => {state = state.applyTransaction(tr).state});
    redo(state, tr => {state = state.applyTransaction(tr).state});
    expect(chalkLeeSolutionForQuestion(state.doc, "a")?.node.textContent).toBe("新答案");
    expect(normalizeChalkLeeGroupSolutions(state)).toBeNull();
  });

  it("updates summary order when children move and removes only a deleted child's solution", () => {
    let state = editingState();
    const a = findChalkLeeQuestionContext(state.doc, "a")!, b = findChalkLeeQuestionContext(state.doc, "b")!;
    state = state.applyTransaction(state.tr.replaceWith(a.position, b.position + b.node.nodeSize, [b.node, a.node])).state;
    expect(state.doc.firstChild!.content.content.filter(n=>n.type.name==="questionSolution").map(n=>n.attrs.questionId)).toEqual(["g","b","a","b","a"]);
    const moved = findChalkLeeQuestionContext(state.doc, "a")!;
    state = state.applyTransaction(state.tr.delete(moved.position, moved.position + moved.node.nodeSize)).state;
    expect(chalkLeeSolutionForQuestion(state.doc,"a")).toBeNull();
    expect(chalkLeeSolutionForQuestion(state.doc,"b")?.node.textContent).toContain("b-questionAnswer");
    undo(state,tr=>{state=state.applyTransaction(tr).state});
    expect(chalkLeeSolutionForQuestion(state.doc,"a")?.node.textContent).toContain("a-questionAnswer");
  });

  it("preserves a saved answer when a fresh answer region is authored from the stem", () => {
    let state = editingState();
    const a = findChalkLeeQuestionContext(state.doc,"a")!;
    state = state.applyTransaction(state.tr.insert(a.position+a.node.nodeSize-1, region("questionAnswer","new-answer","补充"))).state;
    const solution = chalkLeeSolutionForQuestion(state.doc,"a")!;
    expect(solution.node.firstChild!.attrs.id).toBe("a-questionAnswer");
    expect(solution.node.firstChild!.textContent).toBe("a-questionAnswer补充");
    expect(chalkLeeQuestionWithSolutions(state.doc, findChalkLeeQuestionContext(state.doc,"a")!.node).lastChild!.type.name).toBe("questionAnalysis");
  });

  it("keeps existing analysis when an analysis marker adds content from the answer", () => {
    let state = editingState();
    const answer = chalkLeeSolutionForQuestion(state.doc,"a","questionAnswer")!;
    state = state.applyTransaction(state.tr.insert(answer.position+answer.node.nodeSize-1,region("questionAnalysis","new-analysis","补充解析"))).state;
    expect(chalkLeeSolutionForQuestion(state.doc,"a","questionAnalysis")?.node.textContent).toBe("a-questionAnalysis补充解析");
    expect(chalkLeeQuestionWithSolutions(state.doc,findChalkLeeQuestionContext(state.doc,"a")!.node).childCount).toBe(3);
  });

  it("keeps existing answers when an answer marker adds content from analysis", () => {
    let state = editingState();
    const analysis = chalkLeeSolutionForQuestion(state.doc,"a","questionAnalysis")!;
    state = state.applyTransaction(state.tr.insert(analysis.position+1,region("questionAnswer","new-answer","补充答案"))).state;
    expect(chalkLeeSolutionForQuestion(state.doc,"a","questionAnswer")?.node.textContent).toBe("a-questionAnswer补充答案");
    expect(chalkLeeSolutionForQuestion(state.doc,"a","questionAnalysis")?.node.textContent).toBe("a-questionAnalysis");
  });
  it("lays short subquestion answers side by side and keeps longer ones one per line", () => {
    const answered = (answers: string[], extra: string[] = []) => {
      const children = answers.map((text, index) => schema.nodes.question.create({id:`q${index}`, number:{mode:"auto"}}, [region("questionStem", `q${index}-stem`),
        schema.nodes.questionAnswer.create({id:`q${index}-answer`}, [text, ...(index === 0 ? extra : [])].map((line, part) => schema.nodes.paragraph.create({id:`q${index}-a${part}`}, schema.text(line))))]));
      const node = schema.nodes.questionGroup.create({id:"g"}, [region("questionMaterial", "g-material"), schema.nodes.subQuestionList.create({id:"g-list"}, children)]);
      return chalkLeeGroupAnswerColumns(editingState(node).doc.firstChild!);
    };
    expect(answered(["D", "B", "AC"])).toBe(5);
    expect(answered(["village", "himself", "村庄"])).toBe(3);
    expect(answered(["D", "Minsky wanted to teach poor children how to swim"])).toBe(0);
    expect(answered(["D", "B"], ["第二段"])).toBe(0);
    expect(answered(["D"])).toBe(0);
  });
});
