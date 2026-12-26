import type { ImageContent } from "@earendil-works/pi-ai";
import { Type } from "typebox";
import { TikzError } from "@chalklee/tikz";
import type { FigureAgentItem, FigureAgentLook, FigureAgentRequest, FigureStyled } from "../../../shared/redraw/figureAgent";
import { FIGURE_SAID_MAX_LENGTH, FIGURE_STYLE_RANGE } from "../../../shared/redraw/figureRedraw";
import { FIGURE_GRAMMAR, FIGURE_RULES, explainFigureError, figureFindings, figureFromSource, figureWidthCm } from "../../redraw/figureRedraw";
import { ASSISTANT, BOTH, defineTool, documentRef, output, PathParam, relative, requireApp, strict, type ToolHost } from "./toolKit";

const absolute = async (host: ToolHost, candidate: string) => (await host.documents.info(candidate)).path;
const picture = (dataUrl: string): ImageContent => ({ type: "image", data: dataUrl.slice(dataUrl.indexOf(",") + 1), mimeType: "image/png" });

/** The teacher's 重画要求. They only add to a drawing, so one is still made where the settings cannot be read. */
const requirements = async () => (await import("../../settings/ai")).redrawRequirements().catch(() => "");

/** Through the window, so it is the teacher's own drawings, requests and undo that are worked with. */
async function ask<T>(host: ToolHost, file: string, request: FigureAgentRequest): Promise<T> {
  if (!file.toLowerCase().endsWith(".chalklee")) throw new Error("只能重画 ChalkLee 文档里的题图。");
  return requireApp(host).ui<T>({ action: "figures", path: file, request });
}

const STATUS = "none 未重画、waiting 排队中、running 正在重画、review 待核对（已画好，文档里仍是原图）、used 已采用、original 老师保留了原图、failed 没画成";

/** What goes back about a picture: its state in words, and what it looks like. */
function shown({ original, drawing, ...look }: FigureAgentLook) {
  const { assetId: _assetId, earlier, ...item } = look;
  return {
    value: {
      ...item, widthCm: figureWidthCm(look.widthPt), ...(earlier.length ? { earlier } : {}),
      ...(drawing ? { tikz: drawing.redraw.tikz, used: drawing.used, problems: figureFindings(drawing.redraw, look.size) } : {}),
      images: ["原图", ...(drawing ? ["当前重画图", ...(drawing.difference ? ["差异图（按画出内容的范围对齐：红色只在原图上，蓝色只在重画图上，灰色两边都有；位置、字体略有不同也会变色）"] : [])] : [])]
    },
    images: [original, ...(drawing ? [drawing.current, ...(drawing.difference ? [drawing.difference] : [])] : [])].map(picture)
  };
}

export const FIGURE_TOOLS = [
  defineTool({
    name: "figure_redraw", label: "重画题图", surfaces: BOTH, kind: "write",
    description: `把 ChalkLee 文档里模糊的题图照原样重画成清晰的矢量图，由你看图写 TikZ，ChalkLee 出图。只传 path：列出题图、状态（${STATUS}）和所在题目的开头。加 imageId：返回原图，已有重画图时还返回源码、重画图、差异图、程序查到的问题和老师提过的要求，并附 TikZ 的写法（rules、grammar）；有 requirements 时，那是老师对所有重画图的要求，与 rules 不一致时以它为准，没提到的仍照原样。再加 tikz（完整的 tikzpicture 环境）：出图并检查，有错时说明在第几行；成功后返回重画图和差异图，对照原图逐处核对，有漏画、多画、画错就改好再提交，直到一致（一般不超过 3 次）。画不准的图（照片、写实插图、只能靠描摹的图）不要提交，告诉老师这张图不容易画准，原图保留。新画的图放到“待核对”，文档里仍是原图，由老师在 ChalkLee 中核对后采用；改已采用的图会直接更新，可在图片旁的面板撤销，这时用 said 写老师的原话，只改老师说到的地方。decision 只在老师明确说采用或保留原图时使用。老师要求文档里所有重画图的线条或文字统一调整时（如“线都粗一点，字大一点”），不要逐张改 TikZ，只传 path、style 和 said：style 的 lines、text 是相对现在的倍数（粗一点或大一点约 1.2，细一点或小一点约 0.85），程序统一调整，整批可以撤销，返回调整了几张（changed）、没有变化的（unchanged）、文字会更挤而没有放大字的（crowded）和正在重画而跳过的（busy）。requirements 对线条粗细或文字大小有要求时，每次提交新画的 tikz 都带上 style，倍数相对平常，整体改 TikZ 里的线宽和字号没有用。会在界面打开该文档。`,
    parameters: Type.Object({
      path: PathParam,
      imageId: Type.Optional(Type.String({ minLength: 1, maxLength: 200, description: "题图的 imageId，来自只传 path 时的列表" })),
      tikz: Type.Optional(Type.String({ minLength: 1, maxLength: 100_000, description: "完整的 \\begin{tikzpicture}…\\end{tikzpicture}" })),
      said: Type.Optional(Type.String({ minLength: 1, maxLength: FIGURE_SAID_MAX_LENGTH, description: "修改已有重画图或统一调整时，老师的要求原话" })),
      style: Type.Optional(Type.Object({
        lines: Type.Optional(Type.Number({ minimum: FIGURE_STYLE_RANGE[0], maximum: FIGURE_STYLE_RANGE[1], description: "线条粗细的倍数" })),
        text: Type.Optional(Type.Number({ minimum: FIGURE_STYLE_RANGE[0], maximum: FIGURE_STYLE_RANGE[1], description: "文字大小的倍数" }))
      }, strict)),
      decision: Type.Optional(Type.Union([Type.Literal("use"), Type.Literal("original")], { description: "use 采用待核对的重画图，original 保留原图" }))
    }, strict),
    execute: async ({ path: candidate, imageId, tikz, said, decision, style }, host, signal) => {
      const file = await absolute(host, candidate), where = { path: relative(host.root, file) }, details = { documents: [documentRef(file)] };
      if (style && (tikz === undefined || said !== undefined)) {
        const { lines = 1, text = 1 } = style;
        if (imageId || tikz !== undefined || decision) throw new Error("style 调整文档里所有的重画图时，只和 path、said 一起使用；提交新画的图时，和 imageId、tikz 一起使用，不写 said。");
        if (said === undefined) throw new Error("请用 said 写老师的原话。");
        if (lines === 1 && text === 1) throw new Error("请在 style 中写 lines 或 text 的倍数。");
        return output({ ...where, ...await ask<FigureStyled>(host, file, { operation: "style", lines, text, said }) }, details);
      }
      if (!imageId) {
        if (tikz !== undefined || said !== undefined || decision !== undefined) throw new Error("请同时传入 imageId。");
        return output({ ...where, figures: await ask<FigureAgentItem[]>(host, file, { operation: "list" }) }, details);
      }
      if (decision && (tikz !== undefined || said !== undefined)) throw new Error("decision 不能和 tikz、said 一起使用。");
      if (said !== undefined && tikz === undefined) throw new Error("said 要和 tikz 一起使用。");
      if (decision) return output({ ...where, ...await ask<FigureAgentItem>(host, file, { operation: "decide", imageId, use: decision === "use" }) }, details);
      const look = await ask<FigureAgentLook>(host, file, { operation: "look", imageId });
      signal?.throwIfAborted();
      if (tikz === undefined) {
        const { value, images } = shown(look);
        const wanted = await requirements();
        return output({ ...where, ...value, ...(wanted ? { requirements: wanted } : {}), rules: FIGURE_RULES, grammar: FIGURE_GRAMMAR }, details, images);
      }
      const base = look.drawing?.redraw ?? null;
      let made: ReturnType<typeof figureFromSource>;
      try { made = figureFromSource(tikz, look.size, look.widthPt, said === undefined ? null : base, style); }
      catch (error) { if (error instanceof TikzError) throw new Error(`画不出来，请改正后重新提交完整的 TikZ。${explainFigureError(error)}`); throw error; }
      const result = await ask<FigureAgentLook>(host, file, {
        operation: "keep", imageId, assetId: look.assetId, redraw: made.redraw, before: base?.tikz ?? null, ...(said === undefined ? {} : { said }), changed: made.changed
      });
      const { value, images } = shown(result);
      return output({ ...where, ...value }, details, images);
    }
  }),
  defineTool({
    name: "figure_redraw_start", label: "批量重画题图", surfaces: ASSISTANT, kind: "write",
    description: "用老师设置的重画模型在后台批量重画题图，按老师的重画要求画，会用到模型额度。只在老师要求重画整份文档或多张图时使用；省略 imageIds 时重画还没画过的全部题图，imageIds 来自 figure_redraw 的列表。立即返回，画好的图放到“待核对”，文档里仍是原图，告诉老师画好后在 ChalkLee 中逐张核对。stop:true 停止还没画完的。只重画或修改一张图时用 figure_redraw。",
    parameters: Type.Object({
      path: PathParam,
      imageIds: Type.Optional(Type.Array(Type.String({ minLength: 1, maxLength: 200 }), { minItems: 1, maxItems: 200 })),
      stop: Type.Optional(Type.Boolean())
    }, strict),
    execute: async ({ path: candidate, imageIds, stop }, host) => {
      if (stop && imageIds) throw new Error("停止时会停下全部题图，不用传 imageIds。");
      const file = await absolute(host, candidate);
      const value = await ask<{ total: number; done: number }>(host, file, stop ? { operation: "stop" } : { operation: "start", ...(imageIds ? { imageIds } : {}) });
      return output({ path: relative(host.root, file), ...value }, { documents: [documentRef(file)] });
    }
  })
];
