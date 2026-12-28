import type { Editor } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import type { Transaction } from "@tiptap/pm/state";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BookOpen, Check, EyeOff, Files, Grid3x3, Hash, ImageIcon, ImagePlus, MoveHorizontal, Square, Type } from "lucide-react";
import {
  chalkLeeCoverLook, chalkLeeCoverPicture, chalkLeeHeaderFooter, chalkLeeRunningLineVisible, chalkLeeRunningLook, chalkLeeTocLook,
  type ChalkLeeCoverStyle, type ChalkLeePageAppearance, type ChalkLeePageNumberStyle, type ChalkLeeRunningLineStyle, type ChalkLeeRunningSlot, type ChalkLeeTableOfContentsStyle, type ChalkLeeTextAppearance
} from "@chalklee/format";
import {
  CHALKLEE_COVER_PRESETS, CHALKLEE_RUNNING_PRESETS, CHALKLEE_TOC_PRESETS, chalkLeeCurrentCoverPreset, chalkLeeCurrentRunningPreset, chalkLeeCurrentTocPreset
} from "../../../shared/document/paperPresets";
import { AppSelect } from "../ui/AppSelect";
import { SettingsSwitch } from "../settings/settingsControls";
import { ChalkLeeStyleAsk } from "./ChalkLeeBoxProperties";
import { useLookHover } from "./ChalkLeeLayoutGallery";
import { ChalkLeeLookChoices, type ChalkLeeLookColour } from "./ChalkLeeLookStrip";
import { chalkLeeInColour, chalkLeeLookPalette, chalkLeeMainColour } from "../../../shared/document/palettes";
import { CHALKLEE_DECORATION_PRESETS, chalkLeeDecorationPresetOf, chalkLeeDecorationPresetSample, chalkLeeDecorationPresetSampleOf, chalkLeeDecorationPresetSettings, chalkLeeDecorationPresetsReplaced } from "../../../shared/document/decorationPresets";
import { chalkLeeDecorationItems, chalkLeeDrawingSettings, chalkLeeDrawingTurns, type ChalkLeeDecorationEven, type ChalkLeeDecorationItem, type ChalkLeeDecorationPages } from "../../../shared/document/pageDrawings";
import {
  CHALKLEE_SEAL_FIELDS, CHALKLEE_SEAL_LOOKS, CHALKLEE_SEAL_STANDARD, CHALKLEE_WATERMARK_MAX_LENGTH, chalkLeeSealOf, chalkLeeWatermarkBox, chalkLeeWatermarkOf, isChalkLeeSeal, isChalkLeeWatermark,
  type ChalkLeeSeal, type ChalkLeeSealLook, type ChalkLeeWatermark
} from "../../../shared/document/paperMarks";
import { ChalkLeeStyleColor } from "./ChalkLeeStyleColor";
import { ChalkLeeContentsSettings, ChalkLeePageNumberColours, ChalkLeeRunningWords } from "./ChalkLeePaperElementWords";
import { ChalkLeeContentsWords } from "./ChalkLeeTableOfContents";
import { chalkLeeEditorOmittedHeadings, chalkLeeTocListingTransaction } from "./tableOfContents";
import { chalkLeeWatermarkImage } from "./watermarkImage";
import { chalkLeeCssDeclarations, chalkLeePageDecorationArea, chalkLeePageDecorationPicture, chalkLeePageSize, type ChalkLeeCitationStyle, type ChalkLeeDifficultyStyle, type ChalkLeePageDecoration } from "@chalklee/format";
import { CHALKLEE_CITATION_LOOKS, chalkLeeCitationStyleSettled, printedCitation, type ChalkLeeCitationLook } from "../../../shared/document/citation";
import { CHALKLEE_DIFFICULTY_COLORS, CHALKLEE_DIFFICULTY_LOOKS, chalkLeeDifficultyStep, chalkLeeDifficultyStyleSettled, printedDifficulty, type ChalkLeeDifficultyLook } from "../../../shared/document/printedDifficulty";
import { chalkLeeTint } from "../../../shared/document/colorTint";
import { chalkLeePageDecorationsFull, chalkLeePagePictureOf, type ChalkLeeDecorationChange } from "../../../shared/document/pagePictures";
import { useChalkLeeInspector } from "./inspectorContext";
import type { ChalkLeeEditorLayout } from "./layoutAppearance";
import {
  chalkLeeCoverStyleTransaction, chalkLeePageNumberPlaceTransaction, chalkLeePageNumberSlot, chalkLeePageNumberTransaction, chalkLeeRunningFirstPageTransaction, chalkLeeRunningStyleTransaction, chalkLeeSealDecorations, chalkLeeSealTransaction, chalkLeeTocStyleTransaction, chalkLeeTocTransaction,
  chalkLeeDecorationPresetDecorations, chalkLeeDecorationPresetTransaction, chalkLeeCitationStyleTransaction, chalkLeeDifficultyStyleTransaction, chalkLeePageDecorationTransaction, chalkLeeWatermarkTransaction,
  type ChalkLeePaperElement, type ChalkLeePaperStylePreview
} from "./paperElements";

const NAMES: Record<ChalkLeePaperElement, string> = { cover: "封面", toc: "目录", header: "页眉", footer: "页脚", seal: "密封线", watermark: "水印", decoration: "装饰", citations: "题目出处", difficulty: "题目难度" };
const DECORATION_ASKS = ["四角加淡雅的花边", "页面顶部加一条波浪装饰带", "左右页边画细竖条纹"] as const;
const PAGE_NUMBER_LOOKS: readonly (readonly [ChalkLeePageNumberStyle["look"] | "plain", string])[] = [["plain", "普通"], ["circle", "实心圆"], ["ring", "圆圈"], ["square", "方块"], ["pill", "胶囊"], ["halo", "双圈"], ["oval", "椭圆"]];
/** Where the page number stands: across the body, or in the outer margin beside it (a book's even pages' left). */
const PAGE_NUMBER_PLACES: readonly (readonly [ChalkLeeRunningSlot, string])[] = [["left", "左"], ["center", "中"], ["right", "右"], ["outer", "页边"]];

const SEAL_PAGES = [{ value: "first", label: "第一页" }, { value: "odd", label: "单数页" }, { value: "all", label: "每页" }];

/**
 * The style of a cover, contents, header, footer or seal selected on the paper: described to ChalkLee AI or chosen
 * from the presets, which change its look and keep its words.
 */
export function ChalkLeePaperElementProperties({ editor, layout, element, onPreview, on = true, onSwitch, picture = null, onPicture, differentOddEven = false, onDifferentOddEven }: {
  editor: Editor;
  layout: ChalkLeeEditorLayout;
  element: ChalkLeePaperElement;
  /** On the 装饰 page: the drawing chosen, by its place among the page's drawings, framed on the paper if a picture. */
  picture?: number | null;
  onPicture?(index: number | null): void;
  onPreview(preview: ChalkLeePaperStylePreview | null): void;
  /** Whether it is on the paper; off, its page offers only to turn it on. */
  on?: boolean;
  /** 排版 and a template: its switch, first on its page. */
  onSwitch?(on: boolean): void;
  /** The page's 奇偶页不同, the paper settings' switch too: a header and footer is where it is looked for as well. */
  differentOddEven?: boolean;
  onDifferentOddEven?(on: boolean): void;
}) {
  // Nothing stays previewed once this panel is gone; debounce hover so sweeping thumbnails does not thrash the paper.
  const previewRef = useRef(onPreview);
  previewRef.current = onPreview;
  useEffect(() => () => previewRef.current(null), []);
  const thumbHover = useLookHover(useCallback((preview: ChalkLeePaperStylePreview | null) => previewRef.current(preview), []));
  const inspector = useChalkLeeInspector();
  const apply = (transaction: Transaction | null) => {
    if (!transaction) return;
    editor.view.dispatch(closeHistory(transaction));
    editor.view.dispatch(closeHistory(editor.state.tr));
  };
  const headerFooter = chalkLeeHeaderFooter({ headerFooter: layout.headerFooter });
  const page = editor.state.doc.attrs.runtimePage as ChalkLeePageAppearance, body = editor.state.doc.attrs.runtimeBody as ChalkLeeTextAppearance;
  const seal = element === "seal" ? chalkLeeSealOf(layout.pageDecorations) : null;
  const sealPreview = (change: Partial<ChalkLeeSeal>): ChalkLeePaperStylePreview | null => {
    const decorations = chalkLeeSealDecorations(editor.state, change);
    return decorations ? { element: "seal", decorations } : null;
  };

  // The difficulty in each look, in its colour or, for a label without one, the template's main colour.
  const difficulty: ChalkLeeDifficultyStyle = layout.difficultyStyle ?? {};
  const difficultyLook = difficulty.look ?? "stars";
  const mainColour = chalkLeeCssDeclarations((editor.state.doc.attrs.runtimeDesign as { css?: string } | null)?.css, [":root"]).get("--design-primary")?.trim();
  const mainShown = /^#[0-9a-f]{6}$/i.test(mainColour ?? "") ? mainColour! : "#113264";
  const tagColour = difficulty.color ?? mainShown;
  const byLevel = difficulty.colorBy === "level";
  // The citations likewise: brackets in the words' colour, small ones grey, a label or outline the main colour.
  const citation: ChalkLeeCitationStyle = layout.citationStyle ?? {};
  const citationLook = citation.look ?? "paren";
  const citationShown = (look: ChalkLeeCitationLook) => citation.color ?? (look === "tag" || look === "outline" ? mainShown : look === "small" ? "#60646c" : null);

  // A watermark is its words or picture: what it shows is chosen first, then how it is drawn.
  const thumbs = element === "watermark" || element === "decoration" ? []
    : element === "citations"
    ? CHALKLEE_CITATION_LOOKS.map(look => ({
        id: look.id, name: look.name, current: citationLook === look.id,
        picture: <CitationThumb look={look.id} colour={citationShown(look.id) ?? "#1c2024"} />,
        preview: { element: "citations", style: chalkLeeCitationStyleSettled({ ...citation, look: look.id }) } as ChalkLeePaperStylePreview,
        pick: () => apply(chalkLeeCitationStyleTransaction(editor.state, { ...citation, look: look.id }))
      }))
    : element === "difficulty"
    ? CHALKLEE_DIFFICULTY_LOOKS.map(look => ({
        id: look.id, name: look.name, current: difficultyLook === look.id,
        picture: <DifficultyThumb look={look.id} colour={byLevel ? null : look.id === "tag" ? tagColour : difficulty.color ?? "#1c2024"} />,
        preview: { element: "difficulty", style: chalkLeeDifficultyStyleSettled({ ...difficulty, look: look.id }) } as ChalkLeePaperStylePreview,
        pick: () => apply(chalkLeeDifficultyStyleTransaction(editor.state, { ...difficulty, look: look.id }))
      }))
    : element === "seal"
    ? CHALKLEE_SEAL_LOOKS.map(look => ({
        id: look.id, name: look.name, current: seal?.look === look.id,
        picture: <SealThumb look={look.id} seal={seal ?? CHALKLEE_SEAL_STANDARD} />,
        preview: sealPreview({ look: look.id }),
        pick: () => apply(chalkLeeSealTransaction(editor.state, { look: look.id }))
      }))
    : element === "cover"
    ? CHALKLEE_COVER_PRESETS.map(preset => ({
        id: preset.id, name: preset.name, current: chalkLeeCurrentCoverPreset(layout.cover)?.id === preset.id,
        picture: <CoverThumb style={preset.style} />,
        preview: { element, style: preset.style } as ChalkLeePaperStylePreview,
        pick: () => apply(chalkLeeCoverStyleTransaction(editor.state, preset.style))
      }))
    : element === "toc"
    ? CHALKLEE_TOC_PRESETS.map(preset => ({
        id: preset.id, name: preset.name, current: chalkLeeCurrentTocPreset(layout.tableOfContents)?.id === preset.id,
        picture: <TocThumb style={preset.style} />,
        preview: { element, style: preset.style } as ChalkLeePaperStylePreview,
        pick: () => apply(chalkLeeTocStyleTransaction(editor.state, preset.style))
      }))
    : CHALKLEE_RUNNING_PRESETS.map(preset => ({
        id: preset.id, name: preset.name, current: chalkLeeCurrentRunningPreset(headerFooter, headerFooter[element as "header" | "footer"])?.id === preset.id,
        picture: <RunningThumb place={element as "header" | "footer"} style={preset.style} />,
        preview: { element, style: preset.style } as ChalkLeePaperStylePreview,
        pick: () => apply(chalkLeeRunningStyleTransaction(editor.state, element as "header" | "footer", preset.style))
      }));

  const omitted = element === "toc" && layout.tableOfContents ? chalkLeeEditorOmittedHeadings(editor.state.doc) : [];

  // Its colour alone, whichever look it is in: the header's words and line, the contents' title, the cover's colour.
  const colour = ((): ChalkLeeLookColour | null => {
    if (element === "citations") return { value: citation.color ?? null, shown: citationShown(citationLook), reset: "自动",
      onChange: color => apply(chalkLeeCitationStyleTransaction(editor.state, { ...citation, color: color ?? undefined })) };
    // Each difficulty in its own colour is offered first, as one choice; one colour, or none, takes its place.
    if (element === "difficulty") return { value: byLevel ? null : difficulty.color ?? null, shown: !byLevel && difficultyLook === "tag" ? tagColour : null, reset: "自动",
      scheme: { label: "按难度", swatch: DIFFICULTY_LEVEL_SWATCH, on: byLevel,
        onPick: () => apply(chalkLeeDifficultyStyleTransaction(editor.state, { look: difficulty.look, colorBy: "level" })) },
      onChange: color => apply(chalkLeeDifficultyStyleTransaction(editor.state, { look: difficulty.look, color: color ?? undefined })) };
    if (element === "seal") return seal ? { value: seal.color, shown: seal.color, reset: null, onChange: color => color && apply(chalkLeeSealTransaction(editor.state, { color })) } : null;
    if (element === "header" || element === "footer") {
      const line = headerFooter[element];
      if (!chalkLeeRunningLineVisible(line)) return null;
      const style = line?.style ?? {};
      return { value: style.color ?? null, shown: chalkLeeRunningLook(headerFooter, line).color, onChange: color => color && apply(chalkLeeRunningStyleTransaction(editor.state, element,
        { ...style, color, ...(style.rule ? { rule: { ...style.rule, color } } : {}) })) };
    }
    if (element === "toc") {
      if (!layout.tableOfContents) return null;
      const style = layout.tableOfContents.style ?? {};
      return { value: style.accentColor ?? null, shown: chalkLeeTocLook(style, mainShown).accentColor,
        onChange: color => color && apply(chalkLeeTocStyleTransaction(editor.state, { ...style, accentColor: color })) };
    }
    if (!layout.cover) return null;
    const style = layout.cover.style ?? {}, main = chalkLeeMainColour(style);
    // A cover drawn in a colour takes the new one throughout; a plain one, on its title.
    return { value: main ?? style.titleColor ?? null, shown: chalkLeeCoverLook(style).titleColor,
      onChange: color => color && apply(chalkLeeCoverStyleTransaction(editor.state, main ? chalkLeeInColour(style, color) : { ...style, titleColor: color })) };
  })();

  return (
    <div className="chalklee-question-settings chalklee-question-settings-panel chalklee-box-style-panel" role="group" aria-label={`${NAMES[element]}样式`}
      onPointerDown={(event) => event.stopPropagation()} onMouseDown={(event) => event.stopPropagation()}>
      {onSwitch ? <section className="chalklee-inspector-section" aria-label={`显示${NAMES[element]}`}>
        <div className="chalklee-property-card">
          <div className="chalklee-property-row chalklee-paper-element-row" data-on={on ? "true" : undefined}>
            <span>显示{NAMES[element]}</span>
            <SettingsSwitch label={`显示${NAMES[element]}`} checked={on} onChange={onSwitch} />
          </div>
        </div>
      </section> : null}
      {on ? <>
        {inspector.askAssistant ? element === "decoration"
          ? <ChalkLeeStyleAsk scope="页面装饰" label="描述想要的装饰，由 ChalkLee AI 画" placeholders={DECORATION_ASKS} onAsk={wish => inspector.askAssistant?.(`给页面画装饰：${wish}`)} />
          : <ChalkLeeStyleAsk scope={NAMES[element]} onAsk={wish => inspector.askAssistant?.(`给${NAMES[element]}设计一个新样式：${wish}`)} /> : null}
        <div className="chalklee-box-style-gallery">
          {/* The looks first, in a row under the line to ChalkLee AI as every kind's are, then what it shows. */}
          {thumbs.length ? <ChalkLeeLookChoices title="样式" detail={thumbs.some(thumb => thumb.current) ? null : "自定义"} label={`${NAMES[element]}的样式`}
            colour={colour}>
            {thumbs.map(thumb => (
              <button key={thumb.id} type="button" className="chalklee-box-style-thumb" aria-pressed={thumb.current} title={thumb.name}
                onMouseEnter={() => { if (thumb.preview) thumbHover.enter(thumb.preview); else thumbHover.leave(); }} onMouseLeave={thumbHover.leave}
                onFocus={event => { if (event.currentTarget.matches(":focus-visible") && thumb.preview) thumbHover.enter(thumb.preview); }} onBlur={thumbHover.leave}
                onClick={() => { thumbHover.cancel(); thumb.pick(); }}>
                <span className="chalklee-box-style-thumb-paper chalklee-paper-style-thumb-paper" aria-hidden="true">{thumb.picture}</span>
                <small>{thumb.name}</small>
              </button>
            ))}
          </ChalkLeeLookChoices> : null}
          {element === "decoration" ? <DecorationSettings editor={editor} layout={layout} chosen={picture} onChoose={index => onPicture?.(index)} onPreview={onPreview}
            onPreset={id => apply(chalkLeeDecorationPresetTransaction(editor.state, id))}
            onChange={(index, change) => apply(chalkLeePageDecorationTransaction(editor.state, index, change))} /> : null}
          {element === "watermark" ? <WatermarkSettings editor={editor} layout={layout} onChange={change => apply(chalkLeeWatermarkTransaction(editor.state, change))} /> : null}
          {element === "toc" && layout.tableOfContents ? <ChalkLeeContentsSettings toc={layout.tableOfContents} body={body} mainColour={mainShown} marginPt={page.marginsPt.left}
            onLevels={levels => apply(chalkLeeTocTransaction(editor.state, { levels }))} onChange={style => apply(chalkLeeTocStyleTransaction(editor.state, style))} /> : null}
          {element === "toc" && omitted.length ? <section className="chalklee-inspector-section" aria-label="不列入目录的标题">
            <header><strong>不列入目录的标题</strong></header>
            <div className="chalklee-property-card">
              {omitted.map(heading => <div key={heading.id} className="chalklee-property-row">
                <span title={heading.text}>{heading.parts.map((part, index) => <ChalkLeeContentsWords key={index} part={part} />)}</span>
                <button type="button" className="chalklee-property-action" aria-label={`重新列入目录：${heading.text}`} onClick={() => apply(chalkLeeTocListingTransaction(editor.state, heading.id, true))}>重新列入</button>
              </div>)}
            </div>
          </section> : null}
          {element === "seal" && seal ? <SealSettings seal={seal} current={() => chalkLeeSealOf((editor.state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null)?.pageDecorations) ?? seal}
            onChange={change => apply(chalkLeeSealTransaction(editor.state, change))} /> : null}
          {element === "header" || element === "footer" ? <section className="chalklee-inspector-section" aria-label="显示">
            <div className="chalklee-property-card">
              {/* Its page number, where it writes one: plain or in a badge of the line's colour. */}
              {/\{page\}/.test(Object.values(headerFooter[element] ?? {}).join(" ")) ? (() => {
                const current = headerFooter[element]?.style?.pageNumber;
                const colour = current?.color ?? chalkLeeRunningLook(headerFooter, headerFooter[element]).color;
                const at = chalkLeePageNumberSlot(headerFooter[element]);
                return <><div className="chalklee-property-row">
                  <Hash size={16} strokeWidth={1.75} aria-hidden="true" /><span>页码</span>
                  {/* Each look as a small 1 in it, named beside it: a list, as there are more of them than a row holds. */}
                  <AppSelect className="chalklee-property-select" label="页码样式" menuWidth="fit" menuAlign="end"
                    value={current?.look ?? "plain"} options={PAGE_NUMBER_LOOKS.map(([look, name]) => ({ value: look, label: name }))}
                    renderOptionIcon={option => <span className="chalklee-page-number-sample">{option.value === "plain" ? "1"
                      : <span className="chalklee-page-number" data-look={option.value} style={{ "--chalklee-page-number-color": colour, color: current?.textColor } as React.CSSProperties}>1</span>}</span>}
                    onChange={look => apply(chalkLeePageNumberTransaction(editor.state, element, look === "plain" ? null : { ...current, look: look as ChalkLeePageNumberStyle["look"] }))} />
                </div>
                <div className="chalklee-property-row">
                  <MoveHorizontal size={16} strokeWidth={1.75} aria-hidden="true" /><span>页码位置</span>
                  <div className="chalklee-segmented" role="radiogroup" aria-label="页码位置">
                    {PAGE_NUMBER_PLACES.map(([slot, name]) => (
                      <button key={slot} type="button" role="radio" aria-checked={at === slot} title={slot === "outer" ? "外侧页边，双数页在左" : undefined}
                        onClick={() => apply(chalkLeePageNumberPlaceTransaction(editor.state, element, slot))}>{name}</button>
                    ))}
                  </div>
                </div>
                {current ? <ChalkLeePageNumberColours style={current} lineColour={chalkLeeRunningLook(headerFooter, headerFooter[element]).color} onChange={next => apply(chalkLeePageNumberTransaction(editor.state, element, next))} /> : null}</>;
              })() : null}
              {!layout.cover && !layout.tableOfContents ? <div className="chalklee-property-row chalklee-paper-element-row" data-on={headerFooter.differentFirstPage ? "true" : undefined}>
                <EyeOff size={16} strokeWidth={1.75} aria-hidden="true" /><span>首页不显示</span>
                <SettingsSwitch label="首页不显示页眉页脚" checked={Boolean(headerFooter.differentFirstPage)}
                  onChange={hidden => apply(chalkLeeRunningFirstPageTransaction(editor.state, hidden))} />
              </div> : null}
              {/* The page's own setting, the same as the paper's: margins, header, footer and decorations turn together. */}
              <div className="chalklee-property-row chalklee-paper-element-row" data-on={differentOddEven ? "true" : undefined}>
                <BookOpen size={16} strokeWidth={1.75} aria-hidden="true" /><span>奇偶页不同</span>
                <SettingsSwitch label="奇偶页不同" checked={differentOddEven} disabled={!onDifferentOddEven} onChange={apart => onDifferentOddEven?.(apart)} />
              </div>
            </div>
          </section> : null}
          {(element === "header" || element === "footer") && chalkLeeRunningLineVisible(headerFooter[element]) ? <ChalkLeeRunningWords name={NAMES[element]} headerFooter={headerFooter} place={element}
            marginPt={page.marginsPt[element === "header" ? "top" : "bottom"]} body={body} onChange={style => apply(chalkLeeRunningStyleTransaction(editor.state, element, style))} /> : null}
        </div>
      </> : null}
    </div>
  );
}

const WATERMARK_SIZES = { text: [[.6, "小"], [.8, "中"], [1, "大"]], image: [[.25, "小"], [.5, "中"], [.8, "大"]] } as const;
const WATERMARK_TILE_SIZES = { text: [[.22, "小"], [.3, "中"], [.42, "大"]], image: [[.1, "小"], [.15, "中"], [.22, "大"]] } as const;
const WATERMARK_GAPS = [[.05, "密集"], [.12, "适中"], [.22, "稀疏"]] as const;
const WATERMARK_DEPTHS = [[.08, "很浅"], [.13, "浅"], [.2, "适中"], [.3, "深"]] as const;
const WATERMARK_ANGLES = [[0, "水平"], [-32, "倾斜"]] as const;
const WATERMARK_PAGES = [{ value: "all", label: "每页" }, { value: "first", label: "第一页" }];
const near = (a: number, b: number) => Math.abs(a - b) < .006;
/** Choices for a value, the one set among them; one set by dragging on the paper reads 自定义. */
const choices = (values: readonly (readonly [number, string])[], value: number) => {
  const options = values.map(([amount, label]) => ({ value: String(amount), label }));
  const chosen = values.find(([amount]) => near(amount, value));
  return { options: chosen ? options : [...options, { value: String(value), label: "自定义", disabled: true }], value: String(chosen ? chosen[0] : value) };
};

/**
 * A watermark's words or picture, then how it is drawn: one, or copies tiled over the sheet. It is also moved and sized
 * by dragging it on the paper, where it is framed while this page is open, tiled by the copy that places the rest; the
 * place chosen here sets one in the middle or a corner of the body.
 */
function WatermarkSettings({ editor, layout, onChange }: { editor: Editor; layout: ChalkLeeEditorLayout; onChange(change: Partial<ChalkLeeWatermark>): void }) {
  const watermark = chalkLeeWatermarkOf(layout.pageDecorations);
  const [draft, setDraft] = useState(watermark?.text ?? "");
  const [problem, setProblem] = useState<string | null>(null);
  const [choosing, setChoosing] = useState(false);
  useEffect(() => setDraft(watermark?.text ?? ""), [watermark?.text]);
  if (!watermark) return null;
  const page = editor.state.doc.attrs.runtimePage as ChalkLeePageAppearance;
  const keepWords = () => { if (draft.trim() && draft.trim() !== watermark.text) onChange({ kind: "text", text: draft }); else setDraft(watermark.text); };
  const chooseImage = async () => {
    if (choosing) return;
    setChoosing(true);
    setProblem(null);
    try {
      const result = await window.chalkLee.chooseChalkLeeImage();
      if (result.canceled) return;
      const { image, ratio } = await chalkLeeWatermarkImage(new Uint8Array(result.data), result.mediaType);
      onChange({ kind: "image", image, ratio });
    } catch (error) {
      setProblem(`这张图片用不了：${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setChoosing(false);
    }
  };
  // The middle of the body, or a corner with the watermark as it is drawn, turned, a little in from the edges.
  const area = chalkLeePageDecorationArea(page, "content");
  const box = chalkLeeWatermarkBox(page, watermark), turn = Math.abs(box.angle) * Math.PI / 180;
  const across = (Math.abs(box.width * Math.cos(turn)) + Math.abs(box.height * Math.sin(turn))) / 2 + 12;
  const down = (Math.abs(box.width * Math.sin(turn)) + Math.abs(box.height * Math.cos(turn))) / 2 + 12;
  const left = Math.min(.5, across / Math.max(1, area.width)), top = Math.min(.5, down / Math.max(1, area.height));
  const places = [["middle", "居中", .5, .5], ["top-left", "左上", left, top], ["top-right", "右上", 1 - left, top], ["bottom-left", "左下", left, 1 - top], ["bottom-right", "右下", 1 - left, 1 - top]] as const;
  const place = places.find(([, , x, y]) => near(x, watermark.x) && near(y, watermark.y));
  const size = choices((watermark.tile ? WATERMARK_TILE_SIZES : WATERMARK_SIZES)[watermark.kind], watermark.size), depth = choices(WATERMARK_DEPTHS, watermark.opacity), angle = choices(WATERMARK_ANGLES, watermark.angle);
  const gap = choices(WATERMARK_GAPS, watermark.gap);
  return <>
    <section className="chalklee-inspector-section" aria-label="内容">
      <header><strong>内容</strong></header>
      <div className="chalklee-property-card">
        <div className="chalklee-property-row">
          <span>类型</span>
          <div className="chalklee-segmented" role="radiogroup" aria-label="水印类型">
            <button type="button" role="radio" aria-checked={watermark.kind === "text"} onClick={() => watermark.kind === "text" || onChange({ kind: "text", text: watermark.text || "内部资料" })}>
              <Type size={13} aria-hidden="true" />文字
            </button>
            <button type="button" role="radio" aria-checked={watermark.kind === "image"} onClick={() => watermark.kind === "image" || (watermark.image ? onChange({ kind: "image" }) : void chooseImage())}>
              <ImageIcon size={13} aria-hidden="true" />图片
            </button>
          </div>
        </div>
        {watermark.kind === "text" ? <div className="chalklee-property-row">
          <span>文字</span>
          <input className="chalklee-watermark-field" aria-label="水印文字" placeholder="如学校名" value={draft} maxLength={CHALKLEE_WATERMARK_MAX_LENGTH}
            onChange={event => setDraft(event.target.value)} onBlur={keepWords}
            onKeyDown={event => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === "Enter") { event.preventDefault(); keepWords(); }
              else if (event.key === "Escape" && draft !== watermark.text) { event.preventDefault(); event.stopPropagation(); setDraft(watermark.text); }
            }} />
        </div> : <div className="chalklee-property-row chalklee-watermark-image-row">
          <span>图片</span>
          {watermark.image ? <img className="chalklee-watermark-image" src={watermark.image} alt="" /> : null}
          <button type="button" className="chalklee-property-action" disabled={choosing} onClick={() => void chooseImage()}>{watermark.image ? "换一张" : "选择图片"}</button>
        </div>}
        {problem ? <div className="chalklee-property-row chalklee-watermark-problem" role="alert"><span>{problem}</span></div> : null}
      </div>
    </section>
    <section className="chalklee-inspector-section" aria-label="外观">
      <header><strong>外观</strong></header>
      <div className="chalklee-property-card">
        <div className="chalklee-property-row">
          <span>排列</span>
          <div className="chalklee-segmented" role="radiogroup" aria-label="水印排列">
            <button type="button" role="radio" aria-checked={!watermark.tile} onClick={() => watermark.tile && onChange({ tile: false })}>
              <Square size={13} aria-hidden="true" />单个
            </button>
            <button type="button" role="radio" aria-checked={watermark.tile} onClick={() => watermark.tile || onChange({ tile: true })}>
              <Grid3x3 size={13} aria-hidden="true" />平铺
            </button>
          </div>
        </div>
        {watermark.tile ? <div className="chalklee-property-row">
          <span>间距</span>
          <AppSelect className="chalklee-property-select" label="水印间距" menuWidth="fit" menuAlign="end" value={gap.value} options={gap.options}
            onChange={value => onChange({ gap: Number(value) })} />
        </div> : null}
        {watermark.kind === "text" ? <div className="chalklee-property-row">
          <span>颜色</span>
          <ChalkLeeStyleColor label="水印的颜色" value={watermark.color} reset={null} onChange={color => color && onChange({ color })} />
        </div> : null}
        <div className="chalklee-property-row">
          <span>大小</span>
          <AppSelect className="chalklee-property-select" label="水印大小" menuWidth="fit" menuAlign="end" value={size.value} options={size.options}
            onChange={value => onChange({ size: Number(value) })} />
        </div>
        <div className="chalklee-property-row">
          <span>深浅</span>
          <AppSelect className="chalklee-property-select" label="水印深浅" menuWidth="fit" menuAlign="end" value={depth.value} options={depth.options}
            onChange={value => onChange({ opacity: Number(value) })} />
        </div>
        <div className="chalklee-property-row">
          <span>角度</span>
          <AppSelect className="chalklee-property-select" label="水印角度" menuWidth="fit" menuAlign="end" value={angle.value} options={angle.options}
            onChange={value => onChange({ angle: Number(value) })} />
        </div>
        {watermark.tile ? null : <div className="chalklee-property-row">
          <span>位置</span>
          <AppSelect className="chalklee-property-select" label="水印位置" menuWidth="fit" menuAlign="end" value={place?.[0] ?? "custom"}
            options={[...places.map(([value, label]) => ({ value, label })), ...(place ? [] : [{ value: "custom", label: "自定义", disabled: true }])]}
            onChange={value => { const chosen = places.find(([id]) => id === value); if (chosen) onChange({ x: chosen[2], y: chosen[3] }); }} />
        </div>}
        <div className="chalklee-property-row">
          <span>出现在</span>
          <AppSelect className="chalklee-property-select" label="水印出现在" menuWidth="fit" menuAlign="end" value={watermark.pages} options={WATERMARK_PAGES}
            onChange={value => onChange({ pages: value as ChalkLeeWatermark["pages"] })} />
        </div>
      </div>
    </section>
  </>;
}

const PICTURE_DEPTHS = [[1, "原样"], [.6, "较淡"], [.3, "很淡"]] as const;
const DECORATION_PAGES: ReadonlyArray<{ value: ChalkLeeDecorationPages; label: string }> = [
  { value: "all", label: "每页" }, { value: "first", label: "第一页" }, { value: "rest", label: "除第一页" }, { value: "odd", label: "单数页" }, { value: "even", label: "双数页" }
];
const EVEN_PLACES: ReadonlyArray<{ value: ChalkLeeDecorationEven; label: string }> = [
  { value: "same", label: "位置不变" }, { value: "across", label: "换到另一侧" }, { value: "mirror", label: "左右翻转" }
];

/**
 * What is drawn on the page besides the seal and watermark: a template's or ChalkLee AI's drawings, and pictures the
 * teacher adds. Each shows on a small page; a picture chosen is framed on the paper, where it is dragged into place.
 */
function DecorationSettings({ editor, layout, chosen, onChoose, onPreview, onPreset, onChange }: {
  editor: Editor;
  layout: ChalkLeeEditorLayout;
  chosen: number | null;
  onChoose(index: number | null): void;
  onPreview(preview: ChalkLeePaperStylePreview | null): void;
  /** A built-in decoration added, or taken off where it is drawn. */
  onPreset(id: string): void;
  onChange(index: number | null, change: ChalkLeeDecorationChange | null): void;
}) {
  const [problem, setProblem] = useState<string | null>(null);
  const [choosing, setChoosing] = useState(false);
  const page = editor.state.doc.attrs.runtimePage as ChalkLeePageAppearance;
  const decorations = layout.pageDecorations ?? [];
  // Each thing drawn once: what a book's odd and even pages have a drawing each of is one, shown on both.
  const items = chalkLeeDecorationItems(decorations).map(item => ({ ...item, decoration: decorations[item.index], even: item.evenIndex === null ? null : decorations[item.evenIndex], picture: chalkLeePagePictureOf(decorations[item.index]) }));
  const current = items.find(item => item.index === chosen || item.evenIndex === chosen && chosen !== null) ?? null;
  const full = chalkLeePageDecorationsFull(decorations);
  const name = (item: ChalkLeeDecorationItem) => item.name;
  const shown = new Set(decorations.map(chalkLeeDecorationPresetOf));
  // The built-in ones in the document's colours, each on a small page: pressed where it is drawn, and a click adds or takes it off.
  const presets = useMemo(() => {
    const palette = chalkLeeLookPalette((editor.state.doc.attrs.runtimeDesign as { css?: string } | null)?.css, { exact: true }), { width, height } = chalkLeePageSize(page);
    return CHALKLEE_DECORATION_PRESETS.map(preset => ({ ...preset, sample: chalkLeeDecorationPresetSample(preset.id, palette, height / width) }));
  }, [page, editor.state.doc.attrs.runtimeDesign]); // eslint-disable-line react-hooks/exhaustive-deps
  const ratio = `${chalkLeePageSize(page).width} / ${chalkLeePageSize(page).height}`;
  // A new picture, or another in place of the one chosen; it keeps its place and size.
  const choosePicture = async (replacing: number | null) => {
    if (choosing) return;
    setChoosing(true);
    setProblem(null);
    try {
      const result = await window.chalkLee.chooseChalkLeeImage();
      if (result.canceled) return;
      const { image, ratio } = await chalkLeeWatermarkImage(new Uint8Array(result.data), result.mediaType);
      onChange(replacing, { image, ratio });
      if (replacing === null) onChoose(((editor.state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null)?.pageDecorations?.length ?? 1) - 1);
    } catch (error) {
      setProblem(`这张图片用不了：${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setChoosing(false);
    }
  };
  // Whatever it is, it has a depth and the pages it shows on; what is drawn, not a photograph, a colour.
  const look: { opacity: number; pages: ChalkLeeDecorationPages; color?: string | null; even?: ChalkLeeDecorationEven } | null = current
    ? current.picture ?? chalkLeeDecorationPresetSettings(current.decoration) ?? chalkLeeDrawingSettings(current.decoration, current.even ?? undefined) : null;
  // Where a book's even pages have it: a built-in one always faces the other way, and one with a half for each side is as drawn.
  const evens = !page.differentOddEven || !current || !look || look.pages !== "all" && look.pages !== "rest" || current.kind === "preset" || current.even ? []
    : current.picture ? EVEN_PLACES : chalkLeeDrawingTurns(current.decoration) ? EVEN_PLACES.filter(place => place.value !== "across") : [];
  const depth = look ? choices(PICTURE_DEPTHS, look.opacity) : null;
  const previewOf = (id: string): ChalkLeePaperStylePreview | null => { const next = chalkLeeDecorationPresetDecorations(editor.state, id); return next ? { element: "decoration", decorations: next } : null; };
  return <>
    <ChalkLeeLookChoices title="内置" label="内置装饰">
      {presets.map(preset => {
        // One drawn where others are takes their place, so it goes on even when the page has as many as it can.
        const on = shown.has(preset.id), replaced = on ? [] : chalkLeeDecorationPresetsReplaced(decorations, preset.id), blocked = !on && full && !replaced.length;
        const names = replaced.map(id => CHALKLEE_DECORATION_PRESETS.find(item => item.id === id)!.name).join("、");
        return <button key={preset.id} type="button" className="chalklee-box-style-thumb" aria-pressed={on} disabled={blocked}
          title={blocked ? "页面上的装饰已经很多，先删掉一些" : on ? `去掉${preset.name}` : names ? `${preset.name}，换掉${names}` : preset.name}
          onMouseEnter={() => onPreview(previewOf(preset.id))} onMouseLeave={() => onPreview(null)} onFocus={() => onPreview(previewOf(preset.id))} onBlur={() => onPreview(null)}
          onClick={() => { onPreview(null); onPreset(preset.id); }}>
          <span className="chalklee-box-style-thumb-paper chalklee-decoration-thumb-paper" aria-hidden="true" style={{ aspectRatio: ratio }}>
            {preset.sample ? <img src={preset.sample} alt="" /> : null}
          </span>
          <small>{preset.name}</small>
        </button>;
      })}
    </ChalkLeeLookChoices>
    <section className="chalklee-inspector-section" aria-label="本文档">
      <header><strong>本文档</strong></header>
      <div className="chalklee-decoration-grid">
        {items.map(item => (
          <button key={item.index} type="button" className="chalklee-box-style-thumb" aria-pressed={item === current} title={item.even ? `${name(item)}，单数页和双数页各一面` : name(item)}
            onClick={() => onChoose(item === current ? null : item.index)}>
            {item.even ? <span className="chalklee-decoration-thumb-pair" aria-hidden="true" style={{ aspectRatio: ratio }}>
              {[item.even, item.decoration].map((side, at) => <span key={at} className="chalklee-box-style-thumb-paper chalklee-decoration-thumb-paper" style={{ aspectRatio: ratio }}><DecorationThumb page={page} decoration={side} pageNumber={2 - at} /></span>)}
            </span> : <span className="chalklee-box-style-thumb-paper chalklee-decoration-thumb-paper" aria-hidden="true" style={{ aspectRatio: ratio }}>
              {((sample) => sample ? <img src={sample} alt="" /> : <DecorationThumb page={page} decoration={item.decoration} />)(chalkLeeDecorationPresetSampleOf(item.decoration, chalkLeePageSize(page).height / chalkLeePageSize(page).width))}
            </span>}
            <small>{name(item)}</small>
          </button>
        ))}
        <button type="button" className="chalklee-box-style-thumb chalklee-decoration-add" disabled={full || choosing} title={full ? "页面上的装饰已经很多，先删掉一些" : "添加图片"}
          onClick={() => void choosePicture(null)}>
          <span className="chalklee-box-style-thumb-paper chalklee-decoration-thumb-paper" aria-hidden="true" style={{ aspectRatio: ratio }}>
            <ImagePlus size={18} strokeWidth={1.5} />
          </span>
          <small>添加图片</small>
        </button>
      </div>
      {problem ? <div className="chalklee-property-card"><div className="chalklee-property-row chalklee-watermark-problem" role="alert"><span>{problem}</span></div></div> : null}
    </section>
    {current ? <section className="chalklee-inspector-section" aria-label={name(current)}>
      <header><strong>{name(current)}</strong></header>
      <div className="chalklee-property-card">
        {look && depth ? <>
          {look.color ? <div className="chalklee-property-row">
            <span>颜色</span>
            <ChalkLeeStyleColor label={`${name(current)}的颜色`} value={look.color} onChange={color => color && onChange(current.index, { color })} />
          </div> : null}
          <div className="chalklee-property-row">
            <span>深浅</span>
            <AppSelect className="chalklee-property-select" label={`${name(current)}的深浅`} menuWidth="fit" menuAlign="end" value={depth.value} options={depth.options}
              onChange={value => onChange(current.index, { opacity: Number(value) })} />
          </div>
          {current.even ? null : <div className="chalklee-property-row">
            <span>出现在</span>
            <AppSelect className="chalklee-property-select" label={`${name(current)}出现在`} menuWidth="fit" menuAlign="end" value={look.pages} options={DECORATION_PAGES}
              onChange={value => onChange(current.index, { pages: value as ChalkLeeDecorationPages })} />
          </div>}
          {evens.length ? <div className="chalklee-property-row">
            <span>双数页</span>
            <AppSelect className="chalklee-property-select" label={`${name(current)}在双数页`} menuWidth="fit" menuAlign="end" value={look.even ?? "same"} options={evens}
              onChange={value => onChange(current.index, { even: value as ChalkLeeDecorationEven })} />
          </div> : null}
        </> : null}
        <div className="chalklee-property-row chalklee-decoration-actions">
          {current.picture ? <button type="button" className="chalklee-property-action" disabled={choosing} onClick={() => void choosePicture(current.index)}>换一张</button> : null}
          <button type="button" className="chalklee-property-action danger" onClick={() => { onChoose(null); onChange(current.index, null); }}>删除</button>
        </div>
      </div>
    </section> : null}
  </>;
}

/** A drawing on a small page, where it is on the sheet. */
function DecorationThumb({ page, decoration, pageNumber = 1 }: { page: ChalkLeePageAppearance; decoration: ChalkLeePageDecoration; pageNumber?: number }) {
  const sheet = chalkLeePageSize(page), area = chalkLeePageDecorationArea(page, decoration.place, pageNumber);
  const picture = useMemo(() => chalkLeePageDecorationPicture([decoration], area, ""), [decoration, area.width, area.height]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!picture) return null;
  return <img src={picture} alt="" style={{ left: `${area.x / sheet.width * 100}%`, top: `${area.y / sheet.height * 100}%`, width: `${area.width / sheet.width * 100}%`, height: `${area.height / sheet.height * 100}%` }} />;
}

/** What a student fills in, ticked in the order offered, and the pages the seal is on. */
function SealSettings({ seal, current, onChange }: { seal: ChalkLeeSeal; current(): ChalkLeeSeal; onChange(change: Partial<ChalkLeeSeal>): void }) {
  // Words ChalkLee AI or an older paper asked for stay offered after the usual ones, so they can be taken off.
  const offered = [...CHALKLEE_SEAL_FIELDS, ...seal.fields.filter(field => !(CHALKLEE_SEAL_FIELDS as readonly string[]).includes(field))];
  // Ticked against the paper as it is now, not as last drawn: quick clicks each count.
  const toggle = (field: string) => {
    const { fields } = current();
    onChange({ fields: offered.filter(item => item === field ? !fields.includes(item) : fields.includes(item)) });
  };
  return <>
    <section className="chalklee-inspector-section" aria-label="填写项">
      <header><strong>填写项</strong></header>
      <div className="chalklee-property-card chalklee-seal-fields">
        <div className="chalklee-view-settings-chips">
          {offered.map(field => {
            const checked = seal.fields.includes(field);
            return <button key={field} type="button" className="chalklee-view-settings-chip" aria-pressed={checked} onClick={() => toggle(field)}>
              <span className="chalklee-view-settings-check" aria-hidden="true">{checked ? <Check size={11} strokeWidth={2.4} /> : null}</span>
              <span>{field}</span>
            </button>;
          })}
        </div>
      </div>
    </section>
    <section className="chalklee-inspector-section" aria-label="显示">
      <div className="chalklee-property-card">
        <div className="chalklee-property-row">
          <Files size={16} strokeWidth={1.75} aria-hidden="true" /><span>出现在</span>
          <AppSelect className="chalklee-property-select" label="密封线出现在" menuWidth="fit" menuAlign="end"
            value={seal.pages} options={SEAL_PAGES} onChange={value => onChange({ pages: value as ChalkLeeSeal["pages"] })} />
        </div>
      </div>
    </section>
  </>;
}

/**
 * Two questions' first lines in miniature, their numbers followed by a citation in this look, then grey bars for the
 * words.
 */
function CitationThumb({ look, colour }: { look: ChalkLeeCitationLook; colour: string }) {
  const W = 110, H = 76;
  const line = (y: number, number: string, source: string, width: number) => {
    const text = printedCitation(source, look);
    const framed = look === "tag" || look === "outline", small = look === "small", at = 19;
    const size = framed ? 6.4 : small ? 6.4 : 7.4;
    const wide = [...text].reduce((sum, character) => sum + (/[\x20-\x7e]/.test(character) ? size * .55 : size), 0) + (framed ? 6 : 0);
    return <g key={y}>
      <text x={8} y={y + 3.4} fontSize={9.5} fontWeight={700} fill="#1c2024" fontFamily="'Times New Roman', serif">{number}</text>
      {framed ? <rect x={at} y={y - 4.6} width={wide} height={9.4} rx={2.2} fill={look === "tag" ? chalkLeeTint(colour, .12) : "none"}
        stroke={look === "outline" ? colour : "none"} strokeWidth={.6} /> : null}
      <text x={framed ? at + 3 : at} y={y + 2.6} fontSize={size} fill={colour}>{text}</text>
      <rect x={at + wide + 3} y={y - 1.4} width={Math.max(8, width - wide)} height={2.8} rx={1.2} fill="#d9d9e0" />
    </g>;
  };
  return (
    <svg viewBox={`0 0 ${W} ${H}`}>
      {line(16, "1.", "2024 中考", 80)}
      <rect x={19} y={26} width={78} height={2.8} rx={1.2} fill="#d9d9e0" />
      {line(44, "2.", "2023 期末", 80)}
      <rect x={19} y={54} width={78} height={2.8} rx={1.2} fill="#d9d9e0" />
      <rect x={19} y={62} width={46} height={2.8} rx={1.2} fill="#d9d9e0" />
    </svg>
  );
}

/** Each difficulty's colour side by side, 易 to 难, for the swatch of colouring by difficulty. */
const DIFFICULTY_LEVEL_SWATCH = `linear-gradient(to right, ${Object.values(CHALKLEE_DIFFICULTY_COLORS).map((colors, index) => `${colors.mark} ${index * 20}% ${index * 20 + 20}%`).join(", ")})`;

/**
 * Two questions' first lines in miniature, their numbers followed by the difficulty in this look, then grey bars for
 * the words; in the colour given, or each in its difficulty's own where none is.
 */
function DifficultyThumb({ look, colour }: { look: ChalkLeeDifficultyLook; colour: string | null }) {
  const W = 110, H = 76;
  const line = (y: number, number: string, level: "medium" | "fairly-easy", width: number) => {
    const text = printedDifficulty(level, look) ?? "";
    const colors = colour ? { mark: colour, ink: colour } : CHALKLEE_DIFFICULTY_COLORS[level];
    const tag = look === "tag", meter = look === "meter", at = 19;
    const wide = meter ? 26 : tag ? text.length * 7 + 6 : [...text].length * (look === "words" ? 7.4 : 7.6);
    const filled = chalkLeeDifficultyStep(level);
    return <g key={y}>
      <text x={8} y={y + 3.4} fontSize={9.5} fontWeight={700} fill="#1c2024" fontFamily="'Times New Roman', serif">{number}</text>
      {tag ? <rect x={at} y={y - 4.6} width={wide} height={9.4} rx={2.2} fill={colour ?? chalkLeeTint(colors.mark, .18)} /> : null}
      {meter ? [0, 1, 2, 3, 4].map(cell => <rect key={cell} x={at + cell * 5.2} y={y - 2} width={4.3} height={3.6}
        fill={cell < filled ? colors.mark : chalkLeeTint(colors.mark, .2)} />)
        : <text x={tag ? at + 3 : at} y={y + 3} fontSize={tag ? 6.6 : look === "words" ? 7.2 : 8} fill={tag ? (colour ? "#ffffff" : colors.ink) : look === "words" ? colors.ink : colors.mark}>
          {look === "rated" || look === "dots" ? [...text].map((mark, index) => <tspan key={index} fill={index < filled ? colors.mark : chalkLeeTint(colors.mark, .22)}>{index < filled ? mark : text[0]}</tspan>) : text}
        </text>}
      <rect x={at + wide + 4} y={y - 1.4} width={Math.max(8, width - wide)} height={2.8} rx={1.2} fill="#d9d9e0" />
    </g>;
  };
  return (
    <svg viewBox={`0 0 ${W} ${H}`}>
      {line(16, "1.", "medium", 72)}
      <rect x={19} y={26} width={78} height={2.8} rx={1.2} fill="#d9d9e0" />
      {line(44, "2.", "fairly-easy", 72)}
      <rect x={19} y={54} width={78} height={2.8} rx={1.2} fill="#d9d9e0" />
      <rect x={19} y={62} width={46} height={2.8} rx={1.2} fill="#d9d9e0" />
    </svg>
  );
}

/**
 * The left of a page in miniature: the seal as it reads, from the bottom up, its words breaking the line and the
 * places to fill in outside it, then grey bars for the body.
 */
function SealThumb({ look: id, seal }: { look: ChalkLeeSealLook; seal: ChalkLeeSeal }) {
  const look = CHALKLEE_SEAL_LOOKS.find(item => item.id === id) ?? CHALKLEE_SEAL_LOOKS[0];
  const W = 110, H = 76, L = H, line = 30, words = 20, colour = seal.color;
  const characters = [...look.words];
  const room = Math.min(4.4, L / (characters.length + 1) / 2 - .6);
  const marks = characters.map((mark, index) => ({ mark, at: L * (index + 1) / (characters.length + 1) }));
  const segments = [0, ...marks.map(item => item.at + room)].map((from, index) => `M${from} ${line}H${index < marks.length ? marks[index].at - room : L}`).join("");
  const dash = look.line === "dots" ? ".1 2" : look.line === "dashes" ? "3 1.6" : undefined;
  // Two places to fill in are enough to read; their words in grey bars, as the other thumbnails draw words.
  const fields = Math.min(2, seal.fields.length);
  return (
    <svg viewBox={`0 0 ${W} ${H}`}>
      {[9, 16, 23, 30, 37, 44, 51, 58, 65].map((y, index, rows) => <rect key={y} x={46} y={y} width={index === rows.length - 1 ? 34 : 56} height={2.2} rx={1} fill="#d9d9e0" />)}
      <g transform={`translate(0 ${H}) rotate(-90)`}>
        {Array.from({ length: fields }, (_, index) => {
          const x = L * (index * 2 + 1) / (fields * 2 + 1) - 8;
          return <g key={index}>
            <rect x={x} y={words - 3.4} width={7} height={2.6} rx={.8} fill={colour} opacity={.55} />
            <line x1={x + 8.5} y1={words} x2={x + 22} y2={words} stroke={colour} strokeWidth={.5} />
          </g>;
        })}
        <path d={segments} stroke={colour} strokeWidth={look.line === "solid" ? .6 : .8} strokeDasharray={dash} strokeLinecap={look.line === "dots" ? "round" : "butt"} fill="none" />
        {marks.map(item => <text key={item.at} x={item.at} y={line + 1.9} fontSize={characters.length > 4 ? 4.8 : 5.4} textAnchor="middle" fill={colour}
          fontFamily="'Songti SC', SimSun, serif">{item.mark}</text>)}
      </g>
    </svg>
  );
}

/** The top or bottom of a page in miniature: grey bars for the words and the body, the rule as it is drawn. */
function RunningThumb({ place, style }: { place: "header" | "footer"; style: ChalkLeeRunningLineStyle }) {
  const look = chalkLeeRunningLook({}, { style });
  const W = 110, H = 76, x0 = 10, x1 = 100;
  const header = place === "header";
  const barHeight = look.fontSizePt > 8.8 ? 3.2 : 2.6, opacity = look.fontWeight === "bold" ? 1 : .55;
  const textTop = header ? 13 : 58;
  const bodyLines = header ? [32, 39, 46, 53, 60, 67] : [5, 12, 19, 26, 33, 40];
  const rule = look.rule;
  const ruleLine = (y: number) => {
    if (!rule) return null;
    // At this size each rule keeps at least a pixel, and a double rule shows both its lines.
    const width = Math.max(1, rule.widthPt * 1.3), dash = rule.style === "dashed" ? "4 2.4" : rule.style === "dotted" ? ".1 3" : undefined;
    const line = (at: number, strokeWidth = width) => <line key={at} x1={x0} y1={at} x2={x1} y2={at} stroke={rule.color} strokeWidth={strokeWidth}
      strokeDasharray={dash} strokeLinecap={rule.style === "dotted" ? "round" : "butt"} />;
    return rule.style === "double" ? [line(y - 1.3, 1), line(y + 1.3, 1)] : [line(y)];
  };
  const near = header ? textTop + barHeight + 5 : textTop - 5;
  const far = header ? textTop - 5 : textTop + barHeight + 5;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid slice">
      {bodyLines.map((y, index) => <rect key={y} x={x0} y={y} width={index === bodyLines.length - 1 ? 56 : x1 - x0} height={2.2} rx={1} fill="#d9d9e0" />)}
      {header
        ? <>
            <rect x={x0} y={textTop} width={look.letterSpacingEm ? 40 : 34} height={barHeight} rx={1} fill={look.color} opacity={opacity} />
            <rect x={x1 - 30} y={textTop} width={30} height={barHeight} rx={1} fill={look.color} opacity={opacity * .8} />
          </>
        : <rect x={W / 2 - 16} y={textTop} width={look.letterSpacingEm ? 36 : 32} height={barHeight} rx={1} fill={look.color} opacity={opacity} />}
      {ruleLine(near)}
      {rule?.bothSides ? ruleLine(far) : null}
    </svg>
  );
}

/** An A4 page for drawing a cover thumbnail with the paper's own code. */
const THUMB_PAGE = {
  size: "A4", orientation: "portrait", marginsPt: { top: 0, right: 0, bottom: 0, left: 0 },
  background: { type: "solid", color: "#ffffff" }
} as ChalkLeePageAppearance;

/** A whole cover in miniature: its drawing, and grey bars for the title, subtitle and details. */
function CoverThumb({ style }: { style: ChalkLeeCoverStyle }) {
  const picture = useMemo(() => chalkLeeCoverPicture({ page: THUMB_PAGE, cover: { style } }, ""), [style]);
  const look = chalkLeeCoverLook(style);
  const H = 76, W = H * 210 / 297, x0 = (118 - W) / 2, y0 = 3;
  const left = look.align === "left";
  const bar = (y: number, width: number, height: number, fill: string, opacity = 1) =>
    <rect x={left ? x0 + W * .14 : x0 + (W - width) / 2} y={y} width={width} height={height} rx={.8} fill={fill} opacity={opacity} />;
  const titleY = y0 + H * look.titleTop;
  return (
    <svg viewBox="0 0 118 82">
      <rect x={x0} y={y0} width={W} height={H} fill="#ffffff" stroke="#e0e1e6" strokeWidth={.5} />
      {picture ? <image href={picture} x={x0} y={y0} width={W} height={H} preserveAspectRatio="none" /> : null}
      {bar(titleY, W * .56, 4.2, look.titleColor)}
      {bar(titleY + 7.5, W * .38, 2.4, look.color, .8)}
      {bar(y0 + H * .82, W * .3, 2, look.color, .7)}
      {bar(y0 + H * .82 + 4.5, W * .24, 2, look.color, .7)}
    </svg>
  );
}

/** A contents page in miniature: the title, then entries with their leaders and page numbers. */
function TocThumb({ style }: { style: ChalkLeeTableOfContentsStyle }) {
  const look = chalkLeeTocLook(style);
  const H = 76, W = H * 210 / 297, x0 = (118 - W) / 2, y0 = 3, left = x0 + W * .14, right = x0 + W * .86;
  const rows = [0, 1, 1, 0, 1, 1, 0, 1];
  const dash = look.leader === "dots" ? ".1 2" : undefined;
  return (
    <svg viewBox="0 0 118 82">
      <rect x={x0} y={y0} width={W} height={H} fill="#ffffff" stroke="#e0e1e6" strokeWidth={.5} />
      <rect x={look.titleAlign === "left" ? left : x0 + W / 2 - 7} y={y0 + 10} width={14} height={3.4} rx={.8} fill={look.accentColor} />
      {rows.map((depth, index) => {
        const y = y0 + 22 + index * 6.2, x = left + depth * 5, top = depth === 0;
        const textWidth = top ? 14 : 11;
        return <g key={index}>
          <rect x={x} y={y - 1.2} width={textWidth} height={top ? 2.4 : 2} rx={.6} fill={top ? look.accentColor : look.color} opacity={top && look.firstLevelBold ? 1 : .6} />
          {look.leader !== "none" ? <line x1={x + textWidth + 1.5} y1={y + .6} x2={right - 4.5} y2={y + .6} stroke={look.color} strokeWidth={.5}
            strokeDasharray={dash} strokeLinecap={dash ? "round" : "butt"} opacity={.6} /> : null}
          <rect x={right - 3} y={y - 1.2} width={3} height={2} rx={.6} fill={look.color} opacity={.6} />
        </g>;
      })}
    </svg>
  );
}
