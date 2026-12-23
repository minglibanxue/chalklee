import type { Editor } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import { chalkLeeSvgLabelValue as valueOfLabel, type ChalkLeeSvgLabel } from "@chalklee/format";
import type { MathfieldElement } from "mathlive";
import { useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { figurePosition } from "./figureEditing";
import { imageTextAt, imageTextBoxes, type ImageTextBox, type ImageTextFind } from "./imageText";
import { CHALKLEE_FLUSH_PENDING_EDITOR_DRAFTS_EVENT, CHALKLEE_PENDING_EDITOR_DRAFT_EVENT, readChalkLeeMathFieldValue, setChalkLeeMathFieldValue } from "./mathEditing";
import { configureChalkLeeMathTyping } from "./mathFieldTyping";

export type ImageTextTarget = { x: number; y: number } | "pick";
type Props = Partial<ImageTextFind> & {
  editor: Editor; id: string; svg: string; labels: ChalkLeeSvgLabel[]; target: ImageTextTarget | null;
  close(): void;
};

function boxStyle(box: ImageTextBox): CSSProperties {
  return { left: box.left * 100 + "%", top: box.top * 100 + "%", width: box.width * 100 + "%", height: box.height * 100 + "%" };
}

/** An edit replaces one string on this node, not the asset shared by its other placements. */
function changeImageText(editor: Editor, id: string, index: number, before: ChalkLeeSvgLabel, value: string) {
  if (editor.isDestroyed || !editor.isEditable || value === valueOfLabel(before)) return;
  const found = figurePosition(editor.state.doc, id);
  const current = found?.node.attrs.svgText?.[index];
  if (!found || found.node.attrs.redraw || current == null || typeof current !== typeof before || valueOfLabel(current) !== valueOfLabel(before)) return;
  const next = found.node.attrs.svgText.slice();
  next[index] = typeof before === "string" ? value : { latex: value };
  editor.view.dispatch(closeHistory(editor.state.tr.setNodeAttribute(found.position, "svgText", next)));
  editor.view.dispatch(closeHistory(editor.state.tr));
}

function LabelInput({ editor, id, index, label, box, done }: {
  editor: Editor; id: string; index: number; label: ChalkLeeSvgLabel; box?: ImageTextBox;
  done(direction: number, focus: boolean): void;
}) {
  const field = useRef<HTMLInputElement>(null);
  const math = useRef<MathfieldElement>(null);
  const value = valueOfLabel(label);
  const initial = useRef(value);
  const draft = useRef(value);
  const read = () => {
    const text = math.current ? readChalkLeeMathFieldValue(math.current) : field.current?.value;
    if (text !== undefined) draft.current = text === initial.current ? value : text;
    return draft.current;
  };
  const finished = useRef(false);
  const key = "image-text-" + id;
  const notify = (pending: boolean) => {
    if (!editor.isDestroyed) editor.view.dom.dispatchEvent(new CustomEvent(CHALKLEE_PENDING_EDITOR_DRAFT_EVENT, { detail: { key, pending } }));
  };
  const finish = (commit: boolean, focus: boolean, direction = 0) => {
    if (finished.current) return;
    finished.current = true;
    if (commit) changeImageText(editor, id, index, label, read());
    notify(false);
    done(direction, focus);
  };
  const flush = useRef(() => {});
  flush.current = () => finish(true, false);
  useLayoutEffect(() => {
    const dom = editor.view.dom, input = math.current ?? field.current!;
    if (math.current) {
      const formula = math.current;
      formula.mathVirtualKeyboardPolicy = "manual";
      formula.menuItems = [];
      formula.popoverPolicy = "off";
      configureChalkLeeMathTyping(formula);
      setChalkLeeMathFieldValue(formula, value);
      // Opening and closing a field must not replace source spelling by MathLive's canonical form.
      initial.current = readChalkLeeMathFieldValue(formula);
    }
    const save = () => flush.current();
    dom.addEventListener(CHALKLEE_FLUSH_PENDING_EDITOR_DRAFTS_EVENT, save);
    input.focus({ preventScroll: true });
    input.select();
    input.scrollIntoView({ block: "nearest", inline: "nearest" });
    return () => {
      dom.removeEventListener(CHALKLEE_FLUSH_PENDING_EDITOR_DRAFTS_EVENT, save);
      // A click elsewhere can unmount the selection before the browser delivers blur.
      if (!finished.current && read() !== value) {
        const latest = draft.current;
        queueMicrotask(() => {
          changeImageText(editor, id, index, label, latest);
          notify(false);
        });
      }
    };
  }, [editor, id, index]);
  const center = box ? 100 * (box.left + box.width / 2) : 0;
  const minimum = typeof label === "string" ? "6em" : "8em";
  const width = box ? "max(" + minimum + ", " + box.width * 100 + "%)" : minimum;
  const props = {
    className: "chalklee-image-text-input",
    style: box ? { left: "clamp(0px, " + center + "% - " + width + " / 2, 100% - " + width + ")",
      top: (box.top + box.height / 2) * 100 + "%", minHeight: box.height * 100 + "%", width,
      transform: "translateY(-50%)" } : { left: 0, top: "100%" },
    onInput: () => notify(read() !== value),
    onBlur: () => finish(true, false),
    onKeyDownCapture: (event: KeyboardEvent) => {
      if (event.nativeEvent.isComposing) return;
      if (event.key === "Enter" || event.key === "Escape" || event.key === "Tab") {
        event.preventDefault();
        event.stopPropagation();
        finish(event.key !== "Escape", true, event.key === "Tab" ? event.shiftKey ? -1 : 1 : 0);
      }
    }
  };
  return typeof label === "string"
    ? <input {...props} ref={field} type="text" aria-label={box ? "图中文字" : "画布外文字"} spellCheck={false} defaultValue={value} />
    : <span {...props}><math-field ref={math} aria-label={box ? "图中公式" : "画布外公式"} /></span>;
}

/** Editing and find highlights share the same positions. Unselected drawings need no measuring DOM. */
export function ChalkLeeImageText({ editor, id, svg, labels, target, hits, current, close }: Props) {
  const [boxes, setBoxes] = useState<Array<ImageTextBox | undefined>>([]);
  const [active, setActive] = useState(-1);
  const previousTarget = useRef<ImageTextTarget | null>(null);
  const ranges = target ? undefined : hits;
  const hitKey = ranges?.map(hit => [hit.index, hit.from, hit.to].join(":")).join(",");
  useLayoutEffect(() => {
    const positions = imageTextBoxes(svg, labels, ranges);
    setBoxes(positions);
    if (target !== previousTarget.current) {
      previousTarget.current = target;
      setActive(target && target !== "pick" ? imageTextAt(positions, target.x, target.y) : -1);
    }
  }, [svg, labels, hitKey, target]);
  // A diagram can contain text beyond its printed viewport, for example in an animation.
  // Keep it accessible without moving it into the printed picture.
  const outside = target && active < 0 ? labels.flatMap((_, i) => boxes[i] ? [] : [i]) : [];
  const outsideHit = !target && current != null && !boxes[current] ? hits?.[current] : undefined;
  const title = (i: number) => valueOfLabel(labels[i]) || (typeof labels[i] === "string" ? "空文字" : "空公式");
  const done = (direction: number, focus: boolean) => {
    if (direction && labels.length > 1) {
      setActive((active + direction + labels.length) % labels.length);
      return;
    }
    close();
    if (focus && !editor.isDestroyed) editor.view.focus();
  };
  return <span className="chalklee-image-text" contentEditable={false} onMouseDown={event => event.stopPropagation()}
    onKeyDown={event => { if (event.key === "Escape" && !event.nativeEvent.isComposing) done(0, true); }}
    onClick={event => event.stopPropagation()} onPointerDown={event => event.stopPropagation()}>
    {target && active < 0 ? boxes.map((area, index) => area && <button key={index} type="button" style={boxStyle(area)}
      aria-label={title(index)} className="chalklee-image-text-place" title={title(index)}
      onClick={() => setActive(index)} />) : null}
    {outside.length > 0 || outsideHit ? <span className="chalklee-image-text-outside">
      <span>画布外文字</span>
      {outside.map(i => <button type="button" key={i} title={title(i)} onClick={() => setActive(i)}>{title(i)}</button>)}
      {outsideHit && <span className="chalklee-find-hit current">{valueOfLabel(labels[outsideHit.index]).slice(outsideHit.from, outsideHit.to)}</span>}
    </span> : null}
    {target && active >= 0 && active < labels.length ?
      <LabelInput key={active} editor={editor} id={id} index={active} label={labels[active]} box={boxes[active]} done={done} /> : null}
    {!target && hits?.map((_, index) => boxes[index] && <span key={index} className={current === index ? "chalklee-find-hit current" : "chalklee-find-hit"}
      style={boxStyle(boxes[index])} />)}
  </span>;
}
