import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { parseHTML } from "linkedom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChalkLeeLayout } from "../../../shared/document/layouts";
import { CHALKLEE_BUILTIN_LAYOUTS } from "../../../shared/document/layouts";
import type { ChalkLeeRootNode } from "@chalklee/format";
import { ChalkLeeNewDocumentDialog } from "./ChalkLeeNewDocumentDialog";

let root: Root;

beforeEach(() => {
  const { window, document } = parseHTML("<html><body><div id='root'></div></body></html>");
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", document);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot(document.getElementById("root")!);
});

afterEach(() => { act(() => root.unmount()); vi.unstubAllGlobals(); });

const choices = () => [...document.body.querySelectorAll<HTMLButtonElement>(".chalklee-new-document-choice")];
const labels = () => choices().map(choice => choice.getAttribute("aria-label"));
const pick = (label: string) => choices().find(choice => choice.getAttribute("aria-label")?.startsWith(label))!;
const dialog = () => document.body.querySelector(".chalklee-new-document")!;
const footer = (label: string) => [...document.body.querySelectorAll<HTMLButtonElement>(".chalklee-new-document footer button")]
  .find(item => item.textContent?.trim() === label)!;

const skeleton = { type: "doc", content: [{ type: "paragraph", attrs: { id: "p1" }, content: [] }] } as ChalkLeeRootNode;
const layouts: ChalkLeeLayout[] = [...CHALKLEE_BUILTIN_LAYOUTS.slice(0, 3), { name: "我的讲义" }, { name: "带骨架", content: skeleton }];
const builtIn = CHALKLEE_BUILTIN_LAYOUTS.slice(0, 3).map(layout => layout.name).filter(name => name !== "无");

describe("用模板新建", () => {
  it("offers the teacher's own templates first, newest first, then the app's, and never the plain look", async () => {
    await act(async () => { root.render(<ChalkLeeNewDocumentDialog name="第三讲.chalklee" layouts={layouts} onPick={vi.fn()} onClose={vi.fn()} />); });
    expect(document.body.querySelector(".chalklee-new-document h2")?.textContent).toBe("用模板新建《第三讲》");
    expect(labels()).toEqual(["带骨架，带内容", "我的讲义", ...builtIn]);
    expect(choices()[0].getAttribute("aria-checked")).toBe("true");
    expect(choices()[0].querySelector("small")?.textContent).toBe("带骨架带内容");
  });

  it("creates the document in the template picked", async () => {
    const onPick = vi.fn();
    await act(async () => { root.render(<ChalkLeeNewDocumentDialog name="第三讲.chalklee" layouts={layouts} onPick={onPick} onClose={vi.fn()} />); });
    act(() => { pick("我的讲义").click(); });
    expect(pick("我的讲义").getAttribute("aria-checked")).toBe("true");
    act(() => { footer("新建").click(); });
    expect(onPick).toHaveBeenCalledWith({ name: "我的讲义" });
  });

  it("closes from 取消 without making anything", async () => {
    const onPick = vi.fn(), onClose = vi.fn();
    await act(async () => { root.render(<ChalkLeeNewDocumentDialog name="第三讲" layouts={layouts} onPick={onPick} onClose={onClose} />); });
    act(() => { footer("取消").click(); });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onPick).not.toHaveBeenCalled();
  });

  it("cannot create from a list with nothing to choose", async () => {
    await act(async () => { root.render(<ChalkLeeNewDocumentDialog name="第三讲" layouts={[{ name: "无" }]} onPick={vi.fn()} onClose={vi.fn()} />); });
    expect(choices()).toHaveLength(0);
    expect(footer("新建").disabled).toBe(true);
  });

  it("closes on Escape without making anything", async () => {
    const onPick = vi.fn(), onClose = vi.fn();
    await act(async () => { root.render(<ChalkLeeNewDocumentDialog name="第三讲" layouts={layouts} onPick={onPick} onClose={onClose} />); });
    act(() => {
      dialog().dispatchEvent(Object.assign(new (document.defaultView as unknown as { Event: typeof Event }).Event("keydown", { bubbles: true }), { key: "Escape" }));
    });
    expect(onClose).toHaveBeenCalled();
    expect(onPick).not.toHaveBeenCalled();
  });
});
