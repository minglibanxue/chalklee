import { chalkLeeQuestionNumberName } from "@chalklee/format";
import type { PickedQuestion } from "./questionPicks";

/** Questions held by their cards in the library, on their way to a tag in the tag tree. */
const QUESTION_TAG_DRAG_TYPE = "application/x-chalklee-questions";

export const isQuestionTagDrag = (transfer: DataTransfer) => transfer.types.includes(QUESTION_TAG_DRAG_TYPE);

/** Whether a press here takes hold of the card. Its words stay for selecting and copying, until it is ticked: then all of it does. */
export function holdsQuestionCard(target: Element, picked: boolean) {
  if (target.closest("button, input, textarea, select, a, [contenteditable='true'], [data-chalklee-question-note]")) return false;
  return picked || !target.closest(".question-card-body");
}

/** Takes `questions` along, shown under the pointer as how many they are rather than as a picture of the whole card. */
export function startQuestionTagDrag(transfer: DataTransfer, questions: readonly PickedQuestion[]) {
  // A picture or a run of words the press fell on would go along as well.
  transfer.clearData();
  transfer.effectAllowed = "copy";
  transfer.setData(QUESTION_TAG_DRAG_TYPE, JSON.stringify(questions));
  const [first] = questions, chip = document.createElement("div"), text = document.createElement("span");
  chip.className = "question-tag-drag";
  text.textContent = questions.length > 1 || !first?.label ? `${questions.length} 题` : chalkLeeQuestionNumberName(first.label);
  chip.append(text);
  document.body.append(chip);
  transfer.setDragImage(chip, 0, 0);
  // The browser has its picture of it once this event is over.
  window.setTimeout(() => chip.remove());
}

export function readQuestionTagDrag(transfer: DataTransfer): PickedQuestion[] {
  try { return JSON.parse(transfer.getData(QUESTION_TAG_DRAG_TYPE)) as PickedQuestion[]; }
  catch { return []; }
}
