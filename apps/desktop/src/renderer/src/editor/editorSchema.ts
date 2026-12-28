import { ChalkLeeImagePairsExtension } from "./imagePairs";
import { ChalkLeeBlockAlignExtension } from "./blockAlign";
import { ChalkLeeGroupSolutionsExtension } from "./groupSolutions";
import { Extension, Mark } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { TextStyle } from "@tiptap/extension-text-style";
import Underline from "@tiptap/extension-underline";
import { chalkLeeSpanFontFamily } from "@chalklee/format";
import { CHALKLEE_DOTS_STYLE, CHALKLEE_WAVY_STYLE } from "../../../shared/document/textMarks";
import { chalkLeeToggleBold } from "./boldToggle";
import Superscript from "@tiptap/extension-superscript";
import Subscript from "@tiptap/extension-subscript";
import { ChalkLeeBlankNode, ChalkLeeBlockMathNode, ChalkLeeDividerNode, ChalkLeeDocumentNode, ChalkLeeGraphicNode, ChalkLeeHeadingNode, ChalkLeeImageNode, ChalkLeeInlineImageNode, ChalkLeeInlineMathNode, ChalkLeePageBreakNode, ChalkLeeParagraphNode } from "./extensions/nodes";
import { ChalkLeePaginationGapsExtension } from "./extensions/pageGaps";
import { ChalkLeeFrontSpacerExtension } from "./extensions/frontSpacer";
import { ChalkLeeOptionAuthoringExtension } from "./extensions/optionAuthoring";
import { ChalkLeeQuestionRegionAuthoringExtension } from "./extensions/regionAuthoring";
import { ChalkLeeEmptyRegionExtension, ChalkLeeQuestionOutsideKeyboardExtension, ChalkLeeRegionStyleExtension, ChalkLeeStableIdExtension, chalkLeeStructuralExtensions } from "./extensions/questionNodes";
import { ChalkLeeQuestionCitationExtension } from "./questionCitations";
import { ChalkLeeMathPunctuationExtension } from "./mathPunctuation";
import { ChalkLeeTableCellNode, ChalkLeeTableNode, ChalkLeeTableRowNode } from "./extensions/tableNodes";
import { ChalkLeeTableKeyboardExtension } from "./extensions/tableCommands";
import { ChalkLeeBoxKeyboardExtension, ChalkLeeBoxNode, ChalkLeeBoxStyleExtension } from "./extensions/boxNodes";
import { ChalkLeeBlankTypingExtension } from "./blankTyping";
import { ChalkLeeBlankOwnAnswersExtension } from "./blankOwnAnswers";
import { ChalkLeeAnswerLineKeysExtension } from "./answerLineKeys";
import { ChalkLeeBlankRoomCaretExtension } from "./blankRoomCaret";
import { ChalkLeeEqualsExtension } from "./equalsLayout";
import { ChalkLeeTabStopsExtension } from "./tabStops";
import { ChalkLeeQuestionFieldKeyboardExtension, ChalkLeeQuestionFieldSelectAllExtension } from "./questionFieldKeyboard";
import { ChalkLeeFindReplaceExtension } from "./findReplace";
import { ChalkLeeSearchHighlightExtension } from "./searchHighlight";
import { ChalkLeeSelectedObjectsExtension } from "./selectedObjects";
import { ChalkLeeReviewMarkerExtension } from "./reviewMarkers";
import { ChalkLeeTidyExtension } from "./tidyMode";
import { ChalkLeeWaitingAnswerExtension } from "./waitingAnswerActions";
import { ChalkLeeAutoNumberExtension } from "./autoNumbers";
import { ChalkLeeTitleAcrossExtension } from "./titleAcross";
import { ChalkLeeColumnStartExtension } from "./columnStart";
import { ChalkLeeQuestionStripesExtension } from "./questionStripes";
import { ChalkLeeTransientAnswerSpaceExtension } from "./transientAnswerSpace";
import { ChalkLeeOutputAppendixEntryNode, ChalkLeeOutputAppendixNode, ChalkLeeSolutionsAppendixExtension } from "./solutionsAppendix";
import { ChalkLeeQuestionTypeExtension } from "./questionTypeMarks";
import { ChalkLeeAnswerBracketExtension } from "./answerBrackets";
import { ChalkLeeFixedNumberRunsExtension } from "./fixedNumberRuns";
import { ChalkLeeUnknownAttrsExtension } from "./unknownAttrs";
import { ChalkLeeQuestionCategoryCursor } from "./questionCategoryCursor";
import { ChalkLeeBlockStyleKeysExtension } from "./blockStyleKeys";
import { ChalkLeePastePlacement } from "./pastePlacement";

const ChalkLeeTextStyle = TextStyle.extend({
  addAttributes() {
    return {
      fontFamily: { default: null },
      fontSizePt: { default: null },
      color: { default: null },
      backgroundColor: { default: null },
      // "normal": not bold where the text would be by default, as in a heading.
      fontWeight: { default: null, parseHTML: element => /^(normal|400)$/.test(element.style.fontWeight) ? "normal" : null },
      // "dot": 着重号, a dot under each character.
      emphasis: { default: null, parseHTML: element => /dot|circle/.test(element.style.textEmphasisStyle) ? "dot" : null }
    };
  },
  renderHTML({ HTMLAttributes }) {
    const styles = [
      HTMLAttributes.fontFamily ? `font-family:${chalkLeeSpanFontFamily(HTMLAttributes.fontFamily)}` : "",
      HTMLAttributes.fontSizePt ? `font-size:${HTMLAttributes.fontSizePt}pt` : "",
      HTMLAttributes.color ? `color:${HTMLAttributes.color}` : "",
      HTMLAttributes.backgroundColor ? `background-color:${HTMLAttributes.backgroundColor}` : "",
      HTMLAttributes.fontWeight === "normal" ? "font-weight:normal" : "",
      HTMLAttributes.emphasis === "dot" ? CHALKLEE_DOTS_STYLE : ""
    ].filter(Boolean).join(";");
    return ["span", styles ? { style: styles } : {}, 0];
  }
});

/** An underline, straight or a 波浪线. Underlining words with a 波浪线 makes it straight; it comes off from there. */
const ChalkLeeUnderline = Underline.extend({
  addAttributes: () => ({
    style: {
      default: null, parseHTML: element => element.style.textDecorationStyle === "wavy" ? "wavy" : null,
      renderHTML: attributes => attributes.style === "wavy" ? { style: CHALKLEE_WAVY_STYLE } : {}
    }
  }),
  addCommands() {
    return { ...this.parent?.(), toggleUnderline: () => ({ commands }) => commands.toggleMark(this.name, { style: null }) };
  }
});

/** ⌘B toggles bold by what the teacher sees, so a heading, bold by default, can be made normal too. */
const ChalkLeeBoldShortcut = Extension.create({
  name: "chalkLeeBoldShortcut",
  // Ahead of the bold mark's own shortcut.
  priority: 1000,
  addKeyboardShortcuts() {
    const toggle = () => chalkLeeToggleBold(this.editor.state, this.editor.view.dispatch);
    return { "Mod-b": toggle, "Mod-B": toggle };
  }
});

const ChalkLeeLink = Mark.create({
  name: "link",
  inclusive: false,
  addAttributes: () => ({ href: { default: "" }, title: { default: null } }),
  parseHTML: () => [{ tag: "a[href]" }],
  renderHTML: ({ HTMLAttributes }) => ["a", { href: HTMLAttributes.href, title: HTMLAttributes.title, rel: "noopener noreferrer" }, 0]
});

const ChalkLeeSelectionCleanup = Extension.create({
  name: "chalkLeeSelectionCleanup",
  onBeforeCreate({ editor }) {
    editor.on("mount", () => {
      const view = editor.view;
      editor.once("unmount", () => {
        // prosemirror-view 1.43 can leave this document listener installed
        // after a node selection. It retains the view and the paper it edited.
        const input = (view as { input?: { hideSelectionGuard?: (() => void) | null } }).input;
        if (input?.hideSelectionGuard) {
          view.dom.ownerDocument.removeEventListener("selectionchange", input.hideSelectionGuard);
          input.hideSelectionGuard = null;
        }
      });
    });
  }
});

export const chalkLeeExtensions = [
  ChalkLeeSelectionCleanup,
  StarterKit.configure({
    document: false,
    paragraph: false,
    heading: false,
    blockquote: false,
    bulletList: false,
    orderedList: false,
    listItem: false,
    listKeymap: false,
    codeBlock: false,
    code: false,
    horizontalRule: false,
    link: false,
    underline: false,
    trailingNode: false
  }),
  ChalkLeeUnderline,
  ChalkLeeBoldShortcut,
  ChalkLeeBlockStyleKeysExtension,
  ChalkLeeQuestionCategoryCursor,
  ChalkLeeUnknownAttrsExtension,
  ChalkLeeDocumentNode,
  ChalkLeeParagraphNode,
  ChalkLeeHeadingNode,
  ChalkLeeImageNode,
  ChalkLeeInlineImageNode,
  ChalkLeeGraphicNode,
  ChalkLeeBlockMathNode,
  ChalkLeeInlineMathNode,
  ChalkLeeBlankNode,
  ChalkLeeBlankTypingExtension,
  ChalkLeeBlankOwnAnswersExtension,
  ChalkLeePageBreakNode,
  ChalkLeeDividerNode,
  ChalkLeeAnswerLineKeysExtension,
  ChalkLeeBlankRoomCaretExtension,
  ChalkLeeTableNode,
  ChalkLeeTableRowNode,
  ChalkLeeTableCellNode,
  ChalkLeeBoxNode,
  ChalkLeeBoxStyleExtension,
  ChalkLeeBoxKeyboardExtension,
  ...chalkLeeStructuralExtensions,
  ChalkLeeStableIdExtension,
  ChalkLeeRegionStyleExtension,
  ChalkLeeEmptyRegionExtension,
  ChalkLeeQuestionCitationExtension,
  ChalkLeeMathPunctuationExtension,
  ChalkLeeImagePairsExtension,
  ChalkLeeBlockAlignExtension,
  ChalkLeeGroupSolutionsExtension,
  ChalkLeeOptionAuthoringExtension,
  ChalkLeeQuestionRegionAuthoringExtension,
  ChalkLeeQuestionOutsideKeyboardExtension,
  ChalkLeeTableKeyboardExtension,
  ChalkLeePastePlacement,
  ChalkLeeTabStopsExtension,
  ChalkLeeEqualsExtension,
  ChalkLeeQuestionFieldKeyboardExtension,
  ChalkLeeQuestionFieldSelectAllExtension,
  ChalkLeeFindReplaceExtension,
  ChalkLeePaginationGapsExtension,
  ChalkLeeFrontSpacerExtension,
  ChalkLeeSearchHighlightExtension,
  ChalkLeeSelectedObjectsExtension,
  ChalkLeeReviewMarkerExtension,
  ChalkLeeTidyExtension,
  ChalkLeeWaitingAnswerExtension,
  ChalkLeeAutoNumberExtension,
  ChalkLeeTitleAcrossExtension,
  ChalkLeeColumnStartExtension,
  ChalkLeeQuestionStripesExtension,
  ChalkLeeTransientAnswerSpaceExtension,
  ChalkLeeOutputAppendixNode,
  ChalkLeeOutputAppendixEntryNode,
  ChalkLeeSolutionsAppendixExtension,
  ChalkLeeAnswerBracketExtension,
  ChalkLeeQuestionTypeExtension,
  ChalkLeeFixedNumberRunsExtension,
  ChalkLeeTextStyle,
  Superscript,
  Subscript,
  ChalkLeeLink
];
