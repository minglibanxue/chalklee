import { describe, expect, it, vi } from "vitest";
vi.mock("./model", () => ({ runImportAgent: vi.fn() }));
import { runImportAgent } from "./model";
import { planReferenceFragments, referencePlanRanges, repairReferenceFragments, type PlanEntry } from "./referencePlan";

const paper = (count: number, headings: number[] = [], numbered: Record<number, string> = {}): PlanEntry[] =>
  Array.from({ length: count }, (_, index) => ({ ref: `s${index}`, text: headings.includes(index) ? "二、填空题" : `段落${index}`, role: headings.includes(index) ? "heading" : "body", questionNumber: numbered[index] }));

describe("reference plan parts", () => {
  it("organizes a short paper in one reply", () => {
    expect(referencePlanRanges(paper(120))).toEqual([{ from: 0, to: 120 }]);
  });

  it("cuts a long paper where a section starts, covering every paragraph once", () => {
    const ranges = referencePlanRanges(paper(480, [140, 305]));
    expect(ranges).toEqual([{ from: 0, to: 140 }, { from: 140, to: 305 }, { from: 305, to: 480 }]);
  });

  it("cuts at the start of a printed question when no section starts nearby, not inside one", () => {
    const numbers: Record<number, string> = {};
    for (let index = 0; index < 330; index++) numbers[index] = String(Math.floor(index / 7) + 1);
    const ranges = referencePlanRanges(paper(330, [], numbers));
    expect(ranges).toHaveLength(2);
    expect(ranges[1].from % 7).toBe(0);
    expect(ranges[0].to).toBe(ranges[1].from);
  });

  it("does not cut at a title printed inside a question, such as 【拓展运用】 before its (4)", () => {
    const entries = paper(320, [175]);
    entries[159] = { ref: "s159", text: "【拓展运用】", role: "heading" };
    entries[160] = { ref: "s160", text: "(4)如图4，求比值.", role: "body" };
    expect(referencePlanRanges(entries)[1].from).toBe(175);
    // The same brackets over a run of questions are a section of the paper.
    entries[160] = { ref: "s160", text: "1. 计算.", role: "body", questionNumber: "1" };
    expect(referencePlanRanges(entries)[1].from).toBe(159);
  });

  it("does not ask again or in halves when the service itself fails", async () => {
    vi.mocked(runImportAgent).mockReset().mockRejectedValue(new Error('402: {"message":"Insufficient Balance"}'));
    const plan = await planReferenceFragments({ entries: paper(100, [48]), source: "原文", sourceName: "试卷", systemPrompt: "", credentials: { baseUrl: "", model: "m", apiKey: "k" }, signal: new AbortController().signal });
    expect(runImportAgent).toHaveBeenCalledTimes(1);
    expect(plan.failures).toHaveLength(1);
    expect(plan.fragments).toEqual([]);
  });

  it("keeps a long paper's answered part and pauses the queued parts on a Doubao disconnect", async () => {
    const entries = paper(120).map(entry => ({ ...entry, text: "材料".repeat(1500) }));
    const source = entries.map(entry => `[${entry.ref}] ${entry.text}`).join("\n");
    const error = "豆包 CLI 连接已断开";
    const ask = vi.mocked(runImportAgent).mockReset().mockRejectedValue(new Error(error))
      .mockResolvedValueOnce(JSON.stringify({ fragments: [{ key: "opening", blocks: [{ ref: "s0" }] }] }));
    const plan = await planReferenceFragments({ entries, source, sourceName: "讲义", systemPrompt: "",
      credentials: { baseUrl: "cli:doubao-cli", model: "4", apiKey: "test-only", cli: { provider: "doubao-cli" } }, signal: new AbortController().signal });
    expect(ask.mock.calls.length).toBeLessThan(plan.ranges.length);
    expect(plan.fragments.map(fragment => fragment.key)).toEqual(["opening"]);
    expect(plan.failures).toHaveLength(plan.ranges.length - 1);
    expect(plan.failures.every(part => part.error === error)).toBe(true);
  });

  it("gives half the paragraphs to each of two replies when one runs past its length, without asking the same again", async () => {
    const entries = paper(100, [48]);
    const scopes: string[] = [];
    vi.mocked(runImportAgent).mockImplementation(async (credentials, prompt) => {
      expect(credentials.maxOutputTokens).toBeLessThanOrEqual(1500 + 100 * 60);
      const scope = prompt.slice(prompt.lastIndexOf("</source>"));
      scopes.push(scope);
      if (scope.includes("整理全部")) throw new Error("这一部分的内容超过模型输出长度，请缩小文档分段后重试。");
      const [from, to] = [...scope.matchAll(/\[s(\d+)\]/g)].map(match => Number(match[1]));
      return "```json\n" + JSON.stringify({ fragments: [{ key: "part", blocks: Array.from({ length: to - from + 1 }, (_, index) => ({ ref: `s${from + index}` })) }] }) + "\n```";
    });
    const plan = await planReferenceFragments({ entries, source: "原文", sourceName: "试卷", systemPrompt: "", credentials: { baseUrl: "", model: "m", apiKey: "k" }, signal: new AbortController().signal });
    expect(scopes).toHaveLength(3);
    expect(plan.failures).toEqual([]);
    expect(plan.ranges).toEqual([{ from: 0, to: 48 }, { from: 48, to: 100 }]);
    expect(plan.fragments.map(fragment => [fragment.key, fragment.part])).toEqual([["part", 0], ["part-2", 1]]);
    expect(plan.fragments.flatMap(fragment => fragment.blocks)).toHaveLength(100);
  });
});

describe("reading the source once before its parts go out together", () => {
  const answer = (prompt: string) => {
    const [from, to] = [...prompt.slice(prompt.lastIndexOf("</source>")).matchAll(/\[s(\d+)\]/g)].map(match => Number(match[1]));
    return "```json\n" + JSON.stringify({ fragments: [{ key: `f${from}`, blocks: Array.from({ length: to - from + 1 }, (_, index) => ({ ref: `s${from + index}` })) }] }) + "\n```";
  };
  const plan = (baseUrl: string) => planReferenceFragments({ entries: paper(330, [95, 210]), source: "原文", sourceName: "试卷", systemPrompt: "", credentials: { baseUrl, model: "deepseek-flash", apiKey: "k" }, signal: new AbortController().signal });

  it("has DeepSeek read it in one short request, answered before the parts are sent, which then read it from the cache", async () => {
    const events: string[] = [];
    vi.mocked(runImportAgent).mockReset().mockImplementation(async (credentials, prompt, _images, _signal, _system, _observe, stage) => {
      expect(prompt.startsWith("原稿《试卷》共 330 段")).toBe(true);
      events.push(`${stage} sent`);
      await new Promise(resolve => setTimeout(resolve, 5));
      events.push(`${stage} answered`);
      if (stage === "reference-source") { expect(credentials.maxOutputTokens).toBeLessThanOrEqual(16); return "好"; }
      return answer(prompt);
    });
    const done = await plan("https://api.deepseek.com");
    expect(done.fragments.flatMap(fragment => fragment.blocks)).toHaveLength(330);
    expect(events.slice(0, 3)).toEqual(["reference-source sent", "reference-source answered", "reference-plan sent"]);
    expect(events.filter(event => event === "reference-source sent")).toHaveLength(1);
  });

  it("sends the parts all the same when it is not read, and does not ask a service whose cache was never measured", async () => {
    vi.mocked(runImportAgent).mockReset().mockImplementation(async (_credentials, prompt, _images, _signal, _system, _observe, stage) => {
      if (stage === "reference-source") throw new Error("连不上模型服务");
      return answer(prompt);
    });
    expect((await plan("https://api.deepseek.com/v1")).fragments.flatMap(fragment => fragment.blocks)).toHaveLength(330);
    vi.mocked(runImportAgent).mockClear();
    await plan("https://dashscope.aliyuncs.com/compatible-mode/v1");
    expect(vi.mocked(runImportAgent).mock.calls.map(call => call[6])).not.toContain("reference-source");
  });
});

describe("a reply that stops long before the end of its paragraphs", () => {
  const places = (from: number, to: number, key = `f${from}`) => ({ key, blocks: Array.from({ length: to - from }, (_, index) => ({ ref: `s${from + index}` })) });
  /** Runs the planning of a paper of 100 paragraphs with `answer` for each scope, given as its first and last paragraph; a whole paper's is 0 and 99. */
  const run = async (answer: (from: number, to: number, time: number) => object[]) => {
    const scopes: string[] = [];
    vi.mocked(runImportAgent).mockReset().mockImplementation(async (_credentials, prompt) => {
      const scope = prompt.slice(prompt.lastIndexOf("</source>")), named = [...scope.matchAll(/\[s(\d+)\]/g)].map(match => Number(match[1]));
      const [from, to] = scope.includes("整理全部") ? [0, 99] : named;
      scopes.push(`${from}-${to}`);
      return JSON.stringify({ fragments: answer(from, to, scopes.length) });
    });
    const plan = await planReferenceFragments({ entries: paper(100, [60]), source: "原文", sourceName: "试卷", systemPrompt: "", credentials: { baseUrl: "", model: "m", apiKey: "k" }, signal: new AbortController().signal });
    return { plan, scopes };
  };

  it("has the rest organized in smaller parts, from its last fragment on, which may not be whole", async () => {
    const { plan, scopes } = await run((from, to, time) => time === 1 ? [places(0, 8), places(8, 20), { key: "broken", blocks: [{ type: "question", stem: [{ ref: "s20" }, { ref: "s21" }] }] }] : [places(from, to + 1)]);
    expect(scopes).toEqual(["0-99", "20-59", "60-99"]);
    expect(plan.ranges).toEqual([{ from: 0, to: 20 }, { from: 20, to: 60 }, { from: 60, to: 100 }]);
    expect(plan.fragments.map(fragment => [fragment.key, fragment.part])).toEqual([["f0", 0], ["f8", 0], ["f20", 1], ["f60", 2]]);
    expect(plan.failures).toEqual([]);
  });

  it("has all of it organized in smaller parts where it has nothing", async () => {
    const { plan, scopes } = await run((from, to, time) => time === 1 ? [] : [places(from, to + 1)]);
    expect(scopes).toEqual(["0-99", "0-59", "60-99"]);
    expect(plan.ranges).toEqual([{ from: 0, to: 60 }, { from: 60, to: 100 }]);
  });

  it("is not asked again for a few paragraphs at the end, or any left out before them, which the repair has", async () => {
    expect((await run(() => [places(0, 30), places(50, 92)])).scopes).toEqual(["0-99"]);
  });

  it("is asked again no more often than a reply that is too long, and what it has is kept then", async () => {
    const { plan, scopes } = await run(from => [places(from, from + 2, "start"), places(from + 2, from + 5, "end")]);
    expect(scopes).toHaveLength(1 + 2 + 4);
    expect(plan.ranges[0]).toEqual({ from: 0, to: 2 });
    expect(plan.ranges.at(-1)!.to).toBe(100);
    for (let index = 1; index < plan.ranges.length; index++) expect(plan.ranges[index].from).toBe(plan.ranges[index - 1].to);
    expect(plan.fragments.filter(fragment => fragment.key.startsWith("end"))).toHaveLength(4);
  });
});

describe("reference plan repair", () => {
  it("repairs many refused fragments in batches side by side, each with its own fragments only", async () => {
    const refused = Array.from({ length: 13 }, (_, index) => ({ fragment: { key: `passage_${index}`, blocks: Array.from({ length: 20 }, (_, ref) => ({ ref: `s${index * 20 + ref}` })) }, error: "原因" }));
    vi.mocked(runImportAgent).mockReset().mockImplementation(async (_credentials, prompt) => {
      const keys = [...String(prompt).matchAll(/"key":"(passage_\d+)"/g)].map(match => match[1]);
      return JSON.stringify({ fragments: keys.map(key => ({ key, blocks: [{ ref: "s0" }] })) });
    });
    const { fragments } = await repairReferenceFragments({ entries: paper(260), source: "原文", sourceName: "完形专项", systemPrompt: "", accepted: [], refused, missing: [],
      credentials: { baseUrl: "", model: "m", apiKey: "k" }, signal: new AbortController().signal, outputs: [] });
    expect(vi.mocked(runImportAgent).mock.calls.length).toBe(3);
    expect(fragments.map(fragment => fragment.key).sort()).toEqual(refused.map(item => item.fragment.key).sort());
  });

  it("leaves room in a repair's reply for the saved fragments it may write again whole", async () => {
    // A small refused fragment beside a saved section of 80 paragraphs that holds the line it repeats.
    const section = Array.from({ length: 80 }, (_, ref) => ({ ref: `s${ref + 2}` }));
    const owners = new Map(section.map(item => [item.ref, { key: "section3", number: "20" }]));
    vi.mocked(runImportAgent).mockReset().mockResolvedValue(JSON.stringify({ fragments: [] }));
    await repairReferenceFragments({ entries: paper(100), source: "原文", sourceName: "数学卷", systemPrompt: "", accepted: ["section3"], owners, current: key => key === "section3" ? section : undefined,
      refused: [{ fragment: { key: "answers", blocks: [{ ref: "s2", as: "heading" }, { ref: "s0" }] }, error: "段落 s2 被重复引用（已在片段 section3 中），每个ref只能使用一次。" }], missing: ["s1"],
      credentials: { baseUrl: "", model: "m", apiKey: "k" }, signal: new AbortController().signal, outputs: [] });
    const [credentials, prompt] = vi.mocked(runImportAgent).mock.calls[0];
    expect(String(prompt)).toContain("其中 section3 可以用原来的 key 输出改好的完整片段");
    expect((credentials as { maxOutputTokens: number }).maxOutputTokens).toBeGreaterThanOrEqual(80 * 60);
  });

  it("gives a refused fragment's paragraphs to its own batch only, not again as paragraphs left out", async () => {
    const refused = Array.from({ length: 2 }, (_, index) => ({ fragment: { key: `answers_${index}`, blocks: Array.from({ length: 90 }, (_, ref) => ({ ref: `s${index * 90 + ref}` })) }, error: "原因" }));
    const missing = [...Array.from({ length: 180 }, (_, index) => `s${index}`), "s200"];
    vi.mocked(runImportAgent).mockReset().mockResolvedValue(JSON.stringify({ fragments: [] }));
    await repairReferenceFragments({ entries: paper(260), source: "原文", sourceName: "数学卷", systemPrompt: "", accepted: [], refused, missing,
      credentials: { baseUrl: "", model: "m", apiKey: "k" }, signal: new AbortController().signal, outputs: [] });
    const prompts = vi.mocked(runImportAgent).mock.calls.map(call => String(call[1]));
    // Each paragraph is in one request: the fragment it was refused in, or the list of what is left out.
    expect(prompts.flatMap(prompt => [...prompt.matchAll(/^- (s\d+)/gm)].map(match => match[1]))).toEqual(["s200"]);
    for (const ref of ["s5", "s95"]) expect(prompts.filter(prompt => prompt.includes(`"${ref}"`))).toHaveLength(1);
  });
});
