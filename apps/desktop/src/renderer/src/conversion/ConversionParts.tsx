import { ArrowRight, Info } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { countPages, FIRST_PART_PAGES, nextPart, pageRangeProblem, PART_PAGES, remainingPages, type PageRange } from "../../../shared/conversion/parts";
import type { ConversionPartRequest } from "../../../shared/conversion/tasks";

/**
 * Converts a long PDF a part at a time. It asks which pages under its button, with the likely ones filled in: the first
 * few to see how it goes, then the next ones, or all that are left.
 */
export function ConvertPartButton({ label, pageCount, converted = [], primary = false, disabled = false, title, startOpen = false, suggestOcr = false, onSetUpOcr, onStart, onClose }: {
  label: string;
  pageCount: number;
  /** The pages converted so far. */
  converted?: readonly PageRange[];
  primary?: boolean;
  disabled?: boolean;
  title?: string;
  /** Asks at once, when the teacher chose this somewhere else. */
  startOpen?: boolean;
  /** A long scan with no OCR set up: the model would read every page itself, which takes far longer. */
  suggestOcr?: boolean;
  /** Opens the settings where OCR is chosen. */
  onSetUpOcr?(): void;
  onStart(part: ConversionPartRequest): Promise<void>;
  onClose?(): void;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(startOpen);
  useEffect(() => { if (startOpen) setOpen(true); }, [startOpen]);
  const close = (refocus: boolean) => {
    setOpen(false);
    onClose?.();
    if (refocus) ref.current?.focus({ preventScroll: true });
  };
  return <>
    <button ref={ref} type="button" className={primary ? "primary" : undefined} disabled={disabled} title={title} aria-haspopup="dialog" aria-expanded={open}
      onClick={() => open ? close(true) : setOpen(true)}>{label}{primary ? <ArrowRight size={14} aria-hidden="true" /> : null}</button>
    {open ? <PartPrompt anchor={ref} pageCount={pageCount} converted={converted} onStart={async part => { await onStart(part); close(false); }} onClose={close}
      onSetUpOcr={suggestOcr && onSetUpOcr ? () => { close(false); onSetUpOcr(); } : undefined} /> : null}
  </>;
}

function PartPrompt({ anchor, pageCount, converted, onStart, onClose, onSetUpOcr }: {
  anchor: RefObject<HTMLButtonElement>; pageCount: number; converted: readonly PageRange[];
  onStart(part: ConversionPartRequest): Promise<void>;
  /** Given when OCR is worth setting up first; converting without it stays one click away. */
  onSetUpOcr?(): void;
  /** `refocus`: give focus back to the button, unless the person clicked somewhere else. */
  onClose(refocus: boolean): void;
}) {
  const ref = useRef<HTMLFormElement>(null), name = useId(), title = useId();
  const suggested = nextPart(pageCount, converted, converted.length ? PART_PAGES : FIRST_PART_PAGES) ?? { from: 1, to: pageCount };
  const left = countPages(remainingPages(pageCount, converted));
  const [from, setFrom] = useState(String(suggested.from)), [to, setTo] = useState(String(suggested.to));
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const close = useRef(onClose);
  close.current = onClose;
  useLayoutEffect(() => {
    const panel = ref.current, target = anchor.current;
    if (!panel || !target) return;
    // The top layer keeps it above the document and outside any clipping container.
    panel.popover = "manual";
    panel.showPopover();
    const place = () => {
      const rect = target.getBoundingClientRect();
      const x = Math.max(8, Math.min(rect.right - panel.offsetWidth, window.innerWidth - panel.offsetWidth - 8));
      Object.assign(panel.style, { left: `${x}px`, top: `${rect.bottom + 6}px` });
    };
    place();
    panel.querySelector<HTMLElement>(".primary")?.focus({ preventScroll: true });
    const outside = (event: PointerEvent) => { if (!panel.contains(event.target as Node) && !target.contains(event.target as Node)) close.current(false); };
    document.addEventListener("pointerdown", outside, true);
    window.addEventListener("resize", place);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("resize", place);
      if (panel.matches(":popover-open")) panel.hidePopover();
    };
  }, [anchor]);
  const start = () => {
    const range = { from: Number(from), to: Number(to) }, problem = all ? undefined : pageRangeProblem(range, pageCount);
    if (problem) { setError(problem); return; }
    setBusy(true); setError("");
    onStart(all ? "rest" : range).catch(cause => {
      if (mounted.current) setError((cause instanceof Error ? cause.message : "转换未能启动，请重试。").replace(/^Error invoking remote method '[^']+': (?:Error: )?/, ""));
    }).finally(() => { if (mounted.current) setBusy(false); });
  };
  const page = (value: string, label: string, change: (value: string) => void) => <input type="text" inputMode="numeric" aria-label={label} value={value} maxLength={4}
    onFocus={event => { setAll(false); event.currentTarget.select(); }} onChange={event => { setError(""); change(event.target.value.replace(/\D/g, "")); }} />;
  return <form ref={ref} className="source-conversion-prompt conversion-part-prompt" role="dialog" aria-labelledby={title}
    onSubmit={event => { event.preventDefault(); if (!busy) start(); }}
    onKeyDown={event => {
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); onClose(true); }
      // Tab goes round inside, or it would lead into the document behind, where Escape no longer closes this.
      if (event.key === "Tab") {
        const stops = [...event.currentTarget.querySelectorAll<HTMLElement>('input[type="text"], input[type="radio"]:checked, button:not(:disabled)')];
        const edge = event.shiftKey ? stops[0] : stops.at(-1);
        if (document.activeElement === edge) { event.preventDefault(); (event.shiftKey ? stops.at(-1) : stops[0])?.focus(); }
      }
    }}>
    <strong id={title}>{converted.length ? "接着转换" : "先转一部分"}</strong>
    <div className="conversion-part-choice">
      <input id={`${name}-some`} type="radio" name={name} checked={!all} onChange={() => setAll(false)} />
      <label htmlFor={`${name}-some`}>第</label>{page(from, "开始页", setFrom)}<span>到</span>{page(to, "结束页", setTo)}<span>页</span>
    </div>
    <div className="conversion-part-choice">
      <input id={`${name}-all`} type="radio" name={name} checked={all} onChange={() => { setError(""); setAll(true); }} />
      <label htmlFor={`${name}-all`}>{converted.length ? `剩余的全部 ${left} 页` : `全部 ${pageCount} 页`}</label>
    </div>
    {onSetUpOcr ? <p className="conversion-part-advice"><Info size={14} aria-hidden="true" />没有设置文字识别（OCR），扫描页要由模型逐页识别，整本会慢很多，建议先设置 OCR。</p> : null}
    {error ? <p className="source-conversion-prompt-error" role="alert">{error}</p> : null}
    <footer>
      <button type="button" disabled={busy} onClick={() => onClose(true)}>取消</button>
      {onSetUpOcr ? <>
        <button type="submit" disabled={busy}>{busy ? "正在开始" : "仍然转换"}</button>
        <button type="button" className="primary" disabled={busy} onClick={onSetUpOcr}>设置 OCR</button>
      </> : <button type="submit" className="primary" disabled={busy}>{busy ? "正在开始" : "开始转换"}</button>}
    </footer>
  </form>;
}
