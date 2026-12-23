import { describe, expect, it, vi } from "vitest";
import { bracesForCounts, DeepSeekPageRecognizer, readBeforeLoop, markdownTable, normalizeDeepSeekOcr, ocrBlockText, plainWideCells } from "./deepseekOcr";
import { OcrError } from "./ocrReference";
import { ocrPageTranscript } from "./ocrTranscript";

const A4 = { width: 1190, height: 1684 };
const block = (type: string, box: number[], text = "") => `<｜ref｜>${type}<｜/ref｜><｜box｜>[[${box.join(",")}]]<｜/box｜> ${text}\n`;

describe("DeepSeek OCR pages", () => {
  it("reads blocks into the same transcript as other OCR models", () => {
    const page = normalizeDeepSeekOcr([
      block("sub_title", [100, 50, 400, 70], "## 一、选择题"),
      block("text", [100, 80, 700, 100], "1. 计算 $\\frac{1}{2}+1$ 的值（）"),
      block("text", [120, 110, 200, 125], "A. 1"),
      block("text", [300, 110, 380, 125], "B. 2"),
      block("image", [500, 140, 700, 260]),
      block("image_caption", [560, 265, 640, 280], "<center>第1题图</center>"),
      block("footer", [300, 950, 700, 965], "第1页 共4页")
    ].join(""), A4);
    expect(page.layouts.map(layout => layout.type)).toEqual(["paragraph_title", "text", "text", "text", "image", "figure_title", "footer"]);
    expect(page.layouts[4].box).toEqual([500, 140, 200, 120]);
    expect(ocrPageTranscript(page).markdown).toBe("## 一、选择题\n\n1. 计算 $\\frac{1}{2}+1$ 的值（）\n\n[[figure_1]]\n\nA. 1  B. 2");
  });

  it("keeps option figures that come back inside the box of their letter", () => {
    const page = normalizeDeepSeekOcr([
      block("text", [100, 80, 700, 96], "2. 下面哪个图形是轴对称图形（）"),
      block("text", [120, 110, 230, 135], "A."),
      block("text", [300, 110, 410, 135], "B."),
      block("text", [480, 116, 490, 128], "C"),
      block("image", [500, 105, 580, 140])
    ].join(""), A4);
    const transcript = ocrPageTranscript(page);
    expect(transcript.markdown).toBe("2. 下面哪个图形是轴对称图形（）\n\nA.  [[figure_1]]\n\nB.  [[figure_2]]\n\nC  [[figure_3]]");
    expect(transcript.figures.map(figure => figure.optionLabel)).toEqual(["A", "B", "C"]);
    const [first] = transcript.figures;
    expect(first.crop![0]).toBeGreaterThan(120);
    expect(first.crop![0] + first.crop![2]).toBe(230);
  });

  it("writes tables as Markdown and blanks outside formulas", () => {
    expect(markdownTable("<table><tr><td rowspan=\"2\">作物</td><td colspan=\"2\">产量</td></tr><tr><td>今年</td><td>去年</td></tr><tr><td>水稻</td><td>3 | 4</td><td>5</td></tr></table>"))
      .toBe("| 作物 | 产量 |  |\n| --- | --- | --- |\n|  | 今年 | 去年 |\n| 水稻 | 3 \\| 4 | 5 |");
    const page = normalizeDeepSeekOcr(block("text", [100, 80, 700, 96], "(1) 加速度 $a = \\_\\_\\_\\_\\_\\_ \\text{m/s}^2$；") + block("table", [100, 100, 500, 160], "<table><tr><td>t/s</td><td>0</td></tr></table>"), A4);
    expect(ocrPageTranscript(page).markdown).toBe("(1) 加速度 $a =$______$\\text{m/s}^2$；\n\n| t/s | 0 |\n| --- | --- |");
    // Comparison signs in a cell's formulas are not tags; a display formula with a blank keeps its other formulas whole.
    expect(markdownTable("<table><tr><td>范围</td><td>$x < 5$ 且 $x > 0$</td><td><b>甲</b>&lt;乙</td></tr></table>"))
      .toBe("| 范围 | $x < 5$ 且 $x > 0$ | 甲<乙 |\n| --- | --- | --- |");
    // Characters written by their numbers, as some services do.
    expect(markdownTable("<table><tr><td>That&#x27;s why</td><td>you&#39;ll&nbsp;&#20013;</td><td>&#xD800;</td></tr></table>"))
      .toBe("| That's why | you'll 中 | &#xD800; |\n| --- | --- | --- |");
    const display = normalizeDeepSeekOcr(block("text", [100, 80, 700, 96], "\\[v = \\_\\_\\_\\_ \\text{m/s}\\] 且 $t = 2$"), A4);
    expect(ocrPageTranscript(display).markdown).toBe("$v =$______$\\text{m/s}$ 且 $t = 2$");
    expect(ocrBlockText("text", "如图 $23 - 1$ 所示，$23 - 1 = 22$")).toBe("如图23-1 所示，$23 - 1 = 22$");
    // A formula whose second sign was left out ends at its blank; one that is whole, or has no blank, is as it was.
    expect(ocrBlockText("text", `(1) $8 \\equiv ${"\\_".repeat(103)}(mod8);`)).toBe("(1) $8 \\equiv$______(mod8);");
    expect(ocrBlockText("text", "(2) $x = 1$，则 $y = \\_\\_\\_ (米)")).toBe("(2) $x = 1$，则 $y =$______(米)");
    for (const kept of ["价格是 $5", "文件名 a\\_\\_b", "得 $\\frac{\\_\\_}{2"]) expect(ocrBlockText("text", kept)).toBe(kept);
  });

  it("keeps charts, and what is of a kind it does not know and has no words, as figures", () => {
    const page = normalizeDeepSeekOcr([
      block("text", [100, 80, 700, 100], "1. 如图所示是一辆汽车的 v-t 图像"), block("chart", [100, 120, 500, 300]), block("chart", [100, 320, 500, 420], "| t | v |"),
      block("seal", [600, 320, 700, 420]), block("footnote", [100, 440, 500, 460], "注：取两位小数"), block("text", [100, 480, 500, 500])
    ].join(""), A4);
    expect(page.layouts.map(({ id, type, box, text }) => [id, type, box, text])).toEqual([["block_1", "text", [100, 80, 600, 20], "1. 如图所示是一辆汽车的 v-t 图像"],
      ["block_2", "image", [100, 120, 400, 180], undefined], ["block_3", "image", [100, 320, 400, 100], undefined], ["block_4", "image", [600, 320, 100, 100], undefined], ["block_5", "text", [100, 440, 400, 20], "注：取两位小数"]]);
    expect(page.imageCandidates.map(({ id }) => id)).toEqual(["block_2", "block_3", "block_4"]);
    expect(ocrPageTranscript(page).figures).toHaveLength(3);
  });
  it("leaves out the frame of a list, whose items it read as blocks of their own", () => {
    const page = normalizeDeepSeekOcr([
      block("text", [97, 77, 872, 96], "7. 化合物 M 是从红树林真菌代谢物中分离得到的一种天然产物，其结构如图所示。"),
      block("text", [131, 103, 400, 121], "下列有关 M 的说法正确的是"),
      block("text", [129, 129, 441, 146], "A. 分子中所有的原子可能共平面"),
      block("text", [129, 156, 463, 173], "B. 1 mol M 最多能消耗 4 mol NaOH"),
      block("text", [129, 182, 520, 200], "C. 既能发生取代反应，又能发生加成反应"),
      block("text", [129, 208, 566, 226], "D. 能形成分子间氢键，但不能形成分子内氢键"),
      block("list", [129, 129, 566, 226]),
      block("image", [592, 104, 842, 216]),
      // A list frame around nothing that was read is still something to look at.
      block("list", [129, 300, 566, 400])
    ].join(""), A4);
    expect(page.imageCandidates.map(({ box }) => box)).toEqual([[592, 104, 250, 112], [129, 300, 437, 100]]);
    const transcript = ocrPageTranscript(page);
    expect(transcript.figures).toHaveLength(2);
    expect(transcript.markdown).toContain("A. 分子中所有的原子可能共平面");
  });
  it("leaves out words that cannot be printed in their place, as a reader's own instructions", () => {
    const own = "You are an assistant that reads pages. ".repeat(60);
    const page = normalizeDeepSeekOcr([block("text", [100, 80, 700, 100], "1. 计算"), block("text", [800, 26, 900, 110], own), block("text", [80, 120, 910, 400], own.slice(0, 1500))].join(""), A4);
    expect(page.layouts.map(layout => [layout.text!.length])).toEqual([[5], [1500]]);
  });
  it("leaves out what a reading that went round in a loop wrote over and over, and keeps what it read before", () => {
    const loop = "(3) 据图分析, 根孢囊霉是影响菊种群数量变化的因素。";
    const page = normalizeDeepSeekOcr([block("text", [69, 12, 498, 116], "(2) 分别栽种 1、3、5、7 株菊苗"), block("image", [525, 12, 937, 251]), block("text", [69, 178, 498, 271], loop),
      ...Array.from({ length: 200 }, () => block("text", [69, 279, 498, 271], loop))].join(""), A4);
    expect(page.layouts.map(layout => layout.text ?? layout.type)).toEqual(["(2) 分别栽种 1、3、5、7 株菊苗", "image"]);
    // The same words in places of their own are printed so.
    expect(normalizeDeepSeekOcr([1, 2, 3, 4].map(at => block("text", [100, at * 100, 300, at * 100 + 20], "A. 对  B. 错")).join(""), A4).layouts).toHaveLength(4);
    expect(() => normalizeDeepSeekOcr(Array.from({ length: 9 }, () => block("text", [0, 0, 51, 58], "-")).join(""), A4)).toThrow("没有识别出");
  });

  it("treats a page without recognized blocks as not recognized", () => {
    expect(() => normalizeDeepSeekOcr("", A4)).toThrow("没有识别出这一页的内容");
    expect(() => normalizeDeepSeekOcr("只有文字", A4)).toThrow("没有返回内容位置");
    expect(() => normalizeDeepSeekOcr(block("text", [300, 80, 300, 96], "没有宽度"), A4)).toThrow("坐标无效");
  });

  it("keeps a page on which a picture was given no width", () => {
    const page = normalizeDeepSeekOcr([block("text", [56, 846, 480, 873], "第2关 练准确率"), block("image", [480, 846, 480, 893]), block("image", [601, 171, 849, 255])].join(""), A4);
    expect(page.layouts.map(layout => layout.text ?? layout.box)).toEqual(["第2关 练准确率", [601, 171, 248, 84]]);
  });

  it("keeps a block whose corners are given in the other order", () => {
    const page = normalizeDeepSeekOcr(block("text", [96, 219, 249, 213], "8.96"), A4);
    expect(page.layouts).toMatchObject([{ box: [96, 213, 153, 6], text: "8.96" }]);
  });
});

describe("DeepSeek OCR requests", () => {
  const png = () => {
    const header = Buffer.alloc(33);
    header.writeUInt32BE(0x89504e47, 0); header.writeUInt32BE(0x0d0a1a0a, 4); header.writeUInt32BE(13, 8);
    header.write("IHDR", 12, "ascii"); header.writeUInt32BE(A4.width, 16); header.writeUInt32BE(A4.height, 20);
    return header.toString("base64");
  };
  const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  const recognized = (text: string, finish = "stop") => reply(200, { object: "ocr.result", page_count: 1, pages: [{ index: 0, text, finish_reason: finish }] });

  it("uploads the page for layout recognition with the DeepSeek key and waits out rate limits", async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(reply(429, { error: { message: "Too many requests" } }))
      .mockResolvedValueOnce(recognized(block("text", [100, 80, 700, 96], "1. 题目")));
    const result = await new DeepSeekPageRecognizer({ apiKey: "sk-test", fetch }).recognize(png(), "page-1.png", new AbortController().signal);
    expect(result.layouts).toHaveLength(1);
    expect(fetch).toHaveBeenCalledTimes(2);
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe("https://api.deepseek.com/v1/tools/ocr");
    expect(init.headers.Authorization).toBe("Bearer sk-test");
    const body = Buffer.from(init.body).toString("latin1");
    expect(body).toContain("name=\"purpose\"\r\n\r\nrich_layout_recognition");
    expect(body).toContain("filename=\"page-1.png\"");
  });

  it("reads the words of a small picture, with their places or without", async () => {
    const words = (text: string) => new DeepSeekPageRecognizer({ apiKey: "sk-test", fetch: vi.fn(async () => recognized(text)) }).readWords(Buffer.from(png(), "base64"), "place.png", new AbortController().signal);
    expect(await words("<｜ref｜>或")).toBe("或");
    expect(await words(block("text", [100, 80, 700, 96], "A. 甲溶液"))).toBe("A. 甲溶液");
    await expect(new DeepSeekPageRecognizer({ apiKey: "sk-test", fetch: vi.fn(async () => recognized("很长", "length")) }).readWords(Buffer.from(png(), "base64"), "place.png", new AbortController().signal)).rejects.toThrow("不完整");
  });

  it("tries a dropped connection again after a wait, and says so when it does not come back or is stopped", async () => {
    const once = vi.fn().mockRejectedValueOnce(new TypeError("fetch failed")).mockResolvedValueOnce(recognized(block("text", [100, 80, 700, 96], "1. 题目")));
    const started = Date.now();
    expect((await new DeepSeekPageRecognizer({ apiKey: "sk-test", fetch: once }).recognize(png(), "page.png", new AbortController().signal)).layouts).toHaveLength(1);
    expect(once).toHaveBeenCalledTimes(2);
    expect(Date.now() - started).toBeGreaterThan(900);
    const stop = new AbortController(), never = vi.fn(async () => { setTimeout(() => stop.abort(new Error("停止转换")), 20); throw new TypeError("fetch failed"); });
    await expect(new DeepSeekPageRecognizer({ apiKey: "sk-test", fetch: never }).recognize(png(), "page.png", stop.signal)).rejects.toThrow();
    expect(never).toHaveBeenCalledTimes(1);
    const gone = vi.fn(async () => { throw new TypeError("fetch failed"); });
    await expect(new DeepSeekPageRecognizer({ apiKey: "sk-test", fetch: gone }).recognize(png(), "page.png", new AbortController().signal)).rejects.toThrow("无法连接 DeepSeek");
    expect(gone).toHaveBeenCalledTimes(3);
  }, 10_000);

  it("keeps what was read of a page before the reading looped and was cut off", async () => {
    const failed = (text: string) => new DeepSeekPageRecognizer({ apiKey: "sk-test", fetch: vi.fn(async () => recognized(text, "length")) }).recognize(png(), "page.png", new AbortController().signal).then(() => undefined, (error: unknown) => error);
    const first = block("text", [100, 80, 700, 96], "1. 题"), loop = Array.from({ length: 50 }, () => block("text", [100, 120, 700, 110], "18. (11分)")).join("");
    expect(readBeforeLoop(await failed(first + loop + "<｜ref｜>text<｜/ref｜><｜box｜>[[100,120,700,110]]<｜/box｜> 18. ("), A4)?.layouts.map(layout => layout.text)).toEqual(["1. 题"]);
    // Cut off with no loop, or never read, it is refused as before.
    expect(readBeforeLoop(await failed(first), A4)).toBeUndefined();
    expect(readBeforeLoop(new OcrError("超时"), A4)).toBeUndefined();
  });

  it("stops using OCR for key and balance problems but only skips the page otherwise", async () => {
    // Each request gets a fresh reply, as a page sent again would.
    const attempt = (response: Response) => new DeepSeekPageRecognizer({ apiKey: "sk-test", fetch: vi.fn(async () => response.clone()) })
      .recognize(png(), "page.png", new AbortController().signal).then(() => undefined, (error: OcrError) => [error.message, error.account]);
    expect(await attempt(reply(401, { error: { message: "Authentication Fails" } }))).toEqual(["DeepSeek API Key 无效，请检查后重新填写。", true]);
    expect(await attempt(reply(402, { error: { message: "Insufficient Balance" } }))).toEqual(["DeepSeek 账户余额不足，请充值后重试。", true]);
    expect(await attempt(reply(200, { error: { message: "recognition failed" } }))).toEqual(["DeepSeek OCR 识别未完成：recognition failed", false]);
    expect(await attempt(recognized(block("text", [100, 80, 700, 96], "1. 题"), "length"))).toEqual(["DeepSeek OCR 的识别结果不完整。", false]);
    expect(await attempt(recognized(""))).toEqual(["OCR 没有识别出这一页的内容。", false]);
  });

  it("asks once more when a page comes back empty", async () => {
    const fetch = vi.fn().mockResolvedValueOnce(recognized("")).mockResolvedValueOnce(recognized(block("text", [100, 80, 700, 96], "1. 题目")));
    const result = await new DeepSeekPageRecognizer({ apiKey: "sk-test", fetch }).recognize(png(), "page.png", new AbortController().signal);
    expect(result.layouts).toHaveLength(1);
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});

describe("formulas as DeepSeek reads them", () => {
  it("writes a brace with its count for the fraction it is read as, and leaves fractions alone", () => {
    expect(bracesForCounts("$$= \\frac{\\text {共5个括号}}{(1 + 9) + (2 + 8) + \\cdots + (5 + 5)}$$")).toBe("$$= \\overbrace{(1 + 9) + (2 + 8) + \\cdots + (5 + 5)}^{\\text {共5个括号}}$$");
    expect(bracesForCounts("$\\frac{99\\cdots9}{\\text{n个9}}$")).toBe("$\\underbrace{99\\cdots9}_{\\text{n个9}}$");
    for (const text of ["$\\frac{\\text{3个}}{\\text{5个}}$", "$\\frac{1}{2}$", "$\\frac{\\text{路程}}{\\text{时间}} = \\cdots$"]) expect(bracesForCounts(text)).toBe(text);
  });

  it("joins an inline formula that goes over the end of a line, and nothing else", () => {
    expect(ocrBlockText("text", "因为 $1 + 2 = 3$，所以\n共有 $(5\n- 4) \\times 2 = 2$ 个")).toBe("因为 $1 + 2 = 3$，所以\n共有 $(5 - 4) \\times 2 = 2$ 个");
    expect(ocrBlockText("display_formula", "$$\n\\begin{align*}\na &= 1 \\\\\n&= 2\n\\end{align*}\n$$")).toBe("$$\\begin{align*} a &= 1 \\\\ &= 2 \\end{align*}$$");
    expect(ocrBlockText("display_formula", "$$= 5 + 4$$ $$= 9$$")).toBe("$$= 5 + 4$$\n$$= 9$$");
    // No formula can hold a cell over several columns: what is in it stays, with its columns read or not.
    expect(plainWideCells("2 + 99 &= 101, \\\\ \\multicolumn{}{\\text{......}} \\\\ 50 + 51 &= 101.")).toBe("2 + 99 &= 101, \\\\ \\text{......} \\\\ 50 + 51 &= 101.");
    expect(plainWideCells("\\multicolumn{2}{c}{\\frac{1}{2}} \\\\ \\multicolumn{3}{|l|}{a}")).toBe("\\frac{1}{2} \\\\ a");
    expect(plainWideCells("\\text{multicolumn} x^{2}")).toBe("\\text{multicolumn} x^{2}");
    expect(ocrBlockText("text", "单价 $5\n共有 $(5\n- 4)$")).toBe("单价 $5\n共有 $(5\n- 4)$");
  });
});

it("puts a space before the numbers of answers read as rows set at their signs", () => {
  expect(ocrBlockText("display_formula", "\\[\\begin{align*} 5 &= 1193 && (6) 7 \\\\ + 2 &= 4527 && 7. \\\\ 199 && 8.96 \\end{align*}\\]"))
    .toBe("$$\\begin{align*} 5 &= 1193 \\quad (6) 7 \\\\ + 2 &= 4527 \\quad 7. \\\\ 199 \\quad 8.96 \\end{align*}$$");
  expect(ocrBlockText("display_formula", "$$\\begin{aligned} a &= b && c \\end{aligned}$$")).toBe("$$\\begin{aligned} a &= b && c \\end{aligned}$$");
});
