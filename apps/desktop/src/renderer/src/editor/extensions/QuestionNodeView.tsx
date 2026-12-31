import type { Editor } from "@tiptap/core";
import { NodeViewWrapper, type NodeViewProps } from "@tiptap/react";
import { ChalkLeeNodeViewContent } from "../ChalkLeeNodeViewContent";
import { StudentSolutionButton } from "../StudentSolutionPreview";
import { ChalkLeeObjectActions } from "../ChalkLeeObjectActions";
import { chalkLeeMoveQuestionOutOfBoxTransaction } from "./boxNodes";
import { closeHistory } from "@tiptap/pm/history";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { NodeSelection } from "@tiptap/pm/state";
import { Archive, ArchiveRestore, ArchiveX, ArrowDown, ArrowUp, Award, Check, ChevronDown, CircleCheck, Columns2, Copy, CopyPlus, Gauge, GripVertical, Hash, Image as ImageIcon, LayoutGrid, ListEnd, ListOrdered, ListRestart, ListStart, ListCollapse, MessageSquareText, MoreHorizontal, PenLine, Presentation, Replace, Settings2, Shapes, ShoppingBasket, SquareArrowOutUpRight, SquareCheck, Plus, SlidersHorizontal, Tag, TextCursorInput, Trash2, TrendingDown, TrendingUp, Ungroup, X, type LucideIcon, WrapText } from "lucide-react";
import { chalkLeeRunningHole } from "../floatingBarPlacement";
import { observePaperQuestionViewport, whenPaperQuestionNearby } from "../questionStripes";
import { useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { goToQuestionPicture, useQuestionPictures } from "../questionPictures";
import { ChalkLeeImageDisplayContext } from "../imageDisplayUrls";
import { chalkLeeChoiceAnswerLabels } from "../editing";
import { observeActiveQuestion, chalkLeeQuestionRegionTransaction, findChalkLeeQuestionContext, indexedRootQuestion, selectedChalkLeeQuestionContext, type ChalkLeeQuestionContext } from "../editorContext";
import { chalkLeeElementScale, usePaperToolScale } from "../viewport";
import { useChalkLeeQuestionBasket } from "../questionBasket";
import { isPickModifier, pickModifierLabel, useChalkLeeQuestionPicks } from "../../questionBank/questionPicks";
import { useChalkLeeQuestionRemoval } from "../../questionBank/questionRemoval";
import { chalkLeeQuestionReplaceRequest, useChalkLeeQuestionReplace } from "../questionReplace";
import { useChalkLeeQuestionAssistant, type QuestionAssistantAction } from "../questionAssistant";
import { useChalkLeePictureOriginals } from "../PictureOriginal";
import { useChalkLeeQuestionWhiteboard } from "../questionWhiteboard";
import { isFinger } from "../press";
import { chalkLeeNumberHang, chalkLeePressOnQuestionNumber } from "../questionDrag";
import { activeSupplement, addSubquestionTransaction, addSupplementTransaction, canJoinSubquestions, deletesOnlySubquestion, joinableGroupAt, joinSubquestionsTransaction, selectedSupplement, subquestionAction } from "../subquestionEditing";
import { useChalkLeePropertiesToggle } from "../inspectorContext";
import { CHALKLEE_CIRCLED_NUMBER_MAX, CHALKLEE_DIFFICULTIES, CHALKLEE_DIFFICULTY_LABELS, chalkLeeGraphicPicture, chalkLeeNumberingFrame, chalkLeeOwnLookHasNumber, chalkLeeQuestionLabelValue, chalkLeeQuestionNumberName, isChalkLeeNumberedCategory } from "@chalklee/format";
import { chalkLeeCategoryFixedOf, chalkLeeFrameNumberOf } from "../autoNumbers";
import { CHALKLEE_FRAME_CAPTION_OPEN_EVENT, ChalkLeeFrameLabel, chalkLeeFrameLabelWidthStyle } from "../ChalkLeeFrameLabel";
import type { ChalkLeeClassFrame } from "../layoutAppearance";
import { chalkLeeUntitledFrameStyle } from "../questionAppearance";
import { chalkLeeHasManualNumber, clearChalkLeeManualNumbers } from "../clearManualNumbers";
import { chalkLeeNumberRestartOffer, setChalkLeeNumberRestart } from "../restartNumbers";
import { chalkLeeColumnStartOffer, setChalkLeeColumnStart } from "../columnStart";
import { chalkLeeGroupAnswerColumns, chalkLeeQuestionWithSolutions, chalkLeeSolutionForQuestion } from "../groupSolutions";
import { AI_SOLUTION, blockContentKinds } from "../blockContent";
import { chalkLeeConfirmAiSolutionsTransaction } from "../aiSolutions";
import { chalkLeeCanSplitGroupNode, chalkLeeSplitQuestionGroupTransaction } from "../questionMerging";
import { CHALKLEE_QUESTION_NOTE_OPEN_EVENT, ChalkLeeQuestionNote } from "../ChalkLeeQuestionNote";
import { CHALKLEE_QUESTION_ROOM_SHOW_EVENT, chalkLeeAddRoomTransaction, chalkLeeQuestionOffersRoom } from "../questionRoom";
import { chalkLeeFramedRoomMaxPx, chalkLeeFrameRoomPx } from "../questionRoomGeometry";
import { CHALKLEE_FRAMED_ROOM_CLASS, chalkLeeRoomView } from "../questionRoomStyle";
import { AppSelect } from "../../ui/AppSelect";
import type { QuestionTypeRole } from "../../../../shared/questionBank/questionTypes";
import { chalkLeeQuestionTypeMark, chalkLeeQuestionTypeMarkOf } from "../questionTypeMarks";
import { chalkLeeQuestionTypeChoice, type ChalkLeeQuestionTypeChoice } from "../questionTypeChoice";
import { CHALKLEE_OPTION_LAYOUTS, chalkLeeQuestionOptionLayoutOf, chalkLeeQuestionOptionLayoutTransaction } from "../optionLayouts";
import {
  CHALKLEE_SUBQUESTION_LAYOUTS, CHALKLEE_SUBQUESTION_STEMS, chalkLeeSubquestionLayoutOf, chalkLeeSubquestionLayoutTransaction, chalkLeeSubquestionsBesideStem, chalkLeeSubquestionStemTransaction,
  chalkLeeSubquestionFitNote, chalkLeeSubquestionsShownBesideStem
} from "../subquestionColumns";
import type { SubquestionColumns } from "../../../../shared/document/subquestionColumns";
import { ChalkLeeQuestionTags } from "../ChalkLeeQuestionTags";
import { ChalkLeeCitationField } from "../ChalkLeeCitationField";
import { questionRegionFromSource } from "../../../../shared/questionBank/regions";
import { ChalkLeeRegionRow } from "../ChalkLeeRegionRow";
import { ChalkLeeQuestionContextRows } from "../ChalkLeeQuestionContext";
import { chalkLeeQuestionContextTransaction, chalkLeeQuestionTagsTransaction, type ChalkLeeTagChange } from "../tags";
import { chalkLeeNumberKeepingStart } from "../../../../shared/document/numbering";
import { SettingsSwitch } from "../../settings/settingsControls";
import { isQuestionContextTag, questionContextOf, type QuestionContext, type OwnQuestionContext, type QuestionContextValue } from "../../../../shared/questionBank/search";
import { CHALKLEE_REVEAL_QUESTION_REGION_META, chalkLeeContentPreviewParts, chalkLeeTypingInControls, dispatchChalkLeeFreeAuthoringStatus } from "./authoringShared";
import { ChalkLeeContentPreview } from "../ChalkLeeContentPreview";
import { chalkLeeAddOptionTransaction, moveQuestion, questionOutsideGapPosition, selectQuestionOutsideGap, questionMoveAvailability, setQuestionRegion, duplicateQuestion, deleteQuestion, setQuestionOptionLayout, addQuestionOption, moveQuestionOption, deleteQuestionOption, setQuestionChoiceAnswer, chalkLeeChoiceAnswerIsMultiple } from "./questionCommands";

const CLEAR_NUMBERS_KEY = () => window.chalkLee?.platform === "darwin" ? "⌘9" : "Ctrl+9";

function QuestionPictures({ editor, question, images }: { editor: Editor; question: ProseMirrorNode; images: readonly string[] }) {
  const display = useContext(ChalkLeeImageDisplayContext);
  const go = (id: string) => goToQuestionPicture(editor, question.attrs.id, id);
  const label = "查看题框外的图片";
  if (images.length === 1) return <button type="button" className="text chalklee-question-pictures" title={label} aria-label={label}
    onMouseDown={event => event.preventDefault()} onClick={event => { event.stopPropagation(); go(images[0]); }}>
    <ImageIcon size={15} strokeWidth={1.9} aria-hidden="true" />题图
  </button>;
  return <AppSelect className="chalklee-question-pictures" value="" label={label} title={label} menuWidth={140}
    triggerIcon={<><ImageIcon size={15} strokeWidth={1.9} aria-hidden="true" />{images.length} 张题图<ChevronDown size={12} aria-hidden="true" /></>}
    options={images.map((value, i) => ({ value, label: `第 ${i + 1} 张图`, action: true }))}
    renderOptionIcon={({ value }) => {
      const image = question.firstChild?.content.content.find(node => node.attrs.id === value);
      const url = image?.attrs.redraw?.svg ? chalkLeeGraphicPicture(image.attrs.redraw.svg)
        : image && ((image.attrs.svgText && display?.textPicture(image.attrs.assetId, image.attrs.svgText)) ?? display?.getAsset(image.attrs.assetId));
      return url ? <img src={url} alt="" draggable={false} /> : <ImageIcon size={15} />;
    }} onChange={go} />;
}

/** A group whose questions carry their own answers shows them together under it, so it is not offered one of its own. */
const answeredByParts = (group: ProseMirrorNode) => group.type.name === "questionGroup" && group.content.content.some(child => child.type.name === "subQuestionList"
  && child.content.content.some(question => question.content.content.some(region => region.type.name === "questionAnswer")));

export function chalkLeeQuestionStemPresentation(node: ProseMirrorNode) {
  const sourceBlankId = typeof node.attrs.sourceBlankId === "string" ? node.attrs.sourceBlankId : "";
  let ownsSourceBlank = false;
  node.descendants((child) => {
    if (child.type.name === "blank" && child.attrs.id === sourceBlankId) ownsSourceBlank = true;
  });
  const hasOptions = node.content.content.some((child) => child.type.name === "optionGroup" && child.childCount > 0);
  const stem = node.content.content.find((child) => child.type.name === "questionStem");
  const stemEmpty = !stem?.textContent.trim()
    && !stem?.content.content.some((child) => child.type.name !== "paragraph" || child.childCount > 0);
  const hasSourceBlank = Boolean(sourceBlankId);
  return {
    sourceBlankId,
    hasSourceBlank,
    ownsSourceBlank,
    hasOptions,
    stemEmpty,
    linkedPlaceholder: hasSourceBlank && stemEmpty && !hasOptions
  };
}

/** The question whose subquestions can be arranged from the one at `position`: itself, or the group it is in. */
function arrangedQuestionAt(editor: Editor, position: number, node: ProseMirrorNode) {
  const $position = editor.state.doc.resolve(position);
  const group = $position.depth > 1 && $position.parent.type.name === "subQuestionList" ? $position.node(-1) : null;
  const question = group ?? node, layout = chalkLeeSubquestionLayoutOf(question);
  if (!layout) return null;
  const list = layout === 1 ? null
    : editor.view.dom.querySelector<HTMLElement>(`[data-chalklee-subquestions][data-node-id="${CSS.escape(String(question.children.find(child => child.type.name === "subQuestionList")?.attrs.id))}"]`);
  return {
    id: String(question.attrs.id), layout, fit: list?.dataset.subRowsOverflow ? 1 : Number(list?.dataset.subFit) || layout,
    besideStem: chalkLeeSubquestionsBesideStem(question), shownBesideStem: Boolean(list && chalkLeeSubquestionsShownBesideStem(list))
  };
}

function arrangeSubquestions(editor: Editor, id: string, change: { columns: SubquestionColumns } | { besideStem: boolean }) {
  if (editor.isDestroyed) return;
  const context = findChalkLeeQuestionContext(editor.state.doc, id);
  const transaction = context && ("columns" in change ? chalkLeeSubquestionLayoutTransaction(editor.state, context.position, change.columns)
    : chalkLeeSubquestionStemTransaction(editor.state, context.position, change.besideStem));
  if (!transaction) return;
  editor.view.dispatch(closeHistory(transaction));
  editor.view.dispatch(closeHistory(editor.state.tr));
}

const joinPartsTitle = "将这道题的所有小题合回题干，保留编号、答案和解析";

function joinSubquestions(editor: Editor, position: number) {
  if (editor.isDestroyed || !editor.isEditable) return;
  const tr = joinSubquestionsTransaction(editor.state, position);
  if (!tr) return;
  editor.view.dispatch(tr);
  editor.view.dispatch(closeHistory(editor.state.tr));
  editor.view.focus();
}

/** Lays out the options of one question, or those of all the subquestions of a group, as one undoable step. */
function arrangeOptions(editor: Editor, position: number, layout: string) {
  if (editor.isDestroyed) return;
  const transaction = chalkLeeQuestionOptionLayoutTransaction(editor.state, position, layout);
  if (!transaction) return;
  editor.view.dispatch(closeHistory(transaction));
  editor.view.dispatch(closeHistory(editor.state.tr));
}

/** Two rows of an arrangement, a block for each subquestion or option in it, by their widths. */
function ArrangementIcon({ rows }: { rows: readonly (readonly number[])[] }) {
  return <svg width={14} height={14} viewBox="0 0 14 14" fill="currentColor" aria-hidden="true">
    {rows.flatMap((widths, row) => widths.map((width, index) => <rect key={`${row}-${index}`} x={widths.slice(0, index).reduce((x, before) => x + before + 2, 0)} y={row ? 8 : 1.5} width={width} height={4.5} rx={1} />))}
  </svg>;
}

const columnsRow = (columns: number) => Array.from({ length: columns }, () => (14 - 2 * (columns - 1)) / columns);
const columnsRows = (columns: number) => [columnsRow(columns), columnsRow(columns)];
/** 自动 sets as many to a row as fit; 行内 runs them on by their own widths. */
const OPTION_LAYOUT_ROWS: Record<typeof CHALKLEE_OPTION_LAYOUTS[number]["value"], number[][]> = {
  auto: [columnsRow(4), columnsRow(2)], inline: [[3, 5, 2], [6, 3]], "one-column": columnsRows(1), "two-column": columnsRows(2), "four-column": columnsRows(4)
};

/** A subquestion, which the library lists with its group. */
function isNestedQuestion(editor: Editor, position: number) {
  const resolved = editor.state.doc.resolve(position);
  for (let depth = resolved.depth; depth > 0; depth--) {
    const type = resolved.node(depth).type.name;
    if (type === "question" || type === "questionGroup") return true;
  }
  return false;
}

/**
 * Whether a subquestion means something by itself, so it can go into the basket alone with its group's material,
 * as each of 1. 选一选's (1)(2)(3) does; one answered in a blank of the material or sharing the group's options does
 * not (see groupPart).
 */
function subquestionStandsAloneAt(editor: Editor, position: number, node: ProseMirrorNode) {
  const resolved = editor.state.doc.resolve(position);
  for (let depth = resolved.depth; depth > 0; depth--) {
    const ancestor = resolved.node(depth);
    if (ancestor.type.name === "question") return false;
    if (ancestor.type.name !== "questionGroup") continue;
    let sharesOptions = false;
    ancestor.forEach(child => { if (child.type.name === "optionGroup" && child.childCount) sharesOptions = true; });
    return !sharesOptions && !(typeof node.attrs.sourceBlankId === "string" && node.attrs.sourceBlankId);
  }
  return false;
}

export function QuestionNodeView({ editor, node: publishedNode, getPos, selected, decorations }: NodeViewProps) {
  const { basket, inBasket } = useChalkLeeQuestionBasket(String(publishedNode.attrs.id));
  const picks = useChalkLeeQuestionPicks();
  const removal = useChalkLeeQuestionRemoval();
  const { replace, replaceTarget } = useChalkLeeQuestionReplace(String(publishedNode.attrs.id));
  const askAssistant = useChalkLeeQuestionAssistant();
  const openWhiteboard = useChalkLeeQuestionWhiteboard();
  const originals = useChalkLeePictureOriginals();
  const original = originals?.of(String(publishedNode.attrs.id));
  const root = indexedRootQuestion(editor.state.doc, publishedNode);
  const resolvedPosition = root?.position ?? (typeof getPos === "function" ? getPos() : undefined);
  const foundNode = root?.node ?? (typeof resolvedPosition === "number" && resolvedPosition < editor.state.doc.content.size ? editor.state.doc.nodeAt(resolvedPosition) : null);
  const liveNode = foundNode?.type === publishedNode.type && foundNode.attrs.id === publishedNode.attrs.id ? foundNode : null;
  // A question an edit has just taken out may render once more before it goes, as when what it shows of the window
  // changes along with the edit: it has no place in the paper any more.
  const position = typeof resolvedPosition === "number" && liveNode ? resolvedPosition : false;
  // Plain text changes do not rebuild the React wrapper. Always resolve
  // actions against the current model rather than a previously rendered size
  // or position, particularly after a question above this one was edited.
  const currentPosition = () => {
    const value = getPos();
    return typeof value === "number" && editor.state.doc.nodeAt(value)?.attrs.id === publishedNode.attrs.id ? value : null;
  };
  const withPosition = (action: (position: number) => void) => {
    const value = currentPosition();
    if (value !== null) action(value);
  };
  const selectWholeQuestion = () => {
    const at = currentPosition();
    if (at === null) return false;
    const current = editor.state.selection;
    if (!(current instanceof NodeSelection && current.from === at)) {
      editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, at)));
    }
    return true;
  };
  const node = liveNode ?? publishedNode;
  const wholeQuestion = !!root || position !== false && !isNestedQuestion(editor, position);
  const takenAlone = !wholeQuestion && position !== false && Boolean(basket) && subquestionStandsAloneAt(editor, position, node);
  const basketAvailable = Boolean(basket) && (wholeQuestion || takenAlone);
  const [basketBusy, setBasketBusy] = useState(false);
  const [labelWidth, setLabelWidth] = useState<number | null>(null);
  // Whole questions and groups can be ticked, like basket entries; once anything is ticked every one shows its box.
  const pickable = Boolean(picks) && wholeQuestion;
  const picked = pickable && picks!.has(String(node.attrs.id));
  const picking = pickable && picks!.picking;
  // Whole questions and groups go out of the library and back, as the library lists them.
  const removable = Boolean(removal) && wholeQuestion;
  const removedFromLibrary = removable && removal!.has(String(node.attrs.id));
  // A whole question or group can be replaced by one from the library; a subquestion goes with its group.
  const replaceable = Boolean(replace) && wholeQuestion;
  const toggleBasket = () => {
    if (!basket || basketBusy) return;
    setBasketBusy(true);
    void basket.toggle(String(node.attrs.id)).finally(() => setBasketBusy(false));
  };
  // With a gap-enabled document, two isolating siblings always admit a gap cursor.
  // Unusual boundaries and actual clicks use the editor's full validity check.
  const hasOutsideGap = root?.betweenIsolatingBlocks && editor.state.doc.type.spec.allowGapCursor === true
    || position !== false && questionOutsideGapPosition(editor, position, node.nodeSize) !== null;
  const isGroup = node.type.name === "questionGroup";
  // The question a numbered box names has its name in the box's title (例1) and no number before the stem. A question
  // of a class with a frame is numbered before its stem as any other: the frame's title is the question's own (小标题).
  const frameNumber = chalkLeeFrameNumberOf(decorations);
  const classFrame = node.attrs.runtimeClassFrame as ChalkLeeClassFrame | null;
  const frame = classFrame ? { ...classFrame.frame, label: frameNumber?.title ? frameNumber.label ?? "" : "" } : null;
  // The number is printed before the stem: the frame has a title only where the question has one of its own.
  const untitled = Boolean(frame) && !frame!.label.trim() && !(frameNumber?.title && frameNumber.number) && !(typeof node.attrs.title === "string" && node.attrs.title.trim()) && frame!.labelPosition !== "left";
  const typeMark = chalkLeeQuestionTypeMarkOf(decorations);
  const numberMode = frameNumber ? "none" : questionNumberMode(node.attrs.number, node.type.name === "questionGroup");
  const questionLabel = frameNumber ? frameNumber.name : formatQuestionLabel(node.attrs.number, isGroup);
  const fixedNumber = numberMode === "fixed" && node.attrs.number && typeof node.attrs.number === "object"
    ? String((node.attrs.number as { label?: unknown }).label ?? "")
    : "";
  const {
    hasSourceBlank,
    ownsSourceBlank,
    stemEmpty,
    linkedPlaceholder
  } = chalkLeeQuestionStemPresentation(node);
  // A teacher's own number, typed as "3", "(3)" or "③", is written in the paper's style; "例1" as it is. On a question
  // of a class numbered apart, as its class writes its numbers (例3).
  const fixedValue = numberMode === "fixed" ? chalkLeeQuestionLabelValue(fixedNumber) : null;
  const categoryFixed = numberMode === "fixed" ? chalkLeeCategoryFixedOf(decorations) : undefined;
  const numberStyle = numberMode !== "fixed" ? {}
    : categoryFixed ? { "--chalklee-number-text": JSON.stringify(categoryFixed.text), "--chalklee-badge-split": categoryFixed.split,
      "--chalklee-number-own-words": JSON.stringify(categoryFixed.words), "--chalklee-number-own-rest": JSON.stringify(categoryFixed.rest) }
    : fixedValue !== null ? { "--chalklee-number-value": String(fixedValue) }
      : { "--chalklee-number-text": JSON.stringify(fixedNumber.trim()), "--chalklee-number-own-words": '""', "--chalklee-number-own-rest": JSON.stringify(fixedNumber.trim()) };
  const openingBlock = node.firstChild?.firstChild;
  // A table has no paragraph to carry the group number. Keep it in the head,
  // even if the table is followed by text or its first cell begins with a number.
  const opensWithTable = openingBlock?.type.name === "table";
  const firstWords = isGroup && fixedNumber && !opensWithTable ? openingBlock?.textContent.trimStart() : null;
  const materialHasNumber = firstWords && [".", "．", "、"].some(mark => firstWords.startsWith(`${fixedNumber}${mark}`));
  const [actionsOpen, setActionsOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [arrangeOpen, setArrangeOpen] = useState<"subquestions" | "options" | null>(null);
  const [editing, setEditing] = useState(false);
  const outsideImages = useQuestionPictures(node.attrs.id, editing);
  const inCard = Boolean(editor.view.dom.closest(".question-card-paper"));
  const showsHeadNumber = (numberMode === "auto" || numberMode === "fixed") && !ownsSourceBlank
    && (!isGroup || opensWithTable);
  // The bar shows only on the question being worked on, which alone needs to know where it can move.
  const barShown = editing || selected || actionsOpen || addOpen || arrangeOpen !== null || replaceTarget;
  const deletesPart = barShown && !wholeQuestion && position !== false && deletesOnlySubquestion(editor.state.doc.resolve(position));
  const removeQuestion = (archived = false) => withPosition(value => {
    const doc = editor.state.doc;
    deleteQuestion(editor, value);
    if (editor.state.doc === doc) return;
    if (deletesPart) dispatchChalkLeeFreeAuthoringStatus(editor.view, "part-deleted", "小题");
    else dispatchChalkLeeFreeAuthoringStatus(editor.view, "question-deleted", undefined,
      !archived && wholeQuestion ? { doc, questionId: String(node.attrs.id) } : undefined);
  });
  const moveAvailability = !barShown || position === false
    ? null
    : questionMoveAvailability(editor, position);
  const properties = useChalkLeePropertiesToggle();
  // The icon tools come first, the basket leading: it is the one used most, and it keeps its place whether replace shows or not.
  const leadingTools = replaceable || (basketAvailable && !picks?.picking) || properties.propertiesAvailable !== false || Boolean(original);
  // A question on the page itself can go into a box; one in a box can come out. Subquestions stay in their group.
  const inBox = actionsOpen && position !== false && editor.state.doc.resolve(position).parent.type.name === "box";
  // A whole question numbered by hand, or with parts that are, can go back to numbers of its place or kind.
  const manuallyNumbered = actionsOpen && editor.isEditable && wholeQuestion && !frameNumber && chalkLeeHasManualNumber(node);
  // A section of the paper can be numbered from 1 again, at its first question.
  const restartOffer = actionsOpen && editor.isEditable && wholeQuestion && position !== false ? chalkLeeNumberRestartOffer(editor.state.doc, position) : null;
  // On a page in columns it can start in the next, whatever is written before it.
  const columnOffer = actionsOpen && editor.isEditable && wholeQuestion && position !== false ? chalkLeeColumnStartOffer(editor.view, position) : null;
  // Questions on shared material, put together as one, can be taken apart again; a question in parts cannot.
  const canJoin = actionsOpen && editor.isEditable && position !== false && joinableGroupAt(editor.state.doc, position);
  const canSplit = actionsOpen && isGroup && editor.isEditable && chalkLeeCanSplitGroupNode(node);

  const [deletePreview, setDeletePreview] = useState(false);
  const controlsRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const barSyncRef = useRef<(() => void) | null>(null);
  usePaperToolScale(editor, controlsRef, barShown);
  useEffect(() => {
    const wrapper = controlsRef.current?.parentElement?.parentElement;
    if (wrapper) return observePaperQuestionViewport(editor, wrapper, getPos);
  }, [editor, getPos]);
  useEffect(() => observeActiveQuestion(editor.view.dom, String(node.attrs.id), setEditing), [editor, node.attrs.id]);
  // A number the document's CSS has out in the page margin: what is drawn around the question reaches out to it.
  const [numberHang, setNumberHang] = useState(0);
  const framed = barShown || deletePreview;
  useLayoutEffect(() => {
    const question = controlsRef.current?.parentElement;
    if (!question || inCard || !(framed || picking)) { setNumberHang(0); return; }
    const measure = () => setNumberHang(chalkLeeNumberHang(question));
    // Ticking shows a box on every question of the paper at once: those far off wait until they come near.
    if (!framed) return question.parentElement ? whenPaperQuestionNearby(editor, question.parentElement, measure) : undefined;
    measure();
    editor.on("transaction", measure);
    return () => { editor.off("transaction", measure); };
  }, [editor, framed, picking, inCard]);
  // The blank left under the question is its own: what is drawn around the question goes round it too.
  const [roomBelow, setRoomBelow] = useState(0);
  const surrounded = (framed || picked) && !inCard && (isGroup || node.attrs.roomPt != null || node.attrs.solvedRoomPt != null);
  useLayoutEffect(() => {
    const host = controlsRef.current?.closest<HTMLElement>(".react-renderer"), paper = host?.closest<HTMLElement>(".chalklee-paper");
    if (!host || !paper || !surrounded) { setRoomBelow(0); return; }
    // Across columns the frame follows each piece of the question, and none goes round the blank.
    const measure = () => setRoomBelow(host.getClientRects().length > 1 ? 0 : Math.round(chalkLeeFrameRoomPx(editor, node, host) * 4) / 4);
    measure();
    const resize = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
    resize?.observe(host);
    paper.addEventListener("chalklee:pagination-change", measure);
    return () => {
      resize?.disconnect();
      paper.removeEventListener("chalklee:pagination-change", measure);
    };
  }, [editor, surrounded, node]);
  // The room in a printed frame ends with its page, also under the paper's last question.
  const [roomMax, setRoomMax] = useState<ReturnType<typeof chalkLeeFramedRoomMaxPx>>(null);
  const roomInFrame = Boolean(frame) && !inCard && (node.attrs.roomPt != null || node.attrs.solvedRoomPt != null || node.type.name === "questionGroup");
  useLayoutEffect(() => {
    const host = controlsRef.current?.closest<HTMLElement>(".react-renderer"), paper = host?.closest<HTMLElement>(".chalklee-paper");
    if (!host || !paper || !roomInFrame) { setRoomMax(null); return; }
    const measure = () => {
      const next = chalkLeeFramedRoomMaxPx(node, host);
      setRoomMax(now => now?.own === next?.own && now?.last === next?.last ? now : next);
    };
    measure();
    paper.addEventListener("chalklee:pagination-change", measure);
    return () => paper.removeEventListener("chalklee:pagination-change", measure);
  }, [roomInFrame, node]);
  // Columns are filled by the browser: a frame that closes earlier can leave a page with nothing on it.
  const laidOutRoomMax = useRef(roomMax);
  useLayoutEffect(() => {
    if (laidOutRoomMax.current === roomMax) return;
    laidOutRoomMax.current = roomMax;
    const paper = controlsRef.current?.closest<HTMLElement>(".chalklee-paper");
    if (paper && (paper.dataset.columnCount ?? "1") !== "1") paper.dispatchEvent(new Event("chalklee:full-layout"));
  }, [roomMax]);
  // Pin the active question's top bar near the top of the scroll area while scrolling a tall question.
  useLayoutEffect(() => {
    const bar = barRef.current;
    const head = controlsRef.current;
    if (!barShown || inCard || !bar || !head) return;
    const scroller = head.closest<HTMLElement>(".chalklee-editor-scroll");
    const paper = head.closest<HTMLElement>(".chalklee-paper");
    if (!scroller || !paper) return;
    let applied = 0, shifted = 0, lifted = 0;
    const setSticky = (value: number) => {
      if (Math.abs(value - applied) < 0.25) return;
      applied = value;
      if (value === 0) bar.style.removeProperty("--chalklee-question-bar-sticky");
      else bar.style.setProperty("--chalklee-question-bar-sticky", `${value}px`);
    };
    const setShift = (value: number) => {
      if (Math.abs(value - shifted) < 0.25) return;
      shifted = value;
      if (value === 0) bar.style.removeProperty("--chalklee-question-bar-shift");
      else bar.style.setProperty("--chalklee-question-bar-shift", `${value}px`);
    };
    const setLift = (value: number) => {
      if (Math.abs(value - lifted) < 0.25) return;
      lifted = value;
      if (value === 0) bar.style.removeProperty("--chalklee-question-bar-lift");
      else bar.style.setProperty("--chalklee-question-bar-lift", `${value}px`);
    };
    /** A title on the question's frame stands above its top edge: the bar goes above the title, not over it. */
    const syncLift = (question: HTMLElement | null, zoom: number) => {
      const label = question?.querySelector<HTMLElement>(":scope > .chalklee-question-frame-label");
      const labelRect = label && getComputedStyle(label).opacity !== "0" ? label.getBoundingClientRect() : null;
      const barRect = bar.getBoundingClientRect();
      if (!labelRect?.height || !barRect.height || labelRect.right <= barRect.left || labelRect.left >= barRect.right) { setLift(0); return; }
      // Where its bottom would be, neither lifted nor pinned.
      const bottom = barRect.bottom + (lifted - applied) * zoom;
      setLift(Math.max(0, bottom + 4 * zoom - labelRect.top) / zoom);
    };
    /**
     * The bar stays on one line however narrow the column: one that would run past the paper's right edge, or the
     * window's, moves left over the column beside it instead, as a menu would.
     */
    const syncShift = (zoom: number) => {
      const barRect = bar.getBoundingClientRect();
      if (!barRect.width) { setShift(0); return; }
      const naturalLeft = barRect.left + shifted * zoom, naturalRight = barRect.right + shifted * zoom;
      const scrollerRect = scroller.getBoundingClientRect();
      const limit = Math.min(paper.getBoundingClientRect().right, scrollerRect.left + scroller.clientWidth) - 4;
      const room = Math.max(0, naturalLeft - scrollerRect.left - 4);
      setShift(Math.min(room, Math.max(0, naturalRight - limit)) / zoom);
    };
    const place = (zoom: number) => {
      const question = head.parentElement;
      const fragments = question?.getClientRects();
      // The full row with an arrangement menu takes about 425 screen pixels.
      bar.toggleAttribute("data-narrow", Boolean(fragments?.[0] && fragments[0].width < 430));
      syncShift(zoom);
      syncLift(question, zoom);
      if (fragments?.length !== 1) { setSticky(0); return; }
      const barRect = bar.getBoundingClientRect();
      if (!barRect.height) { setSticky(0); return; }
      const naturalTop = barRect.top - applied * zoom;
      const scrollerTop = scroller.getBoundingClientRect().top;
      const headBottom = head.getBoundingClientRect().bottom;
      const pageGaps = chalkLeeNearbyPageGaps(paper, scrollerTop + STICKY_TOP_GAP);
      setSticky(chalkLeeStickyBarOffset({
        naturalTop,
        barHeight: barRect.height,
        questionBottom: headBottom,
        viewportTop: scrollerTop,
        zoom,
        pageGaps
      }));
    };
    const hole = chalkLeeRunningHole(paper, bar);
    const sync = () => {
      const zoom = chalkLeeElementScale(paper);
      place(zoom);
      hole.sync(zoom);
    };
    const onScroll = (event: Event) => {
      if (event.target === scroller || event.target === document) sync();
    };
    sync();
    // The active toolbar can change width when the paper switches versions.
    const barSize = new ResizeObserver(sync);
    barSize.observe(bar);
    barSyncRef.current = sync;
    // Capture on window before any later-opened ChalkLeeObjectActions popover reads the bar's rect on scroll.
    window.addEventListener("scroll", onScroll, { capture: true, passive: true });
    window.addEventListener("resize", sync);
    paper.addEventListener("chalklee:viewport-change", sync);
    // A picture can move a question to a different sheet after its
    // transaction. Recheck the header under the bar once the gaps settle.
    paper.addEventListener("chalklee:pagination-change", sync);
    editor.on("transaction", sync);
    return () => {
      barSize.disconnect();
      if (barSyncRef.current === sync) barSyncRef.current = null;
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", sync);
      paper.removeEventListener("chalklee:viewport-change", sync);
      paper.removeEventListener("chalklee:pagination-change", sync);
      editor.off("transaction", sync);
      hole.clear();
      bar.style.removeProperty("--chalklee-question-bar-sticky");
      bar.style.removeProperty("--chalklee-question-bar-shift");
      bar.style.removeProperty("--chalklee-question-bar-lift");
    };
  }, [editor, barShown, inCard]);
  // While the teacher types, the bars step aside: they ride over the lines around the question, and would catch a click
  // meant for them. Moving the pointer brings them back.
  const [typing, setTyping] = useState(false);
  useEffect(() => {
    if (!editing) { setTyping(false); return; }
    const dom = editor.view.dom;
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || ["Shift", "Alt", "Meta", "Control", "CapsLock", "Escape"].includes(event.key)) return;
      setTyping(true);
    };
    const onPointer = () => setTyping(false);
    dom.addEventListener("keydown", onKey);
    window.addEventListener("pointermove", onPointer, { passive: true });
    window.addEventListener("pointerdown", onPointer, { passive: true });
    return () => {
      dom.removeEventListener("keydown", onKey);
      window.removeEventListener("pointermove", onPointer);
      window.removeEventListener("pointerdown", onPointer);
    };
  }, [editor, editing]);
  // The header gives the bar its place only while the bar shows.
  const menuOpen = actionsOpen || addOpen || arrangeOpen !== null;
  const barStepsAside = typing && !menuOpen;
  useLayoutEffect(() => { barSyncRef.current?.(); }, [barStepsAside, outsideImages.length]);
  useEffect(() => {
    if (!menuOpen) return;
    const dismiss = (event: PointerEvent) => {
      if (controlsRef.current?.contains(event.target as globalThis.Node)) return;
      setActionsOpen(false);
      setAddOpen(false);
      setArrangeOpen(null);
      setAddPreview(null);
    };
    document.addEventListener("pointerdown", dismiss, true);
    return () => document.removeEventListener("pointerdown", dismiss, true);
  }, [menuOpen]);
  // Options, answer and analysis are added here rather than recognized from typed text; the buttons
  // show only for the question being edited, so pointing around the paper leaves the margin quiet.
  // "选项" stays while more options fit.
  const offering = editing && !linkedPlaceholder;
  const solutions = offering ? chalkLeeQuestionWithSolutions(editor.state.doc, node) : node;
  const optionCount = solutions.content.content.find(child => child.type.name === "optionGroup")?.childCount ?? 0;
  const subquestion = offering && position !== false ? subquestionAction(editor.state.doc, position) : null;
  const inSupplement = subquestion === "append" && activeSupplement(editor.state, String(node.attrs.id));
  const canMoveText = subquestion === "after" && selectedSupplement(editor.state, String(node.attrs.id));
  const partLabel = inSupplement ? "下一小题" : subquestion === "split" ? "分成小题" : subquestion === "after" ? "下一小题" : subquestion === "append" ? "在末尾添加小题" : "小题";
  const missingParts = offering ? ([
    ["subQuestionList", partLabel], ["supplement", "补充题干"], ["moveText", "设为补充题干"], ["optionGroup", "选项"], ["questionAnswer", "答案"], ["questionAnalysis", "解析"]
  ] as const).filter(([part]) => part === "subQuestionList" ? subquestion !== null
    : part === "supplement" ? subquestion === "after" && !canMoveText : part === "moveText" ? !!canMoveText : part === "optionGroup"
    ? !isGroup && optionCount < 8
    : !solutions.content.content.some(child => child.type.name === part) && !(part === "questionAnswer" && answeredByParts(solutions))) : [];
  // An answer ChalkLee AI wrote says “答案（AI）” until the teacher, working on this question, says it is right.
  // The restored question already includes its summary and its children's
  // solutions. Resolving their document positions can wait for the click.
  const aiToCheck = offering && Boolean(blockContentKinds(solutions) & AI_SOLUTION);
  // A whole question can carry the teacher's note, a slip under it; a group's note speaks for its subquestions.
  const hasNote = typeof node.attrs.note === "string" && node.attrs.note.length > 0;
  const [noteOpen, setNoteOpen] = useState(false);
  useEffect(() => { if (hasNote) setNoteOpen(false); }, [hasNote]);
  const noteOffered = offering && !hasNote && !noteOpen && wholeQuestion;
  // Room under the question, which any question without it can be given.
  const spaceOffered = offering && chalkLeeQuestionOffersRoom(editor.state.doc, String(node.attrs.id), chalkLeeRoomView(editor.view.dom));
  const nextOption = String.fromCharCode(65 + optionCount);
  // The label says what is added ("选项 A–D", "选项 E"), so the buttons need no tooltip.
  const addLabel = (part: (typeof missingParts)[number][0], label: string) => part !== "optionGroup" ? label
    : optionCount ? `${label} ${nextOption}` : `${label} A–D`;
  const addButton = (part: (typeof missingParts)[number][0], label: string) => {
    if (part === "moveText") return { "aria-label": label, title: "将选中的整段内容移到小题外，作为这道大题的题干" };
    if (part === "supplement") return { "aria-label": "添加补充题干", title: "在当前小题后继续写大题的题干" };
    if (part !== "subQuestionList") return { "aria-label": `添加${addLabel(part, label)}` };
    if (subquestion === "split") return { "aria-label": label, title: "将题干中已编号的各问分成自动编号的小题" };
    if (subquestion === "append" && !inSupplement) return { "aria-label": label };
    return { "aria-label": `添加${label}`, title: inSupplement ? "在这段题干后插入小题" : subquestion === "after" ? "在当前小题后插入，后面的小题自动顺延" : "保留题干，添加第一小题" };
  };
  // Pointing at an add button marks where the new part will appear with a line across the question.
  const [addPreview, setAddPreview] = useState<number | null>(null);
  // A question in a class drawn with a frame can have a title on it (整体代入求值).
  const captionOffered = offering && wholeQuestion && Boolean(frame) && !(typeof node.attrs.title === "string" && node.attrs.title.trim());
  const hasAddMenuItems = editor.isEditable && offering && (missingParts.length > 0 || spaceOffered || noteOffered || captionOffered);
  // The add button names what this question can take, as its menu lists it.
  const addTitle = (() => {
    const names = [...missingParts.map(([part, label]) => part === "subQuestionList" ? "小题" : label), ...spaceOffered ? ["留白"] : [], ...noteOffered ? ["备注"] : [], ...captionOffered ? ["小标题"] : []];
    return `添加${names.length > 1 ? `${names.slice(0, -1).join("、")}或${names.at(-1)}` : names[0] ?? ""}`;
  })();
  const hasBarContentTools = hasAddMenuItems || (editor.isEditable && aiToCheck);
  // 选项排列: of this question, a group's of all its subquestions.
  const canArrange = barShown && !inCard && editor.isEditable && position !== false;
  const optionLayout = canArrange ? chalkLeeQuestionOptionLayoutOf(node) : null;
  // 小题排列: from the question itself, or from any of its subquestions, as those are what the teacher has the caret in.
  // On a subquestion with options only those are offered: two arrangements there would have to be told apart.
  const arranged = canArrange && (wholeQuestion || optionLayout === null) ? arrangedQuestionAt(editor, position, node) : null;
  const arrangements = [
    ...arranged ? [{ of: "subquestions", name: "小题排列", title: "小题排列：每行几个，等宽对齐", Icon: ListOrdered }] as const : [],
    ...optionLayout !== null ? [{ of: "options", name: "选项排列", title: isGroup ? "选项排列：每行几项，各小题一起改" : "选项排列：每行几项", Icon: LayoutGrid }] as const : []
  ];
  const arrangementNote = arrangeOpen === "subquestions" && arranged ? chalkLeeSubquestionFitNote(arranged) : "";
  const arrangementGone = arrangeOpen !== null && !arrangements.some(item => item.of === arrangeOpen);
  useEffect(() => { if (arrangementGone) setArrangeOpen(null); }, [arrangementGone]);
  useEffect(() => { if (!hasAddMenuItems) setAddOpen(false); }, [hasAddMenuItems]);
  useEffect(() => { if (!offering || (!inCard && !addOpen)) setAddPreview(null); }, [offering, inCard, addOpen]);
  const hasAddItems = missingParts.length > 0 || aiToCheck || spaceOffered || noteOffered;
  const previewAdd = (part: (typeof missingParts)[number][0] | "note" | "room") => {
    if (part === "supplement" || part === "moveText" || part === "subQuestionList" && inSupplement) return setAddPreview(null);
    setAddPreview(chalkLeeAddPreviewTop(controlsRef.current?.parentElement ?? null, part,
      (part === "questionAnswer" || part === "questionAnalysis") && chalkLeeSolutionForQuestion(editor.state.doc, String(node.attrs.id)) !== null));
  };
  const addSpace = () => {
    setAddPreview(null);
    const id = String(node.attrs.id);
    const transaction = chalkLeeAddRoomTransaction(editor.state, id, chalkLeeRoomView(editor.view.dom));
    if (!transaction) return;
    editor.view.dispatch(transaction);
    editor.view.dispatch(closeHistory(editor.state.tr));
    editor.view.dom.dispatchEvent(new CustomEvent(CHALKLEE_QUESTION_ROOM_SHOW_EVENT, { detail: { questionId: id } }));
    editor.view.focus();
    dispatchChalkLeeFreeAuthoringStatus(editor.view, "answer-space-added");
  };
  const addNote = () => {
    setAddPreview(null);
    setNoteOpen(true);
    // Notes hidden on the paper show again, so the new one is seen as it is written.
    editor.view.dom.dispatchEvent(new CustomEvent(CHALKLEE_QUESTION_NOTE_OPEN_EVENT));
  };
  const addPart = (part: (typeof missingParts)[number][0]) => {
    setAddPreview(null);
    const id = String(node.attrs.id);
    if (part === "subQuestionList" || part === "supplement" || part === "moveText") {
      const transaction = part === "subQuestionList" ? addSubquestionTransaction(editor.state, id)
        : addSupplementTransaction(editor.state, id, part === "moveText");
      if (!transaction) return;
      editor.view.dispatch(transaction);
      editor.view.dispatch(closeHistory(editor.state.tr));
      editor.view.focus();
      return;
    }
    const transaction = part === "optionGroup"
      ? chalkLeeAddOptionTransaction(editor.state, id)
      : chalkLeeQuestionRegionTransaction(editor.state, id, part)?.setMeta(CHALKLEE_REVEAL_QUESTION_REGION_META, part);
    if (!transaction) return;
    editor.view.dispatch(transaction);
    editor.view.dispatch(closeHistory(editor.state.tr));
    editor.view.focus();
    dispatchChalkLeeFreeAuthoringStatus(editor.view, part === "optionGroup" ? "options-added" : part === "questionAnswer" ? "answer-created" : "analysis-entered");
  };
  // Focusing an already focused ProseMirror view forces a second native
  // selection write, even when deletion just placed the caret correctly.
  const returnFocus = () => {
    if (!editor.isDestroyed && !editor.view.hasFocus()) editor.view.focus();
  };
  const run = (action: () => void, dismiss = false, focusEditor = dismiss) => (event: React.MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    if (dismiss) {
      setActionsOpen(false);
      setAddOpen(false);
      setArrangeOpen(null);
      setAddPreview(null);
    }
    action();
    if (focusEditor) window.requestAnimationFrame(returnFocus);
  };

  return (
    <NodeViewWrapper
      as="section"
      className={`chalklee-question-object${selected ? " selected" : ""}${isGroup ? " group" : ""}${linkedPlaceholder ? " linked-placeholder" : ""}${menuOpen ? " menu-open" : ""}${editing ? " is-editing" : ""}${picking ? " is-picking" : ""}${picked ? " is-picked" : ""}${replaceTarget ? " is-replace-target" : ""}${deletePreview ? " is-delete-preview" : ""}`}
      data-node-id={node.attrs.id}
      data-typing={barStepsAside ? "true" : undefined}
      data-chalklee-question={isGroup ? undefined : ""}
      data-chalklee-question-group={isGroup ? "" : undefined}
      data-chalklee-category={isChalkLeeNumberedCategory(node.attrs.category) ? node.attrs.category : undefined}
      data-own-number={chalkLeeOwnLookHasNumber(node.attrs.ownLook) ? "" : undefined}
      data-question-style={typeof node.attrs.styleRef === "string" ? node.attrs.styleRef : undefined}
      data-question-role={typeMark?.role ?? undefined}
      data-question-type={typeMark?.type ?? undefined}
      data-question-number-mode={numberMode}
      data-frame-named={frameNumber ? "true" : undefined}
      data-chalklee-box={frame ? "" : undefined}
      data-box-style={classFrame?.name}
      data-question-frame={frame ? frame.labelPosition ?? "top-left" : undefined}
      data-frame-design={frame?.design}
      data-stem-empty={stemEmpty ? "true" : "false"}
      data-source-blank={hasSourceBlank ? "true" : "false"}
      data-inline-number={ownsSourceBlank ? "true" : "false"}
      data-material-number={materialHasNumber ? "true" : "false"}
      data-opens-with-table={opensWithTable ? "" : undefined}
      data-linked-placeholder={linkedPlaceholder ? "true" : "false"}
      data-answer-columns={isGroup ? chalkLeeGroupAnswerColumns(node) || undefined : undefined}
      data-number-large={(fixedValue ?? 0) > CHALKLEE_CIRCLED_NUMBER_MAX ? "true" : undefined}
      data-number-written={numberMode === "fixed" && fixedValue === null && fixedNumber.trim() || isChalkLeeNumberedCategory(node.attrs.category) ? "true" : undefined}
      data-untitled={untitled ? "true" : undefined}
      data-number-hangs={numberHang ? "true" : undefined}
      data-room-below={roomBelow ? "true" : undefined}
      style={{ ...(untitled ? chalkLeeUntitledFrameStyle(classFrame?.style) : classFrame?.style), ...node.attrs.runtimeStyle, ...numberStyle, ...frame ? chalkLeeFrameLabelWidthStyle(labelWidth) : undefined, ...roomMax?.last === undefined ? undefined : { "--chalklee-last-room-most": `${roomMax.last}px` }, ...numberHang ? { "--chalklee-number-hang": `${numberHang}px` } : undefined, ...roomBelow ? { "--chalklee-room-below": `${roomBelow}px` } : undefined }}
      onMouseDown={(event: React.MouseEvent<HTMLElement>) => {
        if (event.button !== 0 || event.shiftKey || isPickModifier(event) || !editor.isEditable) return;
        // A tap on the printed number comes here; a mouse's press on it was taken as the pointer went down.
        if (event.target !== event.currentTarget && !chalkLeePressOnQuestionNumber(event.currentTarget, event.target, event.clientX, event.clientY)) return;
        event.preventDefault();
        if (selectWholeQuestion()) editor.view.focus();
      }}
      onPointerDown={(event: React.PointerEvent<HTMLElement>) => {
        // A click on the printed number takes the whole question, as on its margin.
        if (isFinger(event) || event.button !== 0 || event.shiftKey || event.altKey || isPickModifier(event) || !editor.isEditable) return;
        if (!chalkLeePressOnQuestionNumber(event.currentTarget, event.target, event.clientX, event.clientY)) return;
        event.preventDefault();
        if (selectWholeQuestion()) editor.view.focus();
      }}
    >
      {/* Keep the editable text before its absolute-positioned controls in DOM order.
          Chromium can lose the first composition range after a leading noneditable header. */}
      <ChalkLeeNodeViewContent nodeView={{ editor, node, getPos }} className="chalklee-question-object-content" />
      {frame ? <div className={CHALKLEE_FRAMED_ROOM_CLASS} aria-hidden="true" contentEditable={false} style={roomMax ? { "--chalklee-room-most": `${roomMax.own}px` } as React.CSSProperties : undefined} /> : null}
      {frame ? <span className="chalklee-frame-decoration" data-chalklee-frame-decoration="" aria-hidden="true" contentEditable={false} /> : null}
      {/* The title is the question's own (整体代入求值): clicking it takes the whole question. */}
      {frame ? <ChalkLeeFrameLabel editor={editor} frame={frame} onWidth={setLabelWidth} count={frameNumber?.title ? frameNumber.number : ""} brackets={Boolean(frameNumber?.title && frameNumber.brackets)} readOnly
        labelTransaction={() => null} bodyTransaction={() => null}
        caption={{ value: typeof node.attrs.title === "string" ? node.attrs.title : "", transaction: (state, value) => {
          const at = currentPosition();
          const target = at === null ? null : state.doc.nodeAt(at);
          const next = value.trim() || null;
          if (at === null || !target || (target.attrs.title ?? null) === next) return null;
          return state.tr.setNodeAttribute(at, "title", next);
        } }}
        focusTransaction={state => { const at = currentPosition(); return at === null ? null : state.tr.setSelection(NodeSelection.create(state.doc, at)); }} /> : null}
      {picked ? <span className="chalklee-question-pick-tint" aria-hidden="true" contentEditable={false} /> : null}
      <div ref={controlsRef} className="chalklee-question-object-head" contentEditable={false} onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          setActionsOpen(false);
          setAddOpen(false);
          setArrangeOpen(null);
          setAddPreview(null);
          if (arrangeOpen) controlsRef.current?.querySelector<HTMLButtonElement>(`.chalklee-question-bar-arrange[data-arrange="${arrangeOpen}"]`)?.focus({ preventScroll: true });
          else editor.view.focus();
          return;
        }
        if ((selected || actionsOpen)
          && (event.key === "Backspace" || event.key === "Delete")
          && !event.nativeEvent.isComposing
          && event.keyCode !== 229
          && editor.isEditable
          && !chalkLeeTypingInControls(event)) {
          event.preventDefault();
          event.stopPropagation();
          setActionsOpen(false);
          removeQuestion();
          window.requestAnimationFrame(returnFocus);
          return;
        }
        if (menuOpen && (event.key === "Enter" || event.key === " ") && event.target instanceof HTMLButtonElement) {
          event.preventDefault();
          event.stopPropagation();
          event.target.click();
          return;
        }
        if (!menuOpen || !["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
        event.preventDefault();
        event.stopPropagation();
        // Cycle the column counts like the inspector. The separate stem toggle remains reachable with Tab.
        const selector = arrangeOpen && (event.target as Element).matches('[role="menuitemradio"]')
          ? '.chalklee-question-object-actions button[role="menuitemradio"]:enabled'
          : ".chalklee-question-object-actions button:enabled";
        const buttons = [...(controlsRef.current?.querySelectorAll<HTMLButtonElement>(selector) ?? [])];
        const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
        const next = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1
          : (current + (event.key === "ArrowUp" ? -1 : 1) + buttons.length) % buttons.length;
        buttons[next]?.focus();
      }}>
        <span
          data-number-mode={numberMode}
          onMouseDown={(event) => {
            if (event.button !== 0 || event.shiftKey || isPickModifier(event) || !editor.isEditable || !showsHeadNumber) return;
            event.preventDefault();
            event.stopPropagation();
            if (selectWholeQuestion()) editor.view.focus();
          }}
        >{showsHeadNumber ? <span className="chalklee-question-number" data-chalklee-question-number="" /> : null}</span>
        {node.attrs.score != null ? <small>{node.attrs.score} 分</small> : null}
        {picking ? <button
          type="button"
          className={`chalklee-question-pick${picked ? " selected" : ""}`}
          role="checkbox"
          aria-checked={picked}
          aria-label={picked ? `取消选择${questionLabel}` : `选择${questionLabel}`}
          title={picked ? "取消选择，Shift 点击连选" : "选择，Shift 点击连选"}
          onMouseDown={(event) => event.preventDefault()}
          onClick={(event) => { event.preventDefault(); event.stopPropagation(); picks!.toggle(String(node.attrs.id), event.shiftKey); }}
        >{picked ? <Check size={11} strokeWidth={3.2} /> : null}</button> : null}
        {/* Keep inactive toolbars out of the paper's layout and paint layers. */}
        {barShown ? <div ref={barRef} className="chalklee-question-bar" role="toolbar" aria-label={`${questionLabel}操作`}>
          {basketAvailable && !picks?.picking ? <button
            type="button"
            className={`chalklee-question-basket-mark${inBasket ? " selected" : ""}`}
            title={inBasket ? "已在选题篮，点击移出" : takenAlone ? "单独加入选题篮，题组的材料一起带上" : "加入选题篮，之后可插入其他文档"}
            aria-label={inBasket ? "已在选题篮，点击移出" : "加入选题篮"}
            aria-pressed={inBasket}
            disabled={basketBusy}
            onMouseDown={(event) => event.preventDefault()}
            onClick={(event) => { event.preventDefault(); event.stopPropagation(); toggleBasket(); }}
          /> : null}
          {replaceable ? <button
            type="button"
            className={`chalklee-question-bar-replace${replaceTarget ? " selected" : ""}`}
            title="搜题替换：在旁边打开题库挑一道题替换它"
            aria-label="搜题替换"
            aria-pressed={replaceTarget}
            onMouseDown={(event) => event.preventDefault()}
            onClick={run(() => {
              const request = chalkLeeQuestionReplaceRequest(editor.state, String(node.attrs.id));
              if (request) replace!.open(request);
            }, true, false)}
          ><Replace size={15} strokeWidth={1.9} /></button> : null}
          {properties.propertiesAvailable !== false ? <button
            type="button"
            className={properties.shownTab === "question" ? "selected" : undefined}
            title="题目属性" aria-label="题目属性" aria-pressed={properties.shownTab === "question"}
            onMouseDown={(event) => event.preventDefault()}
            onClick={run(() => properties.showProperties("question"), true)}
          ><SlidersHorizontal size={15} strokeWidth={1.9} /></button> : null}
          {original ? <button
            type="button"
            className={originals!.shown === original.id ? "selected" : undefined}
            title="对照原图：查看识别这道题的图片" aria-label="对照原图" aria-pressed={originals!.shown === original.id}
            onMouseDown={(event) => event.preventDefault()}
            onClick={run(() => originals!.toggle(original), true)}
          ><ImageIcon size={15} strokeWidth={1.9} /></button> : null}
          {!inCard && !linkedPlaceholder ? <StudentSolutionButton editor={editor} question={node} resolved={offering ? solutions : undefined} /> : null}
          {outsideImages.length ? <QuestionPictures editor={editor} question={node} images={outsideImages} /> : null}
          {editor.isEditable ? <>
            {leadingTools ? <i className="chalklee-question-bar-divider" aria-hidden="true" /> : null}
            <button type="button" className="text chalklee-move-question" title="移到上一道题前面" aria-label={`上移${questionLabel}`} disabled={!moveAvailability?.up}
              onMouseDown={(event) => event.preventDefault()}
              onClick={run(() => withPosition(value => moveQuestion(editor, value, -1)), true)}><ArrowUp size={15} strokeWidth={1.9} aria-hidden="true" />上移</button>
            <button type="button" className="text chalklee-move-question" title="移到下一道题后面" aria-label={`下移${questionLabel}`} disabled={!moveAvailability?.down}
              onMouseDown={(event) => event.preventDefault()}
              onClick={run(() => withPosition(value => moveQuestion(editor, value, 1)), true)}><ArrowDown size={15} strokeWidth={1.9} aria-hidden="true" />下移</button>
            {arrangements.map(({ of, name, title, Icon }) => <button key={of} type="button" className="text chalklee-question-bar-arrange" data-arrange={of} title={title} aria-label={name} aria-haspopup="menu" aria-expanded={arrangeOpen === of}
              onMouseDown={(event) => event.preventDefault()}
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                setActionsOpen(false);
                setAddOpen(false);
                setAddPreview(null);
                setArrangeOpen(arrangeOpen === of ? null : of);
                if (arrangeOpen === of) editor.view.focus();
              }}><Icon size={15} strokeWidth={1.9} aria-hidden="true" /><span>{name}</span><ChevronDown size={12} strokeWidth={2} className="chalklee-question-bar-chevron" aria-hidden="true" /></button>)}
          </> : null}
          {hasBarContentTools ? <>
            {leadingTools || editor.isEditable ? <i className="chalklee-question-bar-divider" aria-hidden="true" /> : null}
            {hasAddMenuItems ? <button
              type="button"
              className="text chalklee-question-bar-add"
              title={addTitle}
              aria-label="添加题目内容"
              aria-expanded={addOpen}
              onMouseDown={(event) => event.preventDefault()}
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                setActionsOpen(false);
                setArrangeOpen(null);
                const nextOpen = !addOpen;
                setAddOpen(nextOpen);
                if (!nextOpen) {
                  setAddPreview(null);
                  editor.view.focus();
                }
              }}
            ><Plus size={15} strokeWidth={1.9} aria-hidden="true" /><span>添加</span><ChevronDown size={12} strokeWidth={2} className="chalklee-question-bar-chevron" aria-hidden="true" /></button> : null}
            {editor.isEditable && aiToCheck ? <button
              type="button"
              className="text chalklee-question-bar-confirm"
              title="核对无误，去掉答案和解析的 AI 标记"
              aria-label="核对无误，去掉答案的 AI 标记"
              onMouseDown={(event) => event.preventDefault()}
              onClick={run(() => {
                const transaction = chalkLeeConfirmAiSolutionsTransaction(editor.state, String(node.attrs.id));
                if (transaction) editor.view.dispatch(transaction);
              }, true)}
            ><Check size={15} strokeWidth={1.9} aria-hidden="true" />核对无误</button> : null}
          </> : null}
          {leadingTools || editor.isEditable || hasBarContentTools ? <i className="chalklee-question-bar-divider" aria-hidden="true" /> : null}
          {editor.isEditable ? <button
            type="button"
            className="chalklee-question-bar-delete"
            title={deletesPart ? "删除当前小题（可撤销）" : "删除整道题（可撤销）"}
            aria-label={deletesPart ? "删除当前小题" : `删除${questionLabel}`}
            onMouseDown={(event) => event.preventDefault()}
            onMouseEnter={() => setDeletePreview(true)}
            onMouseLeave={() => setDeletePreview(false)}
            onFocus={() => setDeletePreview(true)}
            onBlur={() => setDeletePreview(false)}
            onClick={run(() => {
              setDeletePreview(false);
              removeQuestion();
            }, true)}
          ><Trash2 size={15} strokeWidth={1.9} /></button> : null}
          <button
            type="button"
            className="chalklee-question-bar-more"
            aria-label={`${questionLabel}更多操作`}
            aria-expanded={actionsOpen}
            title="更多操作"
            onMouseDown={(event) => event.preventDefault()}
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              setAddOpen(false);
              setArrangeOpen(null);
              setAddPreview(null);
              selectWholeQuestion();
              const nextOpen = !actionsOpen;
              setActionsOpen(nextOpen);
              if (!nextOpen) editor.view.focus();
            }}
          ><MoreHorizontal size={16} strokeWidth={1.9} /></button>
        </div> : null}
        {inCard && hasAddItems ? <div className="chalklee-question-add" role="group" aria-label="添加题目内容"
          onMouseLeave={() => setAddPreview(null)}>
          {missingParts.map(([part, label]) => (
            <button key={part} type="button" {...addButton(part, label)}
              onMouseDown={(event) => event.preventDefault()}
              onMouseEnter={() => previewAdd(part)} onFocus={() => previewAdd(part)} onBlur={() => setAddPreview(null)}
              onClick={run(() => addPart(part))}><Plus size={15} strokeWidth={1.9} /><span>{addLabel(part, label)}</span></button>
          ))}
          {spaceOffered ? <button type="button" className="chalklee-question-add-extra" aria-label="添加留白"
            onMouseDown={(event) => event.preventDefault()}
            onMouseEnter={() => previewAdd("room")} onFocus={() => previewAdd("room")} onBlur={() => setAddPreview(null)}
            onClick={run(addSpace)}><Plus size={15} strokeWidth={1.9} /><span>留白</span></button> : null}
          {noteOffered ? <button type="button" className="chalklee-question-add-note chalklee-question-add-extra" aria-label="添加备注"
            onMouseDown={(event) => event.preventDefault()}
            onMouseEnter={() => previewAdd("note")} onFocus={() => previewAdd("note")} onBlur={() => setAddPreview(null)}
            onClick={run(addNote)}><Plus size={15} strokeWidth={1.9} /><span>备注</span></button> : null}
          {aiToCheck ? <button type="button" aria-label="核对无误，去掉答案的 AI 标记"
            onMouseDown={(event) => event.preventDefault()}
            onClick={run(() => {
              const transaction = chalkLeeConfirmAiSolutionsTransaction(editor.state, String(node.attrs.id));
              if (transaction) editor.view.dispatch(transaction);
            })}><Check size={15} strokeWidth={1.9} /><span>核对无误</span></button> : null}
        </div> : null}
        {addOpen && hasAddMenuItems ? <ChalkLeeObjectActions label="添加题目内容" anchorSelector=".chalklee-question-bar-add" onClose={() => { setAddOpen(false); setAddPreview(null); }}>
          {missingParts.map(([part, label]) => (
            <button key={part} type="button" {...addButton(part, label)}
              onMouseDown={(event) => event.preventDefault()}
              onMouseEnter={() => previewAdd(part)} onMouseLeave={() => setAddPreview(null)}
              onFocus={() => previewAdd(part)} onBlur={() => setAddPreview(null)}
              onClick={run(() => { setAddOpen(false); addPart(part); }, false, false)}><Plus size={14} strokeWidth={1.9} /><span>{addLabel(part, label)}</span></button>
          ))}
          {spaceOffered ? <button type="button" className="chalklee-question-add-extra" aria-label="添加留白"
            onMouseDown={(event) => event.preventDefault()}
            onMouseEnter={() => previewAdd("room")} onMouseLeave={() => setAddPreview(null)}
            onFocus={() => previewAdd("room")} onBlur={() => setAddPreview(null)}
            onClick={run(() => { setAddOpen(false); addSpace(); }, false, false)}><Plus size={14} strokeWidth={1.9} /><span>留白</span></button> : null}
          {noteOffered ? <button type="button" className="chalklee-question-add-note chalklee-question-add-extra" aria-label="添加备注"
            onMouseDown={(event) => event.preventDefault()}
            onMouseEnter={() => previewAdd("note")} onMouseLeave={() => setAddPreview(null)}
            onFocus={() => previewAdd("note")} onBlur={() => setAddPreview(null)}
            onClick={run(() => { setAddOpen(false); addNote(); }, false, false)}><Plus size={14} strokeWidth={1.9} /><span>备注</span></button> : null}
          {captionOffered ? <button type="button" className="chalklee-question-add-extra" aria-label="添加小标题"
            onMouseDown={(event) => event.preventDefault()}
            onClick={run(() => {
              setAddOpen(false);
              barRef.current?.closest(".chalklee-question-object")?.querySelector(":scope > .chalklee-question-frame-label > .chalklee-question-frame-caption")
                ?.dispatchEvent(new Event(CHALKLEE_FRAME_CAPTION_OPEN_EVENT));
            }, false, false)}><Plus size={14} strokeWidth={1.9} /><span>小标题</span></button> : null}
        </ChalkLeeObjectActions> : null}
        {arrangeOpen === "options" && optionLayout !== null ? <ChalkLeeObjectActions role="menu" label="选项排列" anchorSelector='.chalklee-question-bar-arrange[data-arrange="options"]' onClose={() => setArrangeOpen(null)}>
          {CHALKLEE_OPTION_LAYOUTS.map(({ value, label }) => (
            <button key={value} type="button" role="menuitemradio" aria-checked={optionLayout === value} className={optionLayout === value ? "chalklee-question-arrange-current" : undefined}
              onMouseDown={(event) => event.preventDefault()}
              onClick={run(() => withPosition(at => arrangeOptions(editor, at, value)), true)}><ArrangementIcon rows={OPTION_LAYOUT_ROWS[value]} /><span>{label}</span></button>
          ))}
          {optionLayout === "mixed" ? <small className="chalklee-question-arrange-note">各小题目前不统一</small> : null}
        </ChalkLeeObjectActions> : null}
        {arrangeOpen === "subquestions" && arranged ? <ChalkLeeObjectActions role="menu" label="小题排列" anchorSelector='.chalklee-question-bar-arrange[data-arrange="subquestions"]' onClose={() => setArrangeOpen(null)}>
          {CHALKLEE_SUBQUESTION_LAYOUTS.map(({ value, label }) => (
            <button key={value} type="button" role="menuitemradio" aria-checked={arranged.layout === value} className={arranged.layout === value ? "chalklee-question-arrange-current" : undefined}
              onMouseDown={(event) => event.preventDefault()}
              onClick={run(() => arrangeSubquestions(editor, arranged.id, { columns: value }), true)}><ArrangementIcon rows={columnsRows(value)} /><span>{label}</span></button>
          ))}
          {arranged.besideStem !== null ? <>
            <div className="chalklee-question-actions-divider" role="separator" />
            {/* The mark stands where the other rows have their picture, so the names line up. */}
            <button type="button" role="menuitemcheckbox" aria-checked={arranged.besideStem}
              onMouseDown={(event) => event.preventDefault()}
              onClick={run(() => arrangeSubquestions(editor, arranged.id, { besideStem: !arranged.besideStem }), true)}><Check size={14} style={{ opacity: arranged.besideStem ? 1 : 0 }} aria-hidden="true" /><span>题干与小题同行</span></button>
          </> : null}
          {arrangementNote ? <small className="chalklee-question-arrange-note">{arrangementNote}</small> : null}
        </ChalkLeeObjectActions> : null}
        {actionsOpen ? <ChalkLeeObjectActions label={`${questionLabel}操作`} anchorSelector=".chalklee-question-bar-more" onClose={() => setActionsOpen(false)}>
          <button type="button" title="复制整题" aria-label="复制整题" onClick={run(() => withPosition(value => duplicateQuestion(editor, value)), true)}><Copy size={14} /><span>复制</span></button>
          {pickable && !picking ? (
            <button type="button" title={`${pickModifierLabel()} 点击题目也可多选`} aria-label="多选"
              onClick={run(() => picks!.toggle(String(node.attrs.id)), true, false)}>
              <SquareCheck size={14} /><span>多选</span>
            </button>
          ) : null}
          {canJoin ? <button type="button" title={joinPartsTitle} aria-label="合回题干"
            onClick={run(() => withPosition(value => joinSubquestions(editor, value)), true)}><ListCollapse size={14} /><span>合回题干</span></button> : null}
          {canSplit ? <button type="button" title="拆成单独的题，材料留在原处，题号不变" aria-label="拆开" onClick={run(() => withPosition(value => {
            const transaction = chalkLeeSplitQuestionGroupTransaction(editor.state, value);
            if (!transaction) return;
            editor.view.dispatch(closeHistory(transaction));
            editor.view.dispatch(closeHistory(editor.state.tr));
            dispatchChalkLeeFreeAuthoringStatus(editor.view, "group-split");
          }), true)}><Ungroup size={14} /><span>拆开</span></button> : null}
          {restartOffer ? <button type="button" title={restartOffer === "restart" ? "这道题编为 1，后面的题接着编" : "题号接着前面的题往下编"}
            aria-label={restartOffer === "restart" ? "从 1 重新编号" : "接着前面编号"}
            onClick={run(() => withPosition(value => { setChalkLeeNumberRestart(editor.view, value, restartOffer === "restart"); }), true)}>
            {restartOffer === "restart" ? <ListStart size={14} /> : <ListEnd size={14} />}<span>{restartOffer === "restart" ? "从 1 重新编号" : "接着前面编号"}</span>
          </button> : null}
          {columnOffer ? <button type="button" title={columnOffer.title} aria-label={columnOffer.label}
            onClick={run(() => withPosition(value => { setChalkLeeColumnStart(editor.view, value, columnOffer.start); }), true)}>
            <Columns2 size={14} /><span>{columnOffer.label}</span>
          </button> : null}
          {manuallyNumbered ? <button type="button" title="按顺序或种类自动编号，小题一起" aria-label="取消手动编号" onClick={run(() => withPosition(value => {
            const current = editor.state.doc.nodeAt(value);
            if (current) clearChalkLeeManualNumbers(editor.view, [{ node: current, position: value }]);
          }), true)}><ListRestart size={14} /><span>取消手动编号</span><kbd className="app-context-menu-shortcut" aria-hidden="true">{CLEAR_NUMBERS_KEY()}</kbd></button> : null}
          {inBox || (openWhiteboard && wholeQuestion) || removable
            ? <div className="chalklee-question-actions-divider" role="separator" /> : null}
          {inBox ? <button type="button" title="移到框外" aria-label="移到框外" onClick={run(() => withPosition(value => {
            const transaction = chalkLeeMoveQuestionOutOfBoxTransaction(editor.state, value);
            if (transaction) editor.view.dispatch(transaction);
          }), true)}><SquareArrowOutUpRight size={14} /><span>移到框外</span></button> : null}
          {openWhiteboard && wholeQuestion ? (
            <button type="button" title="讲解白板" aria-label="讲解白板" onClick={run(() => openWhiteboard(String(node.attrs.id)), true)}>
              <Presentation size={14} /><span>讲解白板</span>
            </button>
          ) : null}
          {removable && !removedFromLibrary && removal?.archive && <button type="button" title="归档后，删掉原文档也能搜到这道题"
            onClick={run(() => { void removal.archive?.(String(node.attrs.id)); }, true)}>
            <Archive size={14} /><span>归档这道题</span>
          </button>}
          {removable && !removedFromLibrary && removal?.archive && <button type="button"
            title="先归档这道题，再从本文档删除" onClick={run(async () => {
              const before = editor.state.doc;
              if (await removal.archive?.(String(node.attrs.id)) && !editor.isDestroyed && before === editor.state.doc) removeQuestion(true);
            }, true)}>
            <ArchiveRestore size={14} /><span>归档并从本文档删除</span>
          </button>}
          {removable ? (
            <button type="button" title={removedFromLibrary ? "放回题库，搜题时又能找到" : "移出题库，文档里的题不变"} aria-label={removedFromLibrary ? "放回题库" : "移出题库"}
              onClick={run(() => {
                const auto = numberMode === "auto" ? controlsRef.current?.closest("[data-chalklee-auto-number]")?.getAttribute("data-chalklee-auto-number") : null;
                removal!.set(String(node.attrs.id), !removedFromLibrary, auto ? chalkLeeQuestionNumberName(auto, isGroup)
                  : numberMode === "fixed" || frameNumber ? questionLabel : isGroup ? "这道题组" : "这道题");
              }, true)}>
              {removedFromLibrary ? <ArchiveRestore size={14} /> : <ArchiveX size={14} />}<span>{removedFromLibrary ? "放回题库" : "移出题库"}</span>
            </button>
          ) : null}
          {askAssistant ? (
            <div className="chalklee-question-assistant-actions" role="group" aria-label="ChalkLee AI">
              <small>ChalkLee AI</small>
              {([
                ["similar", CopyPlus, "出相似题"],
                ["easier", TrendingDown, "降低题目难度"],
                ["harder", TrendingUp, "提高题目难度"],
                ["solution", PenLine, "写答案与解析"]
              ] as const).map(([action, Icon, label]) => (
                <button key={action} type="button" title={`用 ChalkLee AI ${label}`} aria-label={`用 ChalkLee AI ${label}`}
                  onClick={run(() => askAssistant({ id: String(node.attrs.id), label: findChalkLeeQuestionContext(editor.state.doc, String(node.attrs.id))?.label ?? null }, action as QuestionAssistantAction), true, false)}>
                  <Icon size={14} /><span>{label}</span>
                </button>
              ))}
            </div>
          ) : null}
        </ChalkLeeObjectActions> : null}
      </div>
      {addPreview !== null ? <span className="chalklee-question-add-preview" style={{ top: addPreview }} aria-hidden="true" contentEditable={false} /> : null}
      {hasNote || noteOpen ? <ChalkLeeQuestionNote editor={editor} questionId={String(node.attrs.id)} note={hasNote ? String(node.attrs.note) : null}
        autoFocus={noteOpen && !hasNote} onClose={() => setNoteOpen(false)} /> : null}
      {hasOutsideGap ? (
        <span
          className="chalklee-question-outside-gap-target"
          contentEditable={false}
          aria-hidden="true"
          onMouseDown={(event) => {
            event.preventDefault();
            event.stopPropagation();
            withPosition(value => {
              const size = editor.state.doc.nodeAt(value)?.nodeSize;
              const gap = size ? questionOutsideGapPosition(editor, value, size) : null;
              if (gap !== null) selectQuestionOutsideGap(editor, gap);
            });
          }}
        />
      ) : null}
    </NodeViewWrapper>
  );
}

/** One inspector per active editor, independent of the question's DOM node view. */
export function ChalkLeeQuestionProperties({ editor, context, typeCourse = null, paperContext, sourcePath, onRevealSolutions, whereabouts }: {
  editor: Editor;
  context: ChalkLeeQuestionContext;
  /** Available while answers are folded after presenting the student paper. */
  onRevealSolutions?(): void;
  /** The paper's stage and subject (初中物理), which decides the types offered. */
  typeCourse?: string | null;
  /** The paper's years, grades and citation, set in its properties or read from it. */
  paperContext?: QuestionContext & { citation?: string | null; region?: string | null };
  sourcePath?: string;
  /** For a question of the paper: the documents it is in, above its options, where they are seen without scrolling. */
  whereabouts?: ReactNode;
}) {
  const withQuestion = (action: (position: number, node: ProseMirrorNode) => void) => {
    const current = findChalkLeeQuestionContext(editor.state.doc, context.id);
    if (current) action(current.position, current.node);
  };
  const parent = editor.state.doc.resolve(Math.min(context.position, editor.state.doc.content.size)).parent;
  const paperLevel = ["doc", "box"].includes(parent.type.name);
  // The question a box numbered by its title holds alone is named by the box (例1).
  let boxQuestions = 0;
  if (parent.type.name === "box") parent.forEach(child => { if (["question", "questionGroup"].includes(child.type.name)) boxQuestions++; });
  const framedName = boxQuestions === 1 && chalkLeeNumberingFrame({ type: "box", attrs: parent.attrs }) ? context.label : undefined;
  const isGroup = context.node.type.name === "questionGroup";
  const subquestionLayout = chalkLeeSubquestionLayoutOf(context.node);
  const [fitNote, setFitNote] = useState("");
  useLayoutEffect(() => {
    if (typeof subquestionLayout !== "number" || subquestionLayout < 2) { setFitNote(""); return; }
    const paper = editor.view.dom.closest(".chalklee-paper");
    const sync = () => {
      const current = findChalkLeeQuestionContext(editor.state.doc, context.id);
      const arranged = current && arrangedQuestionAt(editor, current.position, current.node);
      setFitNote(arranged ? chalkLeeSubquestionFitNote(arranged) : "");
    };
    sync();
    paper?.addEventListener("chalklee:pagination-change", sync);
    return () => paper?.removeEventListener("chalklee:pagination-change", sync);
  }, [editor, context.id, subquestionLayout, context.node]);
  // Subquestions take their group's type, as the question bank lists them.
  const questionType = paperLevel ? chalkLeeQuestionTypeChoice(editor.state.doc, context.position, context.node, typeCourse) : undefined;
  return <QuestionSettings
    ownerNodeId={context.id}
    onRevealSolutions={onRevealSolutions}
    framedName={framedName}
    node={chalkLeeQuestionWithSolutions(editor.state.doc, context.node)}
    isGroup={isGroup}
    questionType={questionType}
    onChange={attributes => withQuestion((position, node) => editor.view.dispatch(editor.state.tr.setNodeMarkup(position, undefined, { ...node.attrs, ...attributes })))}
    restart={paperLevel && !framedName ? chalkLeeNumberRestartOffer(editor.state.doc, context.position) : null}
    onRestartChange={restart => withQuestion(position => { setChalkLeeNumberRestart(editor.view, position, restart); })}
    onTypeChange={typeName => withQuestion((position, node) => editor.view.dispatch(editor.state.tr.setNodeMarkup(position, undefined, { ...node.attrs, typeName })))}
    // Subquestions share their group's citation, year and grade.
    paperCitation={paperContext?.citation}
    yearAndGrade={paperLevel && paperContext ? questionContextOf(Array.isArray(context.node.attrs.tags) ? context.node.attrs.tags : [], context.node.attrs.citation, paperContext, context.node.attrs) : undefined}
    onYearOrGradeChange={(kind, value) => {
      if (editor.isDestroyed) return;
      const transaction = chalkLeeQuestionContextTransaction(editor.state, context.id, kind, value);
      if (!transaction) return;
      editor.view.dispatch(closeHistory(transaction));
      editor.view.dispatch(closeHistory(editor.state.tr));
    }}
    autoRegion={questionRegionFromSource(context.node.attrs, paperContext?.region, sourcePath)}
    onSourceChange={paperLevel ? patch => withQuestion((position, node) => {
      editor.view.dispatch(closeHistory(editor.state.tr.setNodeMarkup(position, undefined, { ...node.attrs, ...patch })));
      editor.view.dispatch(closeHistory(editor.state.tr));
    }) : undefined}
    role={chalkLeeQuestionTypeMark(editor.state, context.id)?.role ?? null}
    onTagsChange={change => {
      if (editor.isDestroyed) return;
      const transaction = chalkLeeQuestionTagsTransaction(editor.state, context.id, change);
      if (!transaction) return;
      editor.view.dispatch(closeHistory(transaction));
      editor.view.dispatch(closeHistory(editor.state.tr));
    }}
    onAnswerToggle={label => withQuestion(position => setQuestionChoiceAnswer(editor, position, label))}
    onRegionToggle={(region, present) => withQuestion(position => setQuestionRegion(editor, position, region, present))}
    onOptionLayoutChange={layout => withQuestion(position => setQuestionOptionLayout(editor, position, layout))}
    subquestionLayout={subquestionLayout}
    onJoinSubquestions={editor.isEditable && canJoinSubquestions(context.node) ? () => withQuestion(position => joinSubquestions(editor, position)) : undefined}
    fitNote={fitNote}
    onSubquestionLayoutChange={columns => arrangeSubquestions(editor, context.id, { columns })}
    subquestionsBesideStem={chalkLeeSubquestionsBesideStem(context.node)}
    onSubquestionsBesideStemChange={besideStem => arrangeSubquestions(editor, context.id, { besideStem })}
    onOptionAdd={() => withQuestion(position => addQuestionOption(editor, position))}
    onOptionMove={(index, direction) => withQuestion(position => moveQuestionOption(editor, position, index, direction))}
    onOptionDelete={index => withQuestion(position => deleteQuestionOption(editor, position, index))}
    onReturnToEditor={() => editor.view.focus()}
    whereabouts={paperLevel ? whereabouts : null}
  />;
}

/**
 * The question's own settings, in the same titled cards as the document properties: number, difficulty, score and
 * tags; its options; its answer and analysis; its number. The looks of every question of the document are in the
 * document properties' “样式”.
 */
function QuestionSettings({
  ownerNodeId,
  onRevealSolutions,
  framedName,
  node,
  isGroup,
  restart,
  onRestartChange,
  onChange,
  onTagsChange,
  onAnswerToggle,
  onRegionToggle,
  onOptionLayoutChange,
  subquestionLayout,
  onJoinSubquestions,
  fitNote,
  onSubquestionLayoutChange,
  subquestionsBesideStem,
  onSubquestionsBesideStemChange,
  onOptionAdd,
  onOptionMove,
  onOptionDelete,
  onReturnToEditor,
  questionType,
  onTypeChange,
  paperCitation,
  autoRegion,
  onSourceChange,
  yearAndGrade,
  onYearOrGradeChange,
  role,
  whereabouts
}: {
  ownerNodeId: string;
  onRevealSolutions?(): void;
  /** For the question a numbered box names, its name (例1): the number row only says so. */
  framedName?: string;
  node: NodeViewProps["node"];
  isGroup: boolean;
  /** Whether the numbers can begin again at this question (`restart`) or already do (`continue`). */
  restart: "restart" | "continue" | null;
  onRestartChange(restart: boolean): void;
  onChange(attributes: Record<string, unknown>): void;
  onTagsChange(change: ChalkLeeTagChange): void;
  onAnswerToggle(label: string): void;
  onRegionToggle(region: "questionAnswer" | "questionAnalysis", present: boolean): void;
  onOptionLayoutChange(layout: string): void;
  subquestionLayout: SubquestionColumns | null;
  onJoinSubquestions?(): void;
  fitNote: string;
  onSubquestionLayoutChange(columns: SubquestionColumns): void;
  /** Whether their first row goes on the stem's line; null where that is not to be chosen. */
  subquestionsBesideStem: boolean | null;
  onSubquestionsBesideStemChange(beside: boolean): void;
  onOptionAdd(): void;
  onOptionMove(index: number, direction: -1 | 1): void;
  onOptionDelete(index: number): void;
  onReturnToEditor(): void;
  /** Shown for a question of the paper, not for a subquestion. */
  questionType?: ChalkLeeQuestionTypeChoice;
  onTypeChange?(typeName: string | null): void;
  paperCitation?: string | null;
  /** Shown for a question of the paper, not for a subquestion. */
  autoRegion?: string | null;
  onSourceChange?(patch: { citation?: string | null; region?: string | null }): void;
  /** For a question of the paper: the years and grades it is tagged with, and what it takes without such tags. */
  yearAndGrade?: { own: OwnQuestionContext; auto: QuestionContext };
  onYearOrGradeChange?(kind: "year" | "grade", value: QuestionContextValue): void;
  /** What the question's type means for answering, as a 多选题 taking several letters. */
  role: QuestionTypeRole | null;
  whereabouts: ReactNode;
}) {
  const [pendingRegionDelete, setPendingRegionDelete] = useState<"questionAnswer" | "questionAnalysis" | null>(null);
  const number = node.attrs.number && typeof node.attrs.number === "object"
    ? node.attrs.number as { mode: "auto" | "fixed" | "none" | "continue"; label?: string; start?: number }
    : { mode: "auto" as const };
  const optionGroup = node.content.content.find((child) => child.type.name === "optionGroup");
  const optionItems: Array<{ label: string; preview: ReturnType<typeof chalkLeeContentPreviewParts> }> = [];
  optionGroup?.forEach((option) => optionItems.push({
    label: String(option.attrs.label ?? ""),
    preview: chalkLeeContentPreviewParts(option)
  }));
  const optionLabels = optionItems.map((option) => option.label);
  const answerNode = node.content.content.find((child) => child.type.name === "questionAnswer");
  const analysisNode = node.content.content.find((child) => child.type.name === "questionAnalysis");
  const selectedAnswers = chalkLeeChoiceAnswerLabels(answerNode?.toJSON(), optionLabels);
  const toggleRegion = (region: "questionAnswer" | "questionAnalysis", present: boolean, hasContent: boolean) => {
    if (!present) {
      setPendingRegionDelete(null);
      onRegionToggle(region, true);
      return;
    }
    if (hasContent && pendingRegionDelete !== region) {
      setPendingRegionDelete(region);
      return;
    }
    setPendingRegionDelete(null);
    onRegionToggle(region, false);
  };
  // Present, a part reads as what it says, and can be removed (asking once when it has content); absent, added.
  const regionRow = (region: "questionAnswer" | "questionAnalysis", name: string, Icon: LucideIcon, part: ProseMirrorNode | undefined) => {
    const confirming = pendingRegionDelete === region;
    if (!part) return <div className="chalklee-property-row">
      <Icon size={16} strokeWidth={1.75} aria-hidden="true" /><span>{name}</span>
      <button type="button" className="chalklee-property-action" title={`添加${name}`} onClick={() => toggleRegion(region, false, false)}>
        <Plus size={12} aria-hidden="true" />添加
      </button>
    </div>;
    const preview = chalkLeeContentPreviewParts(part);
    return <div className="chalklee-property-row chalklee-region-row">
      <Icon size={16} strokeWidth={1.75} aria-hidden="true" /><span>{name}</span>
      <ChalkLeeContentPreview parts={preview} empty="未填写" />
      <button type="button" className={`chalklee-property-action danger${confirming ? " confirm" : " icon"}`} title={`删除${name}`} aria-label={confirming ? `确认删除${name}` : `删除${name}`}
        onClick={() => toggleRegion(region, true, preview.length > 0)}>
        {confirming ? "确认删除" : <Trash2 size={13} aria-hidden="true" />}
      </button>
    </div>;
  };
  return (
    <div
      className="chalklee-question-settings chalklee-question-settings-panel chalklee-selection-properties"
      data-question-settings-owner={ownerNodeId}
      role="group"
      aria-label={isGroup ? "题组属性" : "题目属性"}
      contentEditable={false}
      onPointerDown={(event) => event.stopPropagation()}
      onMouseDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setPendingRegionDelete(null);
        onReturnToEditor();
      }
    }}>
      <section className="chalklee-property-group" aria-label="常用设置">
        <div className="chalklee-property-card">
          {questionType && onTypeChange ? <div className="chalklee-property-row">
            <Shapes size={16} strokeWidth={1.75} aria-hidden="true" /><span>题型</span>
            <AppSelect className="chalklee-property-select" label="题型" menuWidth="fit" menuAlign="end" value={questionType.own ? questionType.shown : ""}
              onChange={value => onTypeChange(value || null)}
              options={[
                { value: "", label: questionType.own ? "自动识别" : questionType.auto },
                ...questionType.choices.filter(name => questionType.own || name !== questionType.auto).map(name => ({ value: name, label: name }))
              ]} />
          </div> : null}
          <div className="chalklee-property-row">
            <Gauge size={16} strokeWidth={1.75} aria-hidden="true" /><span>难度</span>
            <AppSelect className="chalklee-property-select" label="题目难度" menuWidth="fit" menuAlign="end" value={node.attrs.difficulty ?? ""} onChange={value => onChange({ difficulty: value || null })}
            options={[{ value: "", label: "未设置" }, ...CHALKLEE_DIFFICULTIES.map(value => ({ value, label: CHALKLEE_DIFFICULTY_LABELS[value] }))]} />
          </div>
          <div className="chalklee-property-row">
            <Award size={16} strokeWidth={1.75} aria-hidden="true" /><span>分值</span>
            <span className="chalklee-paper-number-input chalklee-property-input"><input aria-label="题目分值" type="number" min="0" step="0.5" value={node.attrs.score ?? ""} placeholder="—"
              onChange={event => onChange({ score: event.target.value === "" ? null : Math.max(0, Number(event.target.value)) })} /><small>分</small></span>
          </div>
          {yearAndGrade && onYearOrGradeChange ? <ChalkLeeQuestionContextRows own={yearAndGrade.own} auto={yearAndGrade.auto} onChange={onYearOrGradeChange} /> : null}
          {onSourceChange ? <ChalkLeeRegionRow value={node.attrs.region} auto={autoRegion}
            onChange={region => onSourceChange({ region })} /> : null}
          {onSourceChange ? <ChalkLeeCitationField value={typeof node.attrs.citation === "string" ? node.attrs.citation : null} inherited={paperCitation} empty="未设置" label="题目出处"
            title="单独填写的出处印在题号后面，如 2018 蛟川二模" onChange={citation => onSourceChange({ citation })} /> : null}
          {/* Year and grade tags show as the rows above. */}
          <ChalkLeeQuestionTags tags={(Array.isArray(node.attrs.tags) ? node.attrs.tags as string[] : []).filter(tag => !yearAndGrade || !isQuestionContextTag(tag))} isGroup={isGroup}
            onChange={onTagsChange} icon={<Tag size={16} strokeWidth={1.75} aria-hidden="true" />} />
        </div>
      </section>
      {/* How this document numbers the question, next after the question's own properties above. Those go with it into
          the bank and other documents; a number is given again there. Its own group so options do not push it out of
          sight, the row named for what it sets, not the group's name again. */}
      <section className="chalklee-property-group" aria-label="题号">
        <header>题号</header>
        <div className="chalklee-property-card">
          <div className="chalklee-property-row">
            <Hash size={16} strokeWidth={1.75} aria-hidden="true" /><span>编号方式</span>
            {framedName ? <AppSelect className="chalklee-property-select" label="题号方式" value="frame" disabled onChange={() => undefined}
              title="由外面的框按标题编号，可在排版中关闭“单独编号”" options={[{ value: "frame", label: `${framedName}（框的编号）` }]} />
            : <AppSelect className="chalklee-property-select" label="题号方式" menuWidth="fit" menuAlign="end" value={number.mode} onChange={value => {
              const mode = value as "auto" | "fixed" | "none" | "continue";
              onChange({ number: chalkLeeNumberKeepingStart(mode === "fixed" ? { mode, label: number.label || "1" } : { mode }, number) });
            }} options={[{ value: "auto", label: "自动编号" }, { value: "fixed", label: "手动编号" }, { value: "none", label: "不显示" },
              // A reading passage's questions run on from the paper's numbers.
              ...isGroup ? [{ value: "continue", label: "小题接着编号" }] : []]} />}
          </div>
          {!framedName && number.mode === "fixed" ? <div className="chalklee-property-row">
            <TextCursorInput size={16} strokeWidth={1.75} aria-hidden="true" /><span>编号</span>
            <span className="chalklee-paper-number-input chalklee-property-input"><input aria-label="题目编号" value={number.label ?? ""} onChange={event => onChange({ number: chalkLeeNumberKeepingStart({ mode: "fixed", label: event.target.value }, number) })} /></span>
          </div> : null}
          {restart ? <div className="chalklee-property-row">
            <ListStart size={16} strokeWidth={1.75} aria-hidden="true" /><span>从 {number.start ?? 1} 重新编号</span>
            <SettingsSwitch label={`从 ${number.start ?? 1} 重新编号`} checked={restart === "continue"} onChange={onRestartChange} />
          </div> : null}
        </div>
      </section>
      {/* Answers belong to the question, not to its options: a group of their own, before the options' list. */}
      <section className="chalklee-property-group" aria-label="答案与解析">
        {onRevealSolutions ? <div className="chalklee-property-card">
          <button type="button" className="chalklee-property-row chalklee-property-link" aria-expanded={false} onClick={onRevealSolutions}>
            <CircleCheck size={16} strokeWidth={1.75} aria-hidden="true" /><span>答案与解析</span><small>展开</small><ChevronDown size={14} aria-hidden="true" />
          </button>
        </div> : <>
          <header>答案与解析</header>
          <div className="chalklee-property-card">
            {optionLabels.length ? (
              <div className="chalklee-property-row chalklee-answer-picker" role="group" aria-label="正确答案">
                <SquareCheck size={16} strokeWidth={1.75} aria-hidden="true" /><span>正确答案{chalkLeeChoiceAnswerIsMultiple(role, selectedAnswers) ? "（可多选）" : ""}</span>
                <span className="chalklee-answer-picker-options">
                  {optionLabels.map((label) => (
                    <button key={label} type="button" aria-pressed={selectedAnswers.includes(label.toLocaleUpperCase())}
                      onClick={() => onAnswerToggle(label)}>{label}</button>
                  ))}
                </span>
              </div>
            ) : null}
            {answerNode || !answeredByParts(node) ? regionRow("questionAnswer", "答案", CircleCheck, answerNode) : null}
            {regionRow("questionAnalysis", "解析", MessageSquareText, analysisNode)}
          </div>
        </>}
      </section>
      {whereabouts}
      {subquestionLayout || onJoinSubquestions ? <section className="chalklee-property-group" aria-label="小题">
        <header>小题</header>
        <div className="chalklee-property-card">
          {subquestionLayout ? <div className="chalklee-property-row">
            <ListOrdered size={16} strokeWidth={1.75} aria-hidden="true" /><span>排列</span>
            <AppSelect className="chalklee-property-select" label="小题排列" menuWidth="fit" menuAlign="end" value={String(subquestionLayout)}
              onChange={value => onSubquestionLayoutChange(Number(value) as SubquestionColumns)}
              options={CHALKLEE_SUBQUESTION_LAYOUTS.map(({ value, label }) => ({ value: String(value), label }))} />
          </div> : null}
          {subquestionsBesideStem !== null ? <div className="chalklee-property-row">
            <WrapText size={16} strokeWidth={1.75} aria-hidden="true" /><span>题干</span>
            <AppSelect className="chalklee-property-select" label="题干的位置" menuWidth="fit" menuAlign="end" value={String(subquestionsBesideStem)}
              onChange={value => onSubquestionsBesideStemChange(value === "true")}
              options={CHALKLEE_SUBQUESTION_STEMS.map(({ beside, label }) => ({ value: String(beside), label }))} />
          </div> : null}
          {onJoinSubquestions ? <button type="button" className="chalklee-property-row chalklee-property-link" title={joinPartsTitle} onClick={onJoinSubquestions}>
            <ListCollapse size={16} strokeWidth={1.75} aria-hidden="true" /><span>合回题干</span>
          </button> : null}
        </div>
        {fitNote ? <small className="chalklee-columns-note">{fitNote}</small> : null}
      </section> : null}
      {optionGroup ? <section className="chalklee-property-group" aria-label="选项">
        <header>选项</header>
        <div className="chalklee-property-card">
          <div className="chalklee-property-row">
            <LayoutGrid size={16} strokeWidth={1.75} aria-hidden="true" /><span>排列</span>
            <AppSelect className="chalklee-property-select" label="选项排列" menuWidth="fit" menuAlign="end" value={optionGroup.attrs.layout ?? "auto"} onChange={onOptionLayoutChange}
              options={CHALKLEE_OPTION_LAYOUTS} />
          </div>
          {optionItems.map((option, index) => (
            <div key={`${option.label}-${index}`} className="chalklee-property-row chalklee-option-row" role="group" aria-label={`选项 ${option.label}`}>
              <strong>{option.label}</strong>
              <ChalkLeeContentPreview parts={option.preview} empty="待填写选项" />
              <button type="button" title={`上移选项 ${option.label}`} aria-label={`上移选项 ${option.label}`} disabled={index === 0} onClick={() => onOptionMove(index, -1)}><ArrowUp size={12} /></button>
              <button type="button" title={`下移选项 ${option.label}`} aria-label={`下移选项 ${option.label}`} disabled={index === optionItems.length - 1} onClick={() => onOptionMove(index, 1)}><ArrowDown size={12} /></button>
              <button type="button" className="danger" title={`删除选项 ${option.label}`} aria-label={`删除选项 ${option.label}`} disabled={optionItems.length <= 2} onClick={() => onOptionDelete(index)}><Trash2 size={12} /></button>
            </div>
          ))}
          <button type="button" className="chalklee-property-row chalklee-property-link chalklee-option-add" disabled={optionItems.length >= 8} onClick={onOptionAdd}>
            <Plus size={16} strokeWidth={1.75} aria-hidden="true" /><span>添加选项</span>
          </button>
        </div>
      </section> : null}
    </div>
  );
}

function formatQuestionLabel(number: unknown, isGroup: boolean) {
  if (number && typeof number === "object" && "mode" in number) {
    const value = number as { mode: string; label?: string };
    if (value.mode === "fixed" && value.label) return chalkLeeQuestionNumberName(value.label, isGroup);
    if (value.mode === "none") return isGroup ? "题组" : "题目";
  }
  return isGroup ? "题组" : "自动编号题";
}

/** A group may leave its numbers to its subquestions (`continue`); a question reads that as automatic. */
function questionNumberMode(number: unknown, isGroup: boolean): "auto" | "fixed" | "none" | "continue" {
  if (number && typeof number === "object" && "mode" in number) {
    const mode = (number as { mode?: unknown }).mode;
    if (mode === "fixed" || mode === "none") return mode;
    if (mode === "continue" && isGroup) return mode;
  }
  return "auto";
}

/**
 * Where a part added from the margin will appear, in the question's own (unzoomed) pixels: options
 * after the stem or the last option, an answer before the analysis, a note or room under everything, otherwise the end of the question. Answers kept elsewhere (at the end of the paper, or in
 * a group's summary) have no preview.
 */
function chalkLeeAddPreviewTop(question: HTMLElement | null, part: "subQuestionList" | "optionGroup" | "questionAnswer" | "questionAnalysis" | "note" | "room", solutionElsewhere: boolean) {
  const content = question?.querySelector<HTMLElement>(":scope > .chalklee-question-object-content > [data-node-view-content-react]");
  if (!question || !content || solutionElsewhere || question.parentElement?.closest(".chalklee-question-object")) return null;
  const box = question.getBoundingClientRect();
  const scale = box.height / (question.offsetHeight || 1) || 1;
  const offset = (y: number) => Math.round((y - box.top) / scale);
  const visible = [...content.children].filter((child): child is HTMLElement => child instanceof HTMLElement && child.getClientRects().length > 0);
  const summary = visible.find(child => child.classList.contains("chalklee-group-solution"));
  const own = visible.filter(child => !child.classList.contains("chalklee-group-solution"));
  const below = (element: HTMLElement | undefined) => element ? offset(element.getBoundingClientRect().bottom) + 4 : null;
  const options = own.find(child => child.matches("[data-chalklee-options]"));
  if (part === "subQuestionList") return below(own.find(child => child.matches("[data-chalklee-subquestions]")) ?? own[0]);
  if (part === "optionGroup") return below(options ?? own[0]);
  // A note and room go under everything the question shows, its answers included.
  if (part === "note" || part === "room") return below(visible.at(-1));
  const analysis = part === "questionAnswer" ? own.find(child => child.dataset.chalkleeRegion === "analysis") : undefined;
  const before = analysis ?? summary;
  if (before) return offset(before.getBoundingClientRect().top) - 4;
  return below(own.at(-1));
}

const STICKY_TOP_GAP = 8;
const STICKY_BOTTOM_GAP = 4;

/**
 * Unscaled vertical offset (in paper px) that pins the active question bar near the top of the
 * scroll area once a tall question's top border scrolls out of view, stopping before the question
 * ends and stepping past any clipped inter-page gap.
 */
export function chalkLeeStickyBarOffset({
  naturalTop,
  barHeight,
  questionBottom,
  viewportTop,
  zoom,
  pageGaps = []
}: {
  naturalTop: number;
  barHeight: number;
  questionBottom: number;
  viewportTop: number;
  zoom: number;
  pageGaps?: ReadonlyArray<{ top: number; bottom: number }>;
}): number {
  if (zoom <= 0 || barHeight <= 0) return 0;
  const pinTop = viewportTop + STICKY_TOP_GAP;
  if (naturalTop >= pinTop) return 0;
  const maxTop = questionBottom - barHeight - STICKY_BOTTOM_GAP;
  if (maxTop <= naturalTop) return 0;
  let targetTop = Math.min(pinTop, maxTop);
  for (const gap of pageGaps) {
    if (targetTop < gap.bottom && targetTop + barHeight > gap.top) {
      targetTop = Math.min(gap.bottom + 6, maxTop);
      break;
    }
  }
  return targetTop > naturalTop ? Math.round(((targetTop - naturalTop) / zoom) * 10) / 10 : 0;
}

/** Finds the inter-page gaps adjacent to `y` in O(log N) DOM reads so long books stay cheap on scroll. */
function chalkLeeNearbyPageGaps(paper: HTMLElement, y: number): Array<{ top: number; bottom: number }> {
  const sheets = paper.querySelectorAll<HTMLElement>(".chalklee-paper-sheet");
  if (sheets.length < 2) return [];
  let low = 0, high = sheets.length - 1;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (sheets[mid].getBoundingClientRect().bottom < y) low = mid + 1;
    else high = mid;
  }
  const gaps: Array<{ top: number; bottom: number }> = [];
  for (let i = Math.max(0, low - 1); i <= Math.min(sheets.length - 2, low); i++) {
    const prevBottom = sheets[i].getBoundingClientRect().bottom;
    const nextTop = sheets[i + 1].getBoundingClientRect().top;
    if (nextTop > prevBottom) gaps.push({ top: prevBottom, bottom: nextTop });
  }
  return gaps;
}
