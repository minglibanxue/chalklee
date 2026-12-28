import { parseHTML } from "linkedom";
import { afterEach, expect, it, vi } from "vitest";
import { ColumnFormulaPaint } from "./columnFormulaPaint";

afterEach(() => { vi.unstubAllGlobals(); });

it("draws visible math immediately and fills the rest on scroll or before printing without replacing edits", () => {
  const { document } = parseHTML("<html><body><div></div></body></html>");
  vi.stubGlobal("requestAnimationFrame", vi.fn(() => 1));
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
  const content = document.querySelector("div")!;
  const queue = new ColumnFormulaPaint(content);
  const labels = ["first", "next", "changed", "last"];
  const hosts = labels.map(label => {
    const formula = document.createElement("span"), host = document.createElement("span");
    formula.setAttribute("data-chalklee-inline-math", "");
    host.className = "chalklee-math-render";
    host.setAttribute("aria-label", label);
    formula.append(host);
    content.append(formula);
    return host;
  });
  const tasks = new Map(hosts.map((host, i) => [host, () => { host.textContent = labels[i]; }]));
  const sizes = labels.map((label, i) => ({ label, width: 20, height: 12, depth: 3, top: 500 * i }));
  queue.defer(content, sizes, tasks, 0, 300);
  for (const draw of tasks.values()) draw();
  expect(content.textContent).toBe("first");
  hosts[2].textContent = "new";
  Object.assign(content, { getBoundingClientRect: () => ({ top: 0, bottom: 300 }) });
  Object.assign(hosts[1].firstElementChild!, { getBoundingClientRect: () => ({ top: 230, bottom: 242 }) });
  Object.assign(hosts[3].firstElementChild!, { getBoundingClientRect: () => ({ top: 1230, bottom: 1242 }) });
  queue.reveal(content);
  expect(hosts.map(host => host.textContent)).toEqual(["first", "next", "new", ""]);
  queue.finish();
  expect(hosts.map(host => host.textContent)).toEqual(["first", "next", "new", "last"]);
});
