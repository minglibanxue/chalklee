import { ASSISTANT_SOURCE_FRAME_PLACES, normalizeAssistantSourceFrame, type AssistantSourceFrame } from "./assistant";

/** The places framed beside a document, handed to an AI app outside ChalkLee: each place, the teacher's note on it, and theirs on all. */
export interface SourceFrameHandOff { frames: AssistantSourceFrame[]; notes: string[]; said?: string }

const NOTE_MAX_LENGTH = 2000;

/** IPC input is untrusted: keep only known, bounded fields; null where no place is left. */
export function normalizeSourceFrameHandOff(input: unknown): SourceFrameHandOff | null {
  const value = input && typeof input === "object" ? input as Record<string, unknown> : {};
  const note = (item: unknown) => typeof item === "string" ? item.trim().slice(0, NOTE_MAX_LENGTH) : "";
  const given = Array.isArray(value.frames) ? value.frames.slice(0, ASSISTANT_SOURCE_FRAME_PLACES) : [];
  const notes = Array.isArray(value.notes) ? value.notes : [];
  const kept = given.flatMap((item, index) => {
    const frame = normalizeAssistantSourceFrame(item);
    return frame ? [{ frame, note: note(notes[index]) }] : [];
  });
  if (!kept.length) return null;
  const said = note(value.said);
  return { frames: kept.map(item => item.frame), notes: kept.map(item => item.note), ...(said ? { said } : {}) };
}

const named = (frame: AssistantSourceFrame) => frame.replace.map(part => `${part.label || "内容"}（id ${part.id}）`).join("、");

/** What to do with one place, as the teacher would tell it. */
function placeText(frame: AssistantSourceFrame) {
  const pages = frame.pages?.length ? `原稿第 ${frame.pages.join("、")} 页` : "原稿";
  const printed = frame.where ? `原稿${frame.where}` : pages;
  if (frame.fix) return frame.replace.length ? `文档上框出的${named(frame)}，对照${pages}改正` : `在${frame.place ?? "框出的地方"}补上漏掉的内容，对照${pages}`;
  if (frame.find) return `${printed}，文档里这一处的位置没有记录：找到对应的内容照原稿改正，文档里没有的按原稿顺序补上`;
  return `${printed}，原稿截图已放在文档里（图片 id ${frame.screenshot}）：照原稿识别，${frame.replace.length ? `替换${named(frame)}` : "放在截图的位置"}`;
}

/**
 * Text a teacher pastes into an AI app outside ChalkLee to put right, through ChalkLee MCP, the places they framed on a
 * document's original or on the document itself, as ChalkLee AI would: where each is, what it replaces by id, and the
 * teacher's notes.
 */
export function sourceFrameInstruction(document: string, source: string | null, handOff: SourceFrameHandOff): string {
  const { frames, notes, said } = handOff;
  const against = source ? `对照原稿「./${source}」` : "对照原稿";
  const lines = [`请通过已连接的 ChalkLee MCP，${against}修改 ChalkLee 当前工作区的「./${document}」中我框出的 ${frames.length} 处，改好后我在 ChalkLee 中核对。`];
  if (said) lines.push(said);
  frames.forEach((frame, index) => lines.push(`- 第 ${index + 1} 处：${placeText(frame)}。${notes[index] ? `我的说明：${notes[index]}` : ""}`));
  const shots = frames.some(frame => frame.screenshot) ? "改好后删去放进文档的截图。" : "";
  lines.push(`做法：先读出这几处的旧内容，看原稿对应页；照原稿转录题干、材料、选项、小题、答案和解析，题号照原稿，公式写成可编辑公式，配图从原稿裁取；原稿印着的答案和解析照写，没印的保留。${shots}只改这几处，不解题，看不清的地方告诉我。`);
  return lines.join("\n");
}
