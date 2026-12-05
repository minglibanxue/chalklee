import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { WorkspaceDirectoryNode, WorkspaceFileNode, WorkspaceNode } from "../../../shared/contracts";
import { BUILT_IN_CONVERSION_STALL_MS, type ConversionTask } from "../../../shared/conversion/tasks";
import { convertingTreePaths } from "./convertingPaths";
import { filterNodes, sortNodes, WorkspaceTree } from "./WorkspaceTree";

const file = (name: string): WorkspaceFileNode => ({
  kind: "file",
  id: name,
  fileId: name,
  name,
  path: `/workspace/${name}`,
  extension: "pdf",
  size: 1,
  modifiedAt: 1,
  status: "unparsed"
});

describe("workspace converted originals", () => {
  it("hides converted PDFs and DOCX files recursively, including from searches their ChalkLee answers", () => {
    const nodes: WorkspaceNode[] = [{
      kind: "directory", id: "folder", name: "讲义", path: "/workspace/讲义", children: [
        { ...file("试卷.pdf"), convertedTo: ["/workspace/试卷.chalklee"] },
        { ...file("试卷.docx"), extension: "docx", convertedTo: ["/workspace/试卷.chalklee"] },
        { ...file("试卷.chalklee"), extension: "chalklee" }, file("未转换.pdf")
      ]
    }];
    const visible = filterNodes(nodes, "")[0];
    expect(visible.kind === "directory" && visible.children.map(node => node.name)).toEqual(["试卷.chalklee", "未转换.pdf"]);
    const searched = filterNodes(nodes, "试卷")[0];
    expect(searched.kind === "directory" && searched.children.map(node => node.name)).toEqual(["试卷.chalklee"]);
    const byOwnName = filterNodes(nodes, "docx")[0];
    expect(byOwnName.kind === "directory" && byOwnName.children.map(node => node.name)).toEqual(["试卷.docx"]);
    expect(nodes[0].kind === "directory" && nodes[0].children).toHaveLength(4);
  });

  it("finds a converted original by its own name, without listing it twice when its ChalkLee also matches", () => {
    const nodes: WorkspaceNode[] = [{
      kind: "directory", id: "folder", name: "高一", path: "/workspace/高一", children: [
        { ...file("期中.pdf"), path: "/workspace/高一/期中.pdf", convertedTo: ["/workspace/高一/期中.chalklee"] },
        { ...file("期中答案.pdf"), path: "/workspace/高一/期中答案.pdf", convertedTo: ["/workspace/高一/期中.chalklee"] },
        { ...file("期中.chalklee"), path: "/workspace/高一/期中.chalklee", extension: "chalklee" }
      ]
    }];
    const names = (query: string) => filterNodes(nodes, query).flatMap(node => node.kind === "directory" ? node.children.map(child => child.name) : [node.name]);
    expect(names("答案")).toEqual(["期中答案.pdf"]);
    expect(names("期中")).toEqual(["期中.chalklee"]);
    expect(names(".pdf")).toEqual(["期中.pdf", "期中答案.pdf"]);
    expect(names("")).toEqual(["期中.chalklee"]);
  });

  it("finds a document by its note, every word in its name or its note, and its converted original stays behind it", () => {
    const nodes: WorkspaceNode[] = [
      { ...file("期中.pdf"), convertedTo: ["/workspace/期中.chalklee"] },
      { ...file("期中.chalklee"), extension: "chalklee" },
      { ...file("月考.chalklee"), extension: "chalklee" }
    ];
    const notes = new Map([["/workspace/期中.chalklee", "实验中学 2024 秋季，均分 78"], ["/workspace/月考.chalklee", "育才中学"]]);
    const names = (query: string) => filterNodes(nodes, query, undefined, notes).map(node => node.name);
    expect(names("实验中学")).toEqual(["期中.chalklee"]);
    expect(names("期中 实验")).toEqual(["期中.chalklee"]);
    expect(names("中学")).toEqual(["期中.chalklee", "月考.chalklee"]);
    expect(names("育才 期中")).toEqual([]);
    expect(names("pdf")).toEqual(["期中.pdf"]);
    expect(filterNodes(nodes, "实验中学").map(node => node.name)).toEqual([]);
  });

  it("keeps empty folders and unrelated same-name originals visible", () => {
    const original = file("同名.pdf");
    const nodes: WorkspaceNode[] = [original, { ...file("同名.chalklee"), extension: "chalklee" }, {
      kind: "directory", id: "empty", name: "空目录", path: "/workspace/空目录", children: []
    }];
    expect(filterNodes(nodes, "")).toEqual(nodes);
    expect(filterNodes([{ ...original, convertedTo: [] }], "")).toHaveLength(1);
  });

  it("temporarily shows a converted original while its name is being edited", () => {
    const original = { ...file("原稿.pdf"), convertedTo: ["/workspace/原稿.chalklee"] };
    const nodes: WorkspaceNode[] = [{ kind: "directory", id: "folder", name: "讲义", path: "/workspace/讲义", children: [original] }];
    const renaming = filterNodes(nodes, "", original.path)[0];
    expect(renaming.kind === "directory" && renaming.children).toEqual([original]);
    const normal = filterNodes(nodes, "")[0];
    expect(normal.kind === "directory" && normal.children).toEqual([]);
  });
});

describe("workspace tree sorting", () => {
  it("keeps folders first and reverses names recursively", () => {
    const nodes: WorkspaceNode[] = [
      file("2.pdf"),
      {
        kind: "directory",
        id: "folder-b",
        name: "B",
        path: "/workspace/B",
        children: [file("1.pdf"), file("10.pdf")]
      },
      {
        kind: "directory",
        id: "folder-a",
        name: "A",
        path: "/workspace/A",
        children: []
      },
      file("1.pdf")
    ];

    expect(sortNodes(nodes, { field: "name", direction: "ascending" }).map((node) => node.name)).toEqual(["A", "B", "1.pdf", "2.pdf"]);
    const descending = sortNodes(nodes, { field: "name", direction: "descending" });
    expect(descending.map((node) => node.name)).toEqual(["B", "A", "2.pdf", "1.pdf"]);
    expect(descending[0].kind === "directory" ? descending[0].children.map((node) => node.name) : []).toEqual([
      "10.pdf",
      "1.pdf"
    ]);
  });
});

describe("workspace tree filter highlight", () => {
  const root = (children: WorkspaceNode[]): WorkspaceDirectoryNode => ({ kind: "directory", id: "root", name: "workspace", path: "/workspace", children });
  const render = (tree: WorkspaceDirectoryNode, query: string, notes?: ReadonlyMap<string, string>) => renderToStaticMarkup(createElement(WorkspaceTree, {
    root: tree, expanded: new Set<string>(), activePath: null, query, notes, sort: { field: "name", direction: "ascending" },
    revealRequest: null, onToggle: () => undefined, onOpen: () => undefined
  }));

  it("marks every match in file and folder names, ignoring case", () => {
    const html = render(root([
      { kind: "directory", id: "math", name: "数学", path: "/workspace/数学", children: [file("高三数学 · 数学周测.PDF")] },
      { kind: "directory", id: "english", name: "英语", path: "/workspace/英语", children: [file("英语数学双科.pdf")] }
    ]), "数学");
    expect(html).toContain("<strong data-overflow-tooltip=\"数学\"><mark>数学</mark></strong>");
    expect(html).toContain("高三<mark>数学</mark> · <mark>数学</mark>周测.PDF");
    expect(html).toContain("<strong data-overflow-tooltip=\"英语\">英语</strong>");
    expect(render(root([file("Unit (1).pdf")]), "unit (1)")).toContain("<mark>Unit</mark> <mark>(1)</mark>.pdf");
  });

  it("shows the part of the note that found a document under its name", () => {
    const paper = { ...file("2024 期中数学.chalklee"), extension: "chalklee" as const };
    const notes = new Map([[paper.path, "区统考，选择题偏难，第 21 题超纲。\n实验中学 初三（2）班均分 78"]]);
    const html = render(root([paper, file("实验中学课表.pdf")]), "实验中学 期中", notes);
    expect(html).toContain("<mark>期中</mark>数学.chalklee");
    const note = html.match(/<small class="tree-file-note"[^>]*>([\s\S]*?)<\/small>/)?.[1] ?? "";
    expect(note).toBe("备注：…题超纲。 <mark>实验中学</mark> 初三（2）班均分 78");
    expect(render(root([paper]), "备注 区统考", new Map([[paper.path, "备注区统考"]]))).toContain(">备注：<mark>备注</mark><mark>区统考</mark></small>");
    expect(html).not.toContain("课表");
    expect(render(root([paper]), "期中", notes)).not.toContain("tree-file-note");
    expect(render(root([paper]), "实验中学")).not.toContain("期中数学");
  });

  it("shows plain names without a filter", () => {
    expect(render(root([file("数学.pdf")]), "  ")).not.toContain("<mark>");
  });
});

describe("workspace tree converting indicator", () => {
  const root = (children: WorkspaceNode[]): WorkspaceDirectoryNode => ({ kind: "directory", id: "root", name: "workspace", path: "/workspace", children });
  const now = 1_000_000;
  const task = (source: WorkspaceFileNode, overrides: Partial<ConversionTask> = {}): ConversionTask => ({
    id: `task:${source.name}`, workspaceRoot: "/workspace", source, snapshot: source, sourceHash: "hash",
    status: "running", createdAt: now - 5_000, updatedAt: now - 1_000, startedAt: now - 5_000, elapsedMs: 0, attempt: 1, attempts: [],
    ...overrides
  });

  it("picks only actively converting rows, skipping queued, stalled, ended and proofreading tasks", () => {
    const running = file("正在转.pdf");
    const queued = file("排队中.pdf");
    const stalled = file("卡住了.pdf");
    const failed = file("失败.pdf");
    const proofread = file("校对中.pdf");
    const external = file("外部转.docx");
    const markdown: WorkspaceFileNode = { ...file("讲义.md"), extension: "markdown" };
    const hidden = { ...file("已转过.pdf"), convertedTo: ["/workspace/已转过.chalklee"] };
    const paper: WorkspaceFileNode = { ...file("已转过.chalklee"), extension: "chalklee" };
    const tree = root([running, queued, stalled, failed, proofread, external, markdown, hidden, paper]);

    const paths = convertingTreePaths(tree, [
      task(running, { status: "running" }),
      task(queued, { status: "queued" }),
      task(stalled, { status: "running", updatedAt: now - BUILT_IN_CONVERSION_STALL_MS }),
      task(failed, { status: "failed" }),
      task(proofread, { status: "running", phase: "proofread", into: "/workspace/校对中.chalklee" }),
      task(external, { status: "running", agent: "codex", updatedAt: now - BUILT_IN_CONVERSION_STALL_MS - 10_000 }),
      task(markdown, { status: "preparing" }),
      task(hidden, { status: "saving", into: paper.path })
    ], now);

    expect([...paths]).toEqual([running.path, external.path, markdown.path, paper.path]);
  });

  it("replaces the file icon with a spinner only on converting rows", () => {
    const active = file("正在转.pdf");
    const waiting = file("排队中.pdf");
    const html = renderToStaticMarkup(createElement(WorkspaceTree, {
      root: root([active, waiting]), expanded: new Set<string>(), activePath: null, query: "",
      sort: { field: "name", direction: "ascending" }, revealRequest: null,
      convertingPaths: new Set([active.path]), onToggle: () => undefined, onOpen: () => undefined
    }));
    const activeButton = html.match(/<button[^>]*data-workspace-path="\/workspace\/正在转\.pdf"[\s\S]*?<\/button>/)?.[0] ?? "";
    const waitingButton = html.match(/<button[^>]*data-workspace-path="\/workspace\/排队中\.pdf"[\s\S]*?<\/button>/)?.[0] ?? "";
    expect(activeButton).toContain("tree-file-converting ai-import-spinner");
    expect(activeButton).not.toContain("document-file-icon");
    expect(activeButton).toContain("aria-label=\"正在转.pdf，转换中\"");
    expect(waitingButton).toContain("document-file-icon");
    expect(waitingButton).not.toContain("tree-file-converting");
  });

  it("spins on documents with pictures being redrawn and says so", () => {
    const paper = file("期中卷.chalklee");
    const html = renderToStaticMarkup(createElement(WorkspaceTree, {
      root: root([paper]), expanded: new Set<string>(), activePath: null, query: "",
      sort: { field: "name", direction: "ascending" }, revealRequest: null,
      redrawingPaths: new Set([paper.path]), onToggle: () => undefined, onOpen: () => undefined
    }));
    const button = html.match(/<button[^>]*data-workspace-path="\/workspace\/期中卷\.chalklee"[\s\S]*?<\/button>/)?.[0] ?? "";
    expect(button).toContain("ai-import-spinner");
    expect(button).toContain("aria-label=\"期中卷.chalklee，正在重画题图\"");
  });
});
