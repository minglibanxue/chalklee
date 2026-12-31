import { chalkLeeQuestionNumberName } from "@chalklee/format";
import { assistantPickedLabel, assistantQuestionLabel, assistantSelectionText, type AssistantUiContext } from "./assistant";

/** What the teacher has in front of them, one line each: with a message for ChalkLee AI, on request for an external agent. */
export function assistantContextLines(context: AssistantUiContext, relative: (file: string, directory?: boolean) => string, images = 0, firstImage = 1): string[] {
  const lines: string[] = [];
  const library = context.place === "library" ? context.questionLibrary : null;
  if (context.place === "library") {
    lines.push("老师正在看题库（中间是题目列表，不是试卷）");
    if (library) lines.push(`题库条件：${library.conditions.length ? library.conditions.join("；") : "全部题目"}${library.total != null ? `，共 ${library.total} 题` : ""}`);
    if (library?.selected) lines.push(`题库中选中：${chalkLeeQuestionNumberName(String(library.selected.number))}，《${library.selected.document}》${relative(library.selected.path)}，id ${library.selected.questionId}`);
  }
  if (context.activeDocument) {
    const sample = context.activeDocument.template;
    if (sample) {
      const target = sample.isNew
        ? "新建模板（尚未保存，调整完成后由老师点“存为我的模板”保存）"
        : `模板“${sample.name}”${sample.builtIn ? "（内置模板副本，修改后由老师点“存为我的模板”保存）" : "（我的模板，修改后由老师点“保存模板”保存）"}`;
      lines.push(`正在${sample.isNew ? "" : "编辑"}${target}，路径 ${context.activeDocument.path}。纸上是用来查看各类元素效果的示例文档，不要修改示例文字或增删内容，只用 document_style_read / document_style_update 调整样式（设计 CSS、框样式、题号、答案解析、页眉页脚、正文、纸张等），完成后可用 document_preview 查看效果；不要用 saveLayoutAs 代老师保存。`);
    } else {
      lines.push(`当前文档：${relative(context.activeDocument.path)}（${context.activeDocument.kind.toUpperCase()}${context.activeDocument.dirty ? "，有未保存修改" : ""}）`);
    }
  } else if (context.place !== "library") lines.push("当前没有打开文档");
  if (context.selectedQuestion) lines.push(`选中题目：${context.selectedQuestion.label ? `${assistantQuestionLabel(context.selectedQuestion.label)}，` : ""}id ${context.selectedQuestion.id}`);
  const place = context.selection && assistantSelectionText(context.selection);
  if (place) lines.push(`${context.selection!.range ? "选中内容" : "光标位置"}：${place}`);
  const frames = context.sourceFrames ?? [];
  const replacing = (frame: (typeof frames)[number]) => {
    const replaced = frame.replace.map(part => `${part.label || "内容"}（id ${part.id}）`).join("、");
    return replaced ? `要替换的旧内容：${replaced}` : "文档里没有框里的内容，没有要替换的旧内容";
  };
  // A place framed on the document alone is put right against the original, where the conversion says it is printed.
  const fixing = (frame: (typeof frames)[number], picture: string) => {
    const pages = frame.pages?.length ? `原稿第 ${frame.pages.join("、")} 页` : "原稿";
    const what = frame.replace.length ? `要改的内容：${frame.replace.map(part => `${part.label || "内容"}（id ${part.id}）`).join("、")}` : `框出的地方文档里没有内容，在${frame.place ?? "那里"}补上漏掉的`;
    return `文档上框出的地方${picture ? `（${picture}${/\d$/.test(picture) ? " " : ""}是它在文档里的样子）` : ""}，${what}，对照${pages}改正`;
  };
  // A place on pages the conversion kept no places for: what it is of is found in the document by what it says.
  const finding = (frame: (typeof frames)[number]) => {
    const pages = frame.pages?.length ? `原稿第 ${frame.pages.join("、")} 页` : "原稿";
    return `文档里这一处的位置没有记录，没有放截图：按${frame.where ? `原稿${frame.where}` : pages}和图片内容找到文档里对应的内容照图改正，没有的按原稿顺序补上`;
  };
  const pictureOf = (index: number) => index < images ? `图片 ${firstImage + index}` : "";
  if (frames.length === 1) {
    const [frame] = frames;
    lines.push(frame.fix ? `文档框选：${fixing(frame, pictureOf(0) && "附带的图片")}`
      : frame.find ? `原稿框选：框里的原稿是附带的图片${images ? ` ${firstImage}` : ""}；${finding(frame)}`
        : `原稿框选：框里的原稿是附带的图片${images ? ` ${firstImage}` : ""}，卷面上放着它的截图（图片 id ${frame.screenshot}），识别结果放在截图的位置；${replacing(frame)}`);
  } else if (frames.length) {
    const mixed = frames.some(frame => frame.fix || frame.find);
    lines.push(mixed ? `框选：框了 ${frames.length} 处，每处一张附带的图片，读一次文档后逐处照做，各处互不相混：`
      : `原稿框选：框了 ${frames.length} 处原稿，每处是一张附带的图片，卷面上各放着它的截图，各处的识别结果放在各自截图的位置，逐处照做：`);
    frames.forEach((frame, index) => lines.push(`- 第 ${index + 1} 处：${frame.fix ? fixing(frame, pictureOf(index))
      : `${mixed ? "原稿框选，" : ""}${pictureOf(index) ? `${pictureOf(index)}，` : ""}${frame.find ? finding(frame) : `截图 id ${frame.screenshot}，${replacing(frame)}`}`}`));
  }
  const others = context.openDocuments.filter(item => item.path !== context.activeDocument?.path);
  if (others.length) lines.push(`${context.activeDocument ? "其他已打开" : "已打开"}：${others.slice(0, 8).map(item => relative(item.path)).join("、")}`);
  const picked = context.pickedQuestions ?? [];
  if (picked.length) {
    const total = Math.max(picked.length, context.pickedTotal ?? 0);
    const hasKnowledge = picked.some(item => item.kind === "knowledge");
    const hasQuestions = picked.some(item => item.kind !== "knowledge");
    if (hasKnowledge && !hasQuestions) {
      lines.push(`已选知识：共 ${total} 条（老师勾选的，“这些知识”“选中的知识”指它们）${total > picked.length ? `，下面列出前 ${picked.length} 条` : ""}`);
    } else if (hasKnowledge) {
      lines.push(`已选内容：共 ${total} 项（老师勾选的，“这些”“选中的”指它们）${total > picked.length ? `，下面列出前 ${picked.length} 项` : ""}`);
    } else {
      lines.push(`已选题目：共 ${total} 道（老师勾选的，“这些题”“选中的题”指它们）${total > picked.length ? `，下面列出前 ${picked.length} 道` : ""}`);
    }
    for (const item of picked) {
      lines.push(item.kind === "knowledge"
        ? `- 《${item.document}》知识“${item.label || "未命名"}”，${relative(item.path)}，knowledgeId ${item.questionId}`
        : `- 《${item.document}》${assistantPickedLabel(item.label)}，${relative(item.path)}，id ${item.questionId}`);
    }
  }
  for (const file of context.attachedFiles ?? []) {
    lines.push(`${file.skill ? "指定技能" : file.kind === "directory" ? "附带文件夹" : "附带文件"}：${relative(file.path, file.kind === "directory")}`);
  }
  if (images) lines.push(`附带图片：${images} 张（${Array.from({ length: images }, (_, index) => `图片 ${firstImage + index}`).join("、")}，随消息发送，不在工作区中；插入试卷时 attachment 用这个编号）`);
  if (context.basketCount) lines.push(`选题篮：${context.basketCount} 题`);
  return lines;
}
